export interface EncodedChunk {
  ts: number;
  dur: number;
  key: boolean;
  data: Uint8Array;
}

type ByteLike = Uint8Array | number[];

const cat = (a: Uint8Array[]): Uint8Array => {
  let n = 0;
  for (const x of a) n += x.length;
  const o = new Uint8Array(n);
  let p = 0;
  for (const x of a) {
    o.set(x, p);
    p += x.length;
  }
  return o;
};

const U8 = (x: ByteLike): Uint8Array => (x instanceof Uint8Array ? x : Uint8Array.from(x));
const str = (s: string): Uint8Array => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
const idb = (n: number): Uint8Array => {
  const b: number[] = [];
  while (n > 0) {
    b.unshift(n & 255);
    n = Math.floor(n / 256);
  }
  return Uint8Array.from(b);
};
const EB = (id: number, ...c: ByteLike[]): Uint8Array => {
  const d = cat(c.map(U8));
  const n = d.length;
  return cat([
    idb(id),
    Uint8Array.from([1, 0, 0, 0, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]),
    d,
  ]);
};
const uint = (v: number): Uint8Array => {
  const b: number[] = [];
  do {
    b.unshift(v & 255);
    v = Math.floor(v / 256);
  } while (v > 0);
  return Uint8Array.from(b);
};
const f64 = (v: number): Uint8Array => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return b;
};

export function muxWebM(o: {
  w: number;
  h: number;
  vc: string;
  vch: EncodedChunk[];
  ach: EncodedChunk[];
  dur: number;
}): Uint8Array {
  const { w, h, vc, vch, ach, dur } = o;
  const hdr = EB(
    0x1a45dfa3,
    EB(0x4286, [1]),
    EB(0x42f7, [1]),
    EB(0x42f2, [4]),
    EB(0x42f3, [8]),
    EB(0x4282, str('webm')),
    EB(0x4287, [4]),
    EB(0x4285, [2])
  );
  const info = EB(
    0x1549a966,
    EB(0x2ad7b1, uint(1e6)),
    EB(0x4d80, str('NTSCRT Web')),
    EB(0x5741, str('NTSCRT Web')),
    EB(0x4489, f64(dur * 1000))
  );
  const tr: Uint8Array[] = [
    EB(
      0xae,
      EB(0xd7, [1]),
      EB(0x73c5, [1]),
      EB(0x83, [1]),
      EB(0x86, str(vc.startsWith('vp8') ? 'V_VP8' : 'V_VP9')),
      EB(0xe0, EB(0xb0, uint(w)), EB(0xba, uint(h)))
    ),
  ];
  if (ach && ach.length) {
    tr.push(
      EB(
        0xae,
        EB(0xd7, [2]),
        EB(0x73c5, [2]),
        EB(0x83, [2]),
        EB(0x86, str('A_OPUS')),
        EB(0x63a2, [79, 112, 117, 115, 72, 101, 97, 100, 1, 2, 56, 1, 128, 187, 0, 0, 0, 0, 0]),
        EB(0x56aa, uint(6500000)),
        EB(0x56bb, uint(80000000)),
        EB(0xe1, EB(0xb5, f64(48000)), EB(0x9f, [2]))
      )
    );
  }
  const all: (EncodedChunk & { tn: number })[] = new Array(vch.length + (ach ? ach.length : 0));
  let ai = 0;
  for (let i = 0; i < vch.length; i++) all[ai++] = { ...vch[i], tn: 1 };
  if (ach) {
    for (let i = 0; i < ach.length; i++) all[ai++] = { ...ach[i], tn: 2 };
  }
  all.sort((a, b) => a.ts - b.ts || a.tn - b.tn);

  const cl: Uint8Array[] = [];
  let cur: Uint8Array[] | null = null;
  let c0 = 0;
  for (let idx = 0; idx < all.length; idx++) {
    const c = all[idx];
    const ms = Math.max(0, Math.round(c.ts / 1000));
    if (!cur || ms - c0 >= 2000 || (c.tn === 1 && c.key && ms - c0 >= 1000)) {
      if (cur) cl.push(EB(0x1f43b675, EB(0xe7, uint(c0)), ...cur));
      cur = [];
      c0 = ms;
    }
    const rel = Math.max(0, Math.min(32767, ms - c0));
    cur.push(EB(0xa3, [0x80 | c.tn, (rel >> 8) & 255, rel & 255, c.key ? 0x80 : 0], c.data));
  }
  if (cur) cl.push(EB(0x1f43b675, EB(0xe7, uint(c0)), ...cur));
  const trAndCl = new Array<Uint8Array>(1 + cl.length);
  trAndCl[0] = EB(0x1654ae6b, ...tr);
  for (let i = 0; i < cl.length; i++) trAndCl[i + 1] = cl[i];
  // Build Segment (0x18538067) directly without spread stack limits
  let segPayloadLen = info.length;
  for (let i = 0; i < trAndCl.length; i++) segPayloadLen += trAndCl[i].length;
  const segHdr = idb(0x18538067);
  const segSize = Uint8Array.from([
    1, 0, 0, 0,
    (segPayloadLen >>> 24) & 255,
    (segPayloadLen >>> 16) & 255,
    (segPayloadLen >>> 8) & 255,
    segPayloadLen & 255,
  ]);
  const out = new Uint8Array(hdr.length + segHdr.length + segSize.length + segPayloadLen);
  let p = 0;
  out.set(hdr, p); p += hdr.length;
  out.set(segHdr, p); p += segHdr.length;
  out.set(segSize, p); p += segSize.length;
  out.set(info, p); p += info.length;
  for (let i = 0; i < trAndCl.length; i++) {
    out.set(trAndCl[i], p);
    p += trAndCl[i].length;
  }
  return out;
}

