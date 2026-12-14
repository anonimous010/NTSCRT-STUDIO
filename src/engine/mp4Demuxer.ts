export interface DemuxedSample {
  offset: number;
  size: number;
  dtsUs: number;
  ptsUs: number;
  durUs: number;
  key: boolean;
}

export interface DemuxedMp4Video {
  codec: string;
  width: number;
  height: number;
  description: Uint8Array;
  samples: DemuxedSample[];
}

function readTag(dv: DataView, pos: number): string {
  return String.fromCharCode(
    dv.getUint8(pos),
    dv.getUint8(pos + 1),
    dv.getUint8(pos + 2),
    dv.getUint8(pos + 3)
  );
}

function findBoxes(dv: DataView, start: number, end: number, target?: string) {
  const out: { type: string; headerSize: number; start: number; end: number }[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = dv.getUint32(pos);
    const type = readTag(dv, pos + 4);
    let headerSize = 8;
    if (size === 1 && pos + 16 <= end) {
      const hi = dv.getUint32(pos + 8);
      const lo = dv.getUint32(pos + 12);
      size = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) break;
    if (!target || type === target) {
      out.push({ type, headerSize, start: pos, end: pos + size });
    }
    pos += size;
  }
  return out;
}

function findFirstBox(dv: DataView, start: number, end: number, target: string) {
  const list = findBoxes(dv, start, end, target);
  return list.length > 0 ? list[0] : null;
}

function hex2(n: number): string {
  return n.toString(16).padStart(2, '0');
}

/**
 * Lightweight streaming MP4/MOV header demuxer.
 * Reads ONLY box headers and the `moov` atom from `File` (keeping 2GB RAM clean)
 * so hardware WebCodecs `VideoDecoder` can decode at 300-1000+ fps without `<video>` VSync limits.
 * Returns `null` for non-MP4, fragmented MP4 (`mvex`), or unsupported codecs.
 */