const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
const bx = (t: string, ...c: ByteLike[]): Uint8Array => {
  const d = cat(c.map(U8));
  return cat([Uint8Array.from(u32(d.length + 8)), str(t), d]);
};
const fb = (t: string, v: number, f: number, ...c: ByteLike[]): Uint8Array =>
  bx(t, [v, (f >> 16) & 255, (f >> 8) & 255, f & 255], ...c);

const MAT = [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0, 0, 0];

function tbl(ch: EncodedChunk[], ts: number, last?: number) {
  const dts = new Array<number>(ch.length);
  for (let i = 0; i < ch.length; i++) {
    const raw = Math.max(0, Math.round((ch[i].ts * ts) / 1e6));
    dts[i] = i > 0 && raw <= dts[i - 1] ? dts[i - 1] + 1 : raw;
  }
  const st: [number, number][] = [];
  let totalDur = 0;
  for (let i = 0; i < dts.length; i++) {
    const d =
      i < dts.length - 1
        ? Math.max(1, dts[i + 1] - dts[i])
        : Math.max(1, Math.round(((last || ch[i].dur || 33333) * ts) / 1e6));
    totalDur += d;
    const l = st[st.length - 1];
    if (l && l[1] === d) l[0]++;
    else st.push([1, d]);
  }
  return { st, dur: totalDur };
}

export function muxMP4(o: {
  w: number;
  h: number;
  vch: EncodedChunk[];
  vdesc: Uint8Array | null;
  ach: EncodedChunk[];
  adesc: Uint8Array | null;
  sr: number;
}): Uint8Array {
  const { w, h, vch, vdesc, ach, adesc, sr } = o;
  const hasA = ach && ach.length > 0;
  const adsc = adesc && adesc.length > 0 ? adesc : new Uint8Array([0x11, 0x90]);
  if (!vdesc) throw new Error('Missing AVC decoderConfig description.');
  const vt = tbl(vch, 90000);
  const at = hasA ? tbl(ach, sr, (1024 * 1e6) / sr) : null;
  const durMs = Math.round(Math.max(vt.dur / 90, at ? (at.dur * 1000) / sr : 0));
  const ftyp = bx('ftyp', str('isom'), u32(512), str('isom'), str('iso2'), str('avc1'), str('mp41'));
  let vsz = 0;
  for (let i = 0; i < vch.length; i++) vsz += vch[i].data.length;

  const makeStts = (st: [number, number][]): Uint8Array => {
    const b = new Uint8Array(4 + st.length * 8);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, st.length);
    for (let i = 0; i < st.length; i++) {
      dv.setUint32(4 + i * 8, st[i][0]);
      dv.setUint32(8 + i * 8, st[i][1]);
    }
    return fb('stts', 0, 0, b);
  };

  const makeStss = (keys: number[]): Uint8Array => {
    const b = new Uint8Array(4 + keys.length * 4);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, keys.length);
    for (let i = 0; i < keys.length; i++) dv.setUint32(4 + i * 4, keys[i]);
    return fb('stss', 0, 0, b);
  };

  const makeStsz = (ch: EncodedChunk[]): Uint8Array => {
    const b = new Uint8Array(8 + ch.length * 4);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, 0);
    dv.setUint32(4, ch.length);
    for (let i = 0; i < ch.length; i++) dv.setUint32(8 + i * 4, ch[i].data.length);
    return fb('stsz', 0, 0, b);
  };

  const stbl = (en: Uint8Array, t: { st: [number, number][] }, ch: EncodedChunk[], off: number, keys: number[] | null) =>
    bx(
      'stbl',
      fb('stsd', 0, 0, u32(1), en),
      makeStts(t.st),
      ...(keys ? [makeStss(keys)] : []),
      fb('stsc', 0, 0, u32(1), u32(1), u32(ch.length), u32(1)),
      makeStsz(ch),
      fb('stco', 0, 0, u32(1), u32(off))
    );
  const dinf = bx('dinf', fb('dref', 0, 0, u32(1), fb('url ', 0, 1)));
  const trak = (id: number, ts: number, dur: number, hd: string, tn: string, minf: Uint8Array, wh?: number[]) =>
    bx(
      'trak',
      fb(
        'tkhd',
        0,
        3,
        u32(0),
        u32(0),
        u32(id),
        u32(0),
        u32(Math.round((dur * 1000) / ts)),
        [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        tn === 'soun' ? [1, 0] : [0, 0],
        [0, 0],
        MAT,
        wh || [0, 0, 0, 0, 0, 0, 0, 0]
      ),
      bx(
        'mdia',
        fb('mdhd', 0, 0, u32(0), u32(0), u32(ts), u32(dur), [0x55, 0xc4, 0, 0]),
        fb('hdlr', 0, 0, u32(0), str(tn), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], str(hd + '\0')),
        minf
      )
    );

  const keys: number[] = [];
  for (let i = 0; i < vch.length; i++) if (vch[i].key) keys.push(i + 1);

  const build = (ov: number, oa: number) => {
    const avc = bx(
      'avc1',
      [0, 0, 0, 0, 0, 0, 0, 1],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      u16(w),
      u16(h),
      [0, 0x48, 0, 0],
      [0, 0x48, 0, 0],
      [0, 0, 0, 0],
      [0, 1],
      new Uint8Array(32),
      [0, 0x18, 0xff, 0xff],
      bx('avcC', vdesc)
    );
    const vtr = trak(
      1,
      90000,
      vt.dur,
      'VideoHandler',
      'vide',
      bx('minf', fb('vmhd', 0, 1, [0, 0, 0, 0, 0, 0, 0, 0]), dinf, stbl(avc, vt, vch, ov, keys)),
      [...u16(w), 0, 0, ...u16(h), 0, 0]
    );
    let atr: Uint8Array = new Uint8Array(0);
    if (hasA && at) {
      // ISO/IEC 14496-1 ES_Descriptor -> DecoderConfigDescriptor (strictly 13 bytes + dsi)
      const dsi = [5, adsc.length, ...adsc];
      const dcd = [
        4,
        13 + dsi.length,
        0x40, // ObjectTypeIndication: Audio ISO/IEC 14496-3 (AAC)
        0x15, // StreamType: AudioStream (5 << 2 | 1)
        0, 0, 0, // bufferSizeDB (3 bytes)
        0, 1, 0xf4, 0, // maxBitrate: 128000 bps (4 bytes)
        0, 1, 0xf4, 0, // avgBitrate: 128000 bps (4 bytes)
        ...dsi,
      ];
      const es = [3, 6 + dcd.length, 0, 2, 0, ...dcd, 6, 1, 2];
      const mp4a = bx(
        'mp4a',
        [0, 0, 0, 0, 0, 0, 0, 1],
        [0, 0, 0, 0, 0, 0, 0, 0],
        u16(2),
        u16(16),
        [0, 0, 0, 0],
        u16(sr),
        [0, 0],
        fb('esds', 0, 0, es)
      );
      atr = trak(2, sr, at.dur, 'SoundHandler', 'soun', bx('minf', fb('smhd', 0, 0, [0, 0, 0, 0]), dinf, stbl(mp4a, at, ach, oa, null)));
    }
    return bx(
      'moov',
      fb('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(durMs), u32(0x10000), [1, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0], MAT, new Uint8Array(24), u32(hasA ? 3 : 2)),
      vtr,
      atr
    );
  };

  const mlen = build(0, 0).length;
  const ov = ftyp.length + mlen + 8;
  const oa = ov + vsz;
  const moov = build(ov, oa);
  const asz = hasA ? ach.reduce((a, c) => a + c.data.length, 0) : 0;
  const mdatLen = 8 + vsz + asz;
  const out = new Uint8Array(ftyp.length + moov.length + mdatLen);
  let pos = 0;
  out.set(ftyp, pos);
  pos += ftyp.length;
  out.set(moov, pos);
  pos += moov.length;
  out.set(u32(mdatLen), pos);
  pos += 4;
  out.set(str('mdat'), pos);
  pos += 4;
  for (const c of vch) {
    out.set(c.data, pos);
    pos += c.data.length;
  }
  if (hasA) {
    for (const c of ach) {
      out.set(c.data, pos);
      pos += c.data.length;
    }
  }
  return out;
}