export async function demuxMp4Video(file: File): Promise<DemuxedMp4Video | null> {
  if (file.size < 32) return null;

  // Scan top-level boxes cleanly via small 16-byte header reads
  let pos = 0;
  let hasFtyp = false;
  let moovStart = -1;
  let moovSize = 0;

  while (pos + 8 <= file.size) {
    const hdrBuf = await file.slice(pos, Math.min(file.size, pos + 16)).arrayBuffer();
    if (hdrBuf.byteLength < 8) break;
    const dv = new DataView(hdrBuf);
    let size = dv.getUint32(0);
    const type = readTag(dv, 4);
    let hdrSize = 8;
    if (size === 1) {
      if (hdrBuf.byteLength < 16) break;
      size = dv.getUint32(8) * 4294967296 + dv.getUint32(12);
      hdrSize = 16;
    } else if (size === 0) {
      size = file.size - pos;
    }
    if (size < hdrSize || pos + size > file.size) break;
    if (type === 'ftyp') hasFtyp = true;
    if (type === 'moov') {
      moovStart = pos + hdrSize;
      moovSize = size - hdrSize;
      break;
    }
    pos += size;
  }

  if (!hasFtyp || moovStart < 0 || moovSize <= 0 || moovSize > 64 * 1024 * 1024) {
    return null;
  }

  const moovBuf = await file.slice(moovStart, moovStart + moovSize).arrayBuffer();
  const dv = new DataView(moovBuf);
  const u8 = new Uint8Array(moovBuf);

  // Fragmented MP4 uses moof fragments — fall back to HTMLVideoElement
  if (findFirstBox(dv, 0, moovSize, 'mvex')) return null;

  const traks = findBoxes(dv, 0, moovSize, 'trak');
  for (const trak of traks) {
    const mdia = findFirstBox(dv, trak.start + trak.headerSize, trak.end, 'mdia');
    if (!mdia) continue;
    const hdlr = findFirstBox(dv, mdia.start + mdia.headerSize, mdia.end, 'hdlr');
    if (!hdlr || hdlr.end - hdlr.start < 20) continue;
    const hdlrType = readTag(dv, hdlr.start + hdlr.headerSize + 8);
    if (hdlrType !== 'vide') continue;

    const mdhd = findFirstBox(dv, mdia.start + mdia.headerSize, mdia.end, 'mdhd');
    if (!mdhd) continue;
    const mdhdBody = mdhd.start + mdhd.headerSize;
    const mdhdVer = dv.getUint8(mdhdBody);
    const timescale = mdhdVer === 1 ? dv.getUint32(mdhdBody + 20) : dv.getUint32(mdhdBody + 12);
    if (!timescale) continue;

    const minf = findFirstBox(dv, mdia.start + mdia.headerSize, mdia.end, 'minf');
    if (!minf) continue;
    const stbl = findFirstBox(dv, minf.start + minf.headerSize, minf.end, 'stbl');
    if (!stbl) continue;
    const sStart = stbl.start + stbl.headerSize;
    const sEnd = stbl.end;

    const stsd = findFirstBox(dv, sStart, sEnd, 'stsd');
    const stts = findFirstBox(dv, sStart, sEnd, 'stts');
    const stsc = findFirstBox(dv, sStart, sEnd, 'stsc');
    const stsz = findFirstBox(dv, sStart, sEnd, 'stsz');
    const stco = findFirstBox(dv, sStart, sEnd, 'stco');
    const co64 = findFirstBox(dv, sStart, sEnd, 'co64');
    if (!stsd || !stts || !stsc || !stsz || (!stco && !co64)) continue;

    // Parse first VisualSampleEntry in stsd (skip version/flags(4) + entry_count(4))
    const entryPos = stsd.start + stsd.headerSize + 8;
    if (entryPos + 86 >= stsd.end) continue;
    const entrySize = dv.getUint32(entryPos);
    const entryType = readTag(dv, entryPos + 4);
    const width = dv.getUint16(entryPos + 32);
    const height = dv.getUint16(entryPos + 34);
    const entryEnd = Math.min(stsd.end, entryPos + entrySize);

    let codec = '';
    let description = new Uint8Array(0);
    if (entryType === 'avc1' || entryType === 'avc3') {
      const avcC = findFirstBox(dv, entryPos + 86, entryEnd, 'avcC');
      if (!avcC) continue;
      const b = avcC.start + avcC.headerSize;
      description = u8.slice(b, avcC.end);
      if (description.length < 4) continue;
      codec = `${entryType}.${hex2(description[1])}${hex2(description[2])}${hex2(description[3])}`;
    } else if (entryType === 'vp09') {
      const vpcC = findFirstBox(dv, entryPos + 86, entryEnd, 'vpcC');
      if (vpcC && vpcC.end - (vpcC.start + vpcC.headerSize) >= 8) {
        const b = vpcC.start + vpcC.headerSize;
        const prof = u8[b + 4];
        const lvl = u8[b + 5];
        const bit = (u8[b + 6] >> 4) & 0x0f;
        codec = `vp09.${String(prof).padStart(2, '0')}.${String(lvl).padStart(2, '0')}.${String(bit).padStart(2, '0')}`;
        description = u8.slice(b + 4, vpcC.end);
      } else {
        codec = 'vp09.00.10.08';
      }
    } else if (entryType === 'hvc1' || entryType === 'hev1') {
      const hvcC = findFirstBox(dv, entryPos + 86, entryEnd, 'hvcC');
      if (!hvcC) continue;
      const b = hvcC.start + hvcC.headerSize;
      description = u8.slice(b, hvcC.end);
      if (description.length < 13) continue;
      const prof = description[1] & 0x1f;
      const lvl = description[12];
      codec = `${entryType}.${prof}.6.L${lvl}.B0`;
    } else if (entryType === 'av01') {
      const av1C = findFirstBox(dv, entryPos + 86, entryEnd, 'av1C');
      if (!av1C) continue;
      const b = av1C.start + av1C.headerSize;
      description = u8.slice(b, av1C.end);
      if (description.length < 4) continue;
      const seqProf = (description[1] >> 5) & 7;
      const lvl = description[1] & 31;
      const tier = (description[2] >> 7) & 1 ? 'H' : 'M';
      codec = `av01.${seqProf}.${String(lvl).padStart(2, '0')}${tier}.08`;
    } else {
      continue;
    }

    // Parse sample sizes (stsz)
    const stszBody = stsz.start + stsz.headerSize;
    const fixedSize = dv.getUint32(stszBody + 4);
    const sampleCount = dv.getUint32(stszBody + 8);
    if (sampleCount === 0 || sampleCount > 600_000) continue;
    const sizes = new Uint32Array(sampleCount);
    if (fixedSize > 0) {
      sizes.fill(fixedSize);
    } else {
      for (let i = 0; i < sampleCount; i++) {
        sizes[i] = dv.getUint32(stszBody + 12 + i * 4);
      }
    }

    // Parse chunk offsets (stco / co64)
    let chunkOffsets: number[];
    if (stco) {
      const b = stco.start + stco.headerSize;
      const cnt = dv.getUint32(b + 4);
      chunkOffsets = new Array(cnt);
      for (let i = 0; i < cnt; i++) chunkOffsets[i] = dv.getUint32(b + 8 + i * 4);
    } else if (co64) {
      const b = co64.start + co64.headerSize;
      const cnt = dv.getUint32(b + 4);
      chunkOffsets = new Array(cnt);
      for (let i = 0; i < cnt; i++) {
        chunkOffsets[i] = dv.getUint32(b + 8 + i * 8) * 4294967296 + dv.getUint32(b + 12 + i * 8);
      }
    } else {
      continue;
    }

    // Parse sample-to-chunk mapping (stsc) -> byte offset per sample
    const stscBody = stsc.start + stsc.headerSize;
    const stscCnt = dv.getUint32(stscBody + 4);
    const stscEntries: { firstChunk: number; spc: number }[] = [];
    for (let i = 0; i < stscCnt; i++) {
      stscEntries.push({
        firstChunk: dv.getUint32(stscBody + 8 + i * 12),
        spc: dv.getUint32(stscBody + 12 + i * 12),
      });
    }
    const sampleOffsets = new Float64Array(sampleCount);
    let sIdx = 0;
    let stscIdx = 0;
    for (let cIdx = 0; cIdx < chunkOffsets.length && sIdx < sampleCount; cIdx++) {
      const chunkNum = cIdx + 1;
      while (stscIdx + 1 < stscEntries.length && chunkNum >= stscEntries[stscIdx + 1].firstChunk) {
        stscIdx++;
      }
      const spc = stscEntries[stscIdx]?.spc || 1;
      let off = chunkOffsets[cIdx];
      for (let k = 0; k < spc && sIdx < sampleCount; k++) {
        sampleOffsets[sIdx] = off;
        off += sizes[sIdx];
        sIdx++;
      }
    }
    if (sIdx < sampleCount) continue;

    // Parse stts -> dts & duration
    const sttsBody = stts.start + stts.headerSize;
    const sttsCnt = dv.getUint32(sttsBody + 4);
    const dtsArr = new Float64Array(sampleCount);
    const durArr = new Float64Array(sampleCount);
    let curDts = 0;
    let si = 0;
    for (let i = 0; i < sttsCnt && si < sampleCount; i++) {
      const cnt = dv.getUint32(sttsBody + 8 + i * 8);
      const delta = dv.getUint32(sttsBody + 12 + i * 8);
      for (let k = 0; k < cnt && si < sampleCount; k++) {
        dtsArr[si] = curDts;
        durArr[si] = Math.max(1, delta);
        curDts += delta;
        si++;
      }
    }

    // Parse optional ctts (B-frame presentation offsets)
    const ctts = findFirstBox(dv, sStart, sEnd, 'ctts');
    const ctsArr = new Float64Array(sampleCount);
    if (ctts) {
      const b = ctts.start + ctts.headerSize;
      const ver = dv.getUint8(b);
      const cnt = dv.getUint32(b + 4);
      let ci = 0;
      for (let i = 0; i < cnt && ci < sampleCount; i++) {
        const sc = dv.getUint32(b + 8 + i * 8);
        const off = ver === 0 ? dv.getUint32(b + 12 + i * 8) : dv.getInt32(b + 12 + i * 8);
        for (let k = 0; k < sc && ci < sampleCount; k++) {
          ctsArr[ci++] = off;
        }
      }
    }

    // Shift PTS so first frame starts near 0
    let minPts = Infinity;
    for (let i = 0; i < sampleCount; i++) {
      const p = dtsArr[i] + ctsArr[i];
      if (p < minPts) minPts = p;
    }
    if (!Number.isFinite(minPts)) minPts = 0;

    // Parse optional stss (keyframes)
    const stss = findFirstBox(dv, sStart, sEnd, 'stss');
    const keySet = new Uint8Array(sampleCount);
    if (stss) {
      const b = stss.start + stss.headerSize;
      const cnt = dv.getUint32(b + 4);
      for (let i = 0; i < cnt; i++) {
        const sn = dv.getUint32(b + 8 + i * 4);
        if (sn >= 1 && sn <= sampleCount) keySet[sn - 1] = 1;
      }
    } else {
      keySet.fill(1);
    }

    const samples: DemuxedSample[] = new Array(sampleCount);
    const scaleToUs = 1_000_000 / timescale;
    for (let i = 0; i < sampleCount; i++) {
      samples[i] = {
        offset: sampleOffsets[i],
        size: sizes[i],
        dtsUs: Math.round(dtsArr[i] * scaleToUs),
        ptsUs: Math.max(0, Math.round((dtsArr[i] + ctsArr[i] - minPts) * scaleToUs)),
        durUs: Math.max(1000, Math.round(durArr[i] * scaleToUs)),
        key: keySet[i] === 1,
      };
    }

    return { codec, width, height, description, samples };
  }

  return null;
}