export type ExportFormatId = 'auto' | 'mp4-h264' | 'mp4-high' | 'webm-vp9' | 'webm-vp8';

export interface SelectedCodec {
  c: string;
  f: 'mp4' | 'webm';
  ac: string;
  hw: HardwareAcceleration;
  audioSupported: boolean;
  fallbackFromMp4?: boolean;
}

const codecCache = new Map<string, SelectedCodec | null>();

export async function pickCodec(
  w: number,
  h: number,
  hasA: boolean,
  fps: number,
  format: ExportFormatId = 'auto'
): Promise<SelectedCodec | null> {
  const key = `${w}x${h}:${hasA ? 1 : 0}:${fps}:${format}`;
  const cached = codecCache.get(key);
  if (cached !== undefined) return cached;

  const byFormat: Record<ExportFormatId, [string, 'mp4' | 'webm'][]> = {
    auto: [
      ['avc1.420028', 'mp4'],
      ['avc1.640028', 'mp4'],
      ['vp8', 'webm'],
      ['vp09.00.10.08', 'webm'],
    ],
    'mp4-h264': [
      ['avc1.420028', 'mp4'],
      ['avc1.4d0028', 'mp4'],
      ['avc1.42001f', 'mp4'],
      // Fallback with Opus audio when browser lacks proprietary AAC encoder (e.g. Linux Chromium)
      ['vp8', 'webm'],
    ],
    'mp4-high': [
      ['avc1.640028', 'mp4'],
      ['avc1.4d0028', 'mp4'],
      ['avc1.420028', 'mp4'],
      ['vp8', 'webm'],
    ],
    'webm-vp9': [
      ['vp09.00.10.08', 'webm'],
      ['vp8', 'webm'],
    ],
    'webm-vp8': [
      ['vp8', 'webm'],
      ['vp09.00.10.08', 'webm'],
    ],
  };

  const hasAudioEnc = typeof AudioEncoder !== 'undefined';
  const candidates = byFormat[format] || byFormat.auto;
  const wantsMp4 = format === 'mp4-h264' || format === 'mp4-high';

  for (const hw of ['prefer-hardware', 'no-preference'] as const) {
    for (const [c, f] of candidates) {
      try {
        const vs = await VideoEncoder.isConfigSupported({
          codec: c,
          width: w,
          height: h,
          bitrate: 6e6,
          framerate: fps,
          hardwareAcceleration: hw,
        });
        if (!vs.supported) continue;
        const ac = f === 'mp4' ? 'mp4a.40.2' : 'opus';
        let audioOk = true;
        if (hasA) {
          if (!hasAudioEnc) {
            audioOk = false;
          } else {
            const as = await AudioEncoder.isConfigSupported({
              codec: ac,
              sampleRate: 48000,
              numberOfChannels: 2,
              bitrate: 128000,
            });
            audioOk = !!as.supported;
          }
          if (!audioOk) continue;
        }
        const res: SelectedCodec = {
          c,
          f,
          ac,
          hw,
          audioSupported: hasA ? audioOk : true,
          fallbackFromMp4: wantsMp4 && f !== 'mp4',
        };
        codecCache.set(key, res);
        return res;
      } catch {
        // try next
      }
    }
  }

  // Last-resort: allow video-only if audio encoder is completely absent on device
  if (hasA) {
    for (const [c, f] of candidates) {
      try {
        const vs = await VideoEncoder.isConfigSupported({
          codec: c,
          width: w,
          height: h,
          bitrate: 6e6,
          framerate: fps,
          hardwareAcceleration: 'no-preference',
        });
        if (vs.supported) {
          const res: SelectedCodec = {
            c,
            f,
            ac: f === 'mp4' ? 'mp4a.40.2' : 'opus',
            hw: 'no-preference',
            audioSupported: false,
          };
          codecCache.set(key, res);
          return res;
        }
      } catch {
        // try next
      }
    }
  }

  codecCache.set(key, null);
  return null;
}

export function copyBuf(d: AllowSharedBufferSource | null | undefined): Uint8Array | null {
  if (!d) return null;
  if (ArrayBuffer.isView(d)) {
    return new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice();
  }
  return new Uint8Array(d).slice();
}
