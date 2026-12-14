import React, { useEffect, useRef, useState } from 'react';
import {
  CRTS,
  CUSTOM_TEXT_COLORS,
  CUSTOM_TEXT_FONTS,
  DLEN,
  EC,
  EV,
  LOOKS,
  OSD_COLORS,
  OSD_LABELS,
  SEC,
  createBaseParams,
  createDefaultEventParams,
  type ControlDef,
  type EventType,
  type KeyframeMap,
  type ParamMap,
  type RangeControlDef,
  type TimelineEvent,
} from './engine/presets';
import { WebGLCrtRenderer } from './engine/webglCrt';
import { SignalDsp } from './engine/signalDsp';
import { AudioEngine, computeAudioFx } from './engine/audioEngine';
import {
  copyBuf,
  muxMP4,
  muxWebM,
  pickCodec,
  type EncodedChunk,
  type ExportFormatId,
} from './engine/muxer';
import { pickSaveDestination, saveToDestination, type SaveDestination } from './engine/fileSave';
import { RustWasmAccelerator } from './engine/wasmBridge';
import { demuxMp4Video } from './engine/mp4Demuxer';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BASE_PARAMS = createBaseParams();

const detectLowSpecHardware = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = nav.deviceMemory;
  const cores = navigator.hardwareConcurrency;
  return (mem !== undefined && mem <= 2) || (cores !== undefined && cores <= 2);
};
const INITIAL_LOW_SPEC = detectLowSpecHardware();

type SourceMode = 'demo' | 'image' | 'video';

export default function App() {
  const viewRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scrubRef = useRef<HTMLInputElement>(null);
  const timeTextRef = useRef<HTMLSpanElement>(null);
  const playBtnRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  // Mutable engine state (kept in refs for 0-React-rerender playback)
  const paramsRef = useRef<ParamMap>({ ...BASE_PARAMS });
  const keysRef = useRef<KeyframeMap>({});
  const eventsRef = useRef<TimelineEvent[]>([]);
  const nextIdRef = useRef<number>(1);
  const tlRef = useRef({ t: 0, dur: 10, play: true, loop: true, step: false });
  const customTextRef = useRef('REC // CH-03');

  const modeRef = useRef<SourceMode>('demo');
  const imgRef = useRef<HTMLImageElement | null>(null);
  const srcDimRef = useRef({ w: 640, h: 480 });
  const dirtyRef = useRef(1);
  const animRef = useRef(true);
  const bypassRef = useRef(false);
  const eqRef = useRef(false);
  const p4ModeRef = useRef(INITIAL_LOW_SPEC);
  const fcRef = useRef(0);
  const xbusyRef = useRef(false);
  const xstopRef = useRef(false);

  // Offscreen canvases (kept at DW x DH for minimal RAM on 2GB systems)
  const dsCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dsCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const postCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const postCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const postImgRef = useRef<ImageData | null>(null);

  const glCrtRef = useRef<WebGLCrtRenderer | null>(null);
  const dspRef = useRef<SignalDsp>(new SignalDsp());
  const audioRef = useRef<AudioEngine>(new AudioEngine());
  const wasmRef = useRef<RustWasmAccelerator>(new RustWasmAccelerator());

  // Direct DOM refs for instant slider & keyframe updates without React tree diffing
  const inputRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});
  const outputRefs = useRef<Record<string, HTMLOutputElement | null>>({});
  const keyBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const objectUrlRef = useRef<string | null>(null);
  const sourceFileRef = useRef<File | null>(null);
  const audioDecodePromiseRef = useRef<Promise<boolean> | null>(null);

  // Structural UI state
  const [, setUiRevision] = useState(0);
  const [eventsList, setEventsList] = useState<TimelineEvent[]>([]);
  const [markersVersion, setMarkersVersion] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [animOn, setAnimOn] = useState(true);
  const [bwOnUi, setBwOnUi] = useState(false);
  const [p4Mode, setP4Mode] = useState(INITIAL_LOW_SPEC);
  const [bypassOn, setBypassOn] = useState(false);
  const [stepOn, setStepOn] = useState(false);
  const [loopOn, setLoopOn] = useState(true);
  const [eqOn, setEqOn] = useState(false);
  const [muteOn, setMuteOn] = useState(false);
  const [lenInput, setLenInput] = useState(10);
  const [preVal, setPreVal] = useState('');
  const [crtVal, setCrtVal] = useState('');
  const [customText, setCustomText] = useState('REC // CH-03');

  const [xq, setXq] = useState(INITIAL_LOW_SPEC ? 0 : 2);
  const [xfps, setXfps] = useState(INITIAL_LOW_SPEC ? 24 : 30);
  const [xfmt, setXfmt] = useState<ExportFormatId>('auto');
  const [xqual, setXqual] = useState(INITIAL_LOW_SPEC ? 0 : 1);

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [statusText, setStatusText] = useState(
    INITIAL_LOW_SPEC
      ? 'P4 / 2GB RAM Lite Mode active (1-pass CRT, 30fps preview, lazy buffers).'
      : 'GPU-accelerated CRT + hardware VideoEncoder export. Asks where to save before/on export.'
  );
  const [exportResult, setExportResult] = useState<{ blob: Blob; ext: string } | null>(null);
  const [modalContent, setModalContent] = useState<
    | null
    | { type: 'video'; url: string }
    | { type: 'json'; text: string }
  >(null);

  /* ---- Keyframe helpers ---- */
  const keyIdx = (k: string, t: number) => {
    const a = keysRef.current[k];
    return a ? a.findIndex((o) => Math.abs(o.t - t) < 0.06) : -1;
  };
  const hasKey = (k: string, t: number) => keyIdx(k, t) >= 0;

  const setKey = (k: string, t: number, v: number) => {
    const a = (keysRef.current[k] = keysRef.current[k] || []);
    const i = keyIdx(k, t);
    if (i >= 0) a[i].v = v;
    else {
      a.push({ t, v });
      a.sort((x, y) => x.t - y.t);
    }
  };

  const delKey = (k: string, t: number) => {
    const i = keyIdx(k, t);
    if (i >= 0) keysRef.current[k].splice(i, 1);
    if (keysRef.current[k] && !keysRef.current[k].length) delete keysRef.current[k];
  };

  const evalParam = (k: string, t: number): number => {
    const a = keysRef.current[k];
    if (!a || a.length === 0) return paramsRef.current[k];
    if (t <= a[0].t) return a[0].v;
    const l = a[a.length - 1];
    if (t >= l.t) return l.v;
    for (let i = 1; i < a.length; i++) {
      if (t <= a[i].t) {
        const p = a[i - 1];
        const q = a[i];
        return tlRef.current.step ? p.v : p.v + ((q.v - p.v) * (t - p.t)) / (q.t - p.t);
      }
    }
    return paramsRef.current[k];
  };

  const evalAll = (t: number): ParamMap => {
    const A: ParamMap = { ...paramsRef.current };
    const K = keysRef.current;
    for (const k in K) A[k] = evalParam(k, t);
    return A;
  };

  const updateKeyBtnClasses = () => {
    const t = tlRef.current.t;
    const K = keysRef.current;
    for (const k in keyBtnRefs.current) {
      const kb = keyBtnRefs.current[k];
      if (!kb) continue;
      kb.className = 'kb' + (hasKey(k, t) ? ' on' : K[k] ? ' h' : '');
    }
  };

  const refreshKeys = () => {
    updateKeyBtnClasses();
    setMarkersVersion((v) => v + 1);
  };

  const fitPreview = () => {
    const oc = canvasRef.current;
    const vw = viewRef.current;
    if (!oc || !vw || !oc.width || !oc.height) return;
    const baseW = Math.min(vw.clientWidth, (vw.clientHeight * oc.width) / oc.height);
    const w = Math.max(1, baseW * (paramsRef.current.zoom || 1));
    if (Math.abs((parseFloat(oc.style.width) || 0) - w) > 1) {
      oc.style.width = `${w}px`;
    }
  };

  const seek = (t: number) => {
    const tl = tlRef.current;
    tl.t = Math.max(0, Math.min(tl.dur, t));
    if (modeRef.current === 'video' && videoRef.current) {
      videoRef.current.currentTime = tl.t;
    }
    if (scrubRef.current) scrubRef.current.value = String(tl.t);
    if (timeTextRef.current) timeTextRef.current.textContent = tl.t.toFixed(2) + 's';
    glCrtRef.current?.resetPersistence();
    dirtyRef.current = 1;
    updateKeyBtnClasses();
  };

  const applyParamValues = (patch: ParamMap) => {
    Object.assign(paramsRef.current, patch);
    for (const k in patch) {
      const inp = inputRefs.current[k];
      if (!inp) continue;
      if (inp instanceof HTMLInputElement && inp.type === 'checkbox') {
        inp.checked = !!patch[k];
      } else {
        inp.value = String(patch[k]);
        const out = outputRefs.current[k];
        if (out) out.textContent = String(patch[k]);
      }
    }
    if (patch.bwOn !== undefined) setBwOnUi(!!patch.bwOn);
    fitPreview();
    dirtyRef.current = 1;
  };

  const setMode = (m: SourceMode, dur: number) => {
    modeRef.current = m;
    tlRef.current.dur = dur;
    tlRef.current.t = 0;
    dspRef.current.hasPrevSd = false;
    glCrtRef.current?.resetPersistence();
    if (scrubRef.current) {
      scrubRef.current.max = String(dur);
      scrubRef.current.value = '0';
    }
    refreshKeys();
    dirtyRef.current = 1;
  };

  /* ---- Source capture directly at even DW x DH (guarantees zero-copy VideoFrame!) ---- */
  const setupSize = (A?: ParamMap, isExport = false) => {
    const { w: W, h: H } = srcDimRef.current;
    const cr = A ? Math.round(A.crop) : paramsRef.current.crop;
    const rawDh = A ? A.dh : paramsRef.current.dh;
    const dh = !isExport && p4ModeRef.current ? Math.min(rawDh, 160) : rawDh;
    const ar = [W / H, 4 / 3, 1, 16 / 9, 3 / 4][cr] || W / H;
    const h = Math.max(16, (dh | 0) & ~1);
    const w = Math.max(16, Math.round(h * ar) & ~1);
    let cw = W;
    let ch = W / ar;
    if (ch > H) {
      ch = H;
      cw = H * ar;
    }
    const dsp = dspRef.current;
    const ds = dsCanvasRef.current;
    if (ds && (w !== dsp.dw || h !== dsp.dh || ds.width !== w || ds.height !== h)) {
      ds.width = w;
      ds.height = h;
      dsp.resize(w, h);
    }
    return { cw, ch, W, H };
  };

  const drawDemoCard = (ctx: CanvasRenderingContext2D, W: number, H: number, t: number) => {
    const c = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
    const bw = W / 7;
    for (let i = 0; i < c.length; i++) {
      ctx.fillStyle = c[i];
      ctx.fillRect(i * bw, 0, bw + 1, H * 0.62);
    }
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, '#000');
    g.addColorStop(1, '#fff');
    ctx.fillStyle = g;
    ctx.fillRect(0, H * 0.62, W, H * 0.12);
    ctx.fillStyle = '#111';
    ctx.fillRect(0, H * 0.74, W, H * 0.26);
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${(H * 0.1) | 0}px monospace`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText('NTSC TEST CARD', W * 0.05, H * 0.9);
    ctx.fillStyle = '#e22';
    ctx.fillRect(W * 0.6 + Math.sin(t * 1.6) * W * 0.25, H * 0.78, H * 0.12, H * 0.12);
  };

  const drawOSD = (ctx: CanvasRenderingContext2D, t: number, A: ParamMap, DW: number, DH: number) => {
    const col = OSD_COLORS[Math.round(A.osdCol) || 0] || OSD_COLORS[0];
    const s = Math.max(10, (DH * 0.095) | 0);
    ctx.font = `bold ${s}px monospace`;
    ctx.lineWidth = Math.max(2, s * 0.16);
    ctx.strokeStyle = '#000';
    ctx.fillStyle = col;
    if (A.osdOn > 0.5) {
      const idx = Math.round(A.osd) || 0;
      let tx = OSD_LABELS[idx] || 'PLAY';
      if (idx === 5 && (Math.floor(t * 2) & 1) === 1) tx = 'REC  ';
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.strokeText(tx, DW * 0.055, DH * 0.065);
      ctx.fillText(tx, DW * 0.055, DH * 0.065);
    }
    const om = Math.round(A.osdMode) || 0;
    if (om === 1 || om === 3) {
      const tot = Math.max(0, Math.floor(t));
      const hh = Math.floor(tot / 3600);
      const mm = String(Math.floor((tot % 3600) / 60)).padStart(2, '0');
      const ss2 = String(tot % 60).padStart(2, '0');
      const cnt = `${hh}:${mm}:${ss2}`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'right';
      ctx.strokeText(cnt, DW * 0.945, DH * 0.065);
      ctx.fillText(cnt, DW * 0.945, DH * 0.065);
    }
    if (om === 2 || om === 3) {
      const sec = Math.floor(t) % 60;
      const min = (37 + Math.floor(t / 60)) % 60;
      const ds2 = String(sec).padStart(2, '0');
      const dm = String(min).padStart(2, '0');
      const s2 = Math.max(9, (DH * 0.075) | 0);
      ctx.font = `bold ${s2}px monospace`;
      ctx.lineWidth = Math.max(2, s2 * 0.16);
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      ctx.strokeText(`PM 09:${dm}:${ds2}`, DW * 0.055, DH * 0.93);
      ctx.fillText(`PM 09:${dm}:${ds2}`, DW * 0.055, DH * 0.93);
      ctx.textAlign = 'right';
      ctx.strokeText('DEC 12 1994', DW * 0.945, DH * 0.93);
      ctx.fillText('DEC 12 1994', DW * 0.945, DH * 0.93);
    }
    ctx.textAlign = 'left';
  };

  const drawCustomText = (
    ctx: CanvasRenderingContext2D,
    t: number,
    A: ParamMap,
    DW: number,
    DH: number
  ) => {
    const raw = customTextRef.current;
    if (!raw.trim()) return;
    const blink = A.txtBlink || 0;
    if (blink > 0 && ((t * (1 + blink * 4)) % 1) > 0.56) return;

    const lines = raw.split('\n');
    const px = Math.max(8, Math.round((A.txtSize || 16) * (DH / 240)));
    const fontTmpl = CUSTOM_TEXT_FONTS[Math.round(A.txtFont) || 0] || CUSTOM_TEXT_FONTS[0];
    const col = CUSTOM_TEXT_COLORS[Math.round(A.txtCol) || 0] || CUSTOM_TEXT_COLORS[0];
    const style = Math.round(A.txtShadow) || 0;

    ctx.save();
    ctx.font = fontTmpl.replace('{S}', String(px));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const cx = (DW * (A.txtX ?? 50)) / 100;
    const lineH = px * 1.24;
    const cy0 = (DH * (A.txtY ?? 86)) / 100 - ((lines.length - 1) * lineH) * 0.5;

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const y = cy0 + li * lineH;
      if (style === 2) {
        const m = ctx.measureText(line);
        const padX = Math.max(4, px * 0.35);
        const padY = Math.max(2, px * 0.18);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(cx - m.width * 0.5 - padX, y - px * 0.55 - padY, m.width + padX * 2, px + padY * 2);
      } else if (style === 0) {
        ctx.lineWidth = Math.max(2, px * 0.18);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#000';
        ctx.strokeText(line, cx, y);
      } else if (style === 1) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
        ctx.fillText(line, cx + Math.max(1, px * 0.1), y + Math.max(1, px * 0.1));
      }
      ctx.fillStyle = col;
      ctx.fillText(line, cx, y);
    }
    ctx.restore();
  };

  const produce = (
    t: number,
    A: ParamMap,
    S: number,
    sd0: number,
    frameIdx = 0,
    isExport = false,
    videoFrameOverride?: CanvasImageSource | null,
    forceLite = false
  ) => {
    const dsp = dspRef.current;
    const ds = dsCanvasRef.current;
    const dsx = dsCtxRef.current;
    const crt = glCrtRef.current;
    if (!ds || !dsx || !crt) return;

    const byp = bypassRef.current;
    dsp.setSeed(sd0);
    const fz = !byp && paramsRef.current.glitchOn && A.stutter > 0 && dsp.rnd() < A.stutter * 0.4;
    const { cw, ch, W, H } = setupSize(A, isExport);
    const DW = dsp.dw;
    const DH = dsp.dh;
    const liteMode = p4ModeRef.current || forceLite;

    if (!fz) {
      dsx.imageSmoothingEnabled = (Math.round(A.samp) || 0) === 1;
      const sx0 = (W - cw) * 0.5;
      const sy0 = (H - ch) * 0.5;
      if (videoFrameOverride) {
        dsx.drawImage(videoFrameOverride, sx0, sy0, cw, ch, 0, 0, DW, DH);
      } else if (modeRef.current === 'image' && imgRef.current) {
        dsx.drawImage(imgRef.current, sx0, sy0, cw, ch, 0, 0, DW, DH);
      } else if (modeRef.current === 'video' && videoRef.current) {
        dsx.drawImage(videoRef.current, sx0, sy0, cw, ch, 0, 0, DW, DH);
      } else {
        dsx.save();
        dsx.scale(DW / cw, DH / ch);
        dsx.translate(-sx0, -sy0);
        drawDemoCard(dsx, W, H, t);
        dsx.restore();
      }
    }

    if (byp) {
      crt.render(ds, null, DW, DH, S, A, false, true, 0, liteMode);
      return;
    }

    const glitchOn = !!paramsRef.current.glitchOn;
    const ntscOn = !!paramsRef.current.ntscOn;
    const crtOn = !!paramsRef.current.crtOn;
    const txtActive = !!(A.txtOn > 0.5 && customTextRef.current.trim().length > 0);
    const txtBurn = (A.txtBurn ?? 1) >= 0.5;

    if (glitchOn) {
      if (A.blue > 0) {
        dsx.fillStyle = `rgba(4,20,185,${Math.min(1, Math.max(0, (A.blue - 0.3) / 0.4))})`;
        dsx.fillRect(0, 0, DW, DH);
      }
      if (A.osdOn > 0.5 || (Math.round(A.osdMode) || 0) > 0) {
        drawOSD(dsx, t, A, DW, DH);
      }
    }

    if (txtActive && txtBurn) {
      drawCustomText(dsx, t, A, DW, DH);
    }

    const bwActive = (A.bwOn || 0) > 0.5;
    const needSignal =
      ntscOn || glitchOn || bwActive || eventsRef.current.length > 0 || Math.round(A.interlace) > 0;

    let processed: Uint8ClampedArray | HTMLCanvasElement;
    if (needSignal) {
      const sd = dsx.getImageData(0, 0, DW, DH).data;
      const wasmOut = wasmRef.current.isReady()
        ? wasmRef.current.process(
            sd,
            DW,
            DH,
            t,
            frameIdx,
            sd0,
            A,
            eventsRef.current,
            ntscOn,
            glitchOn
          )
        : null;
      processed = wasmOut || dsp.process(sd, t, A, frameIdx, eventsRef.current, ntscOn, glitchOn);

      let hvSag = 0;
      const sagAmount =
        (A.bwOn || 0) > 0.5
          ? (A.bwHvSag || 0) > 0.01
            ? { scale: 0.075, amt: A.bwHvSag || 0, dspVal: dsp.bwHvSagVal }
            : null
          : (A.crtSag || 0) > 0.01
          ? { scale: 0.055, amt: A.crtSag || 0, dspVal: dsp.colorHvSagVal }
          : null;
      if (sagAmount) {
        if (wasmOut) {
          let sum = 0;
          const step = Math.max(4, Math.floor(wasmOut.length / 256) & ~3);
          let cnt = 0;
          for (let i = 1; i < wasmOut.length; i += step) {
            sum += wasmOut[i];
            cnt++;
          }
          hvSag = (sum / Math.max(1, cnt * 255)) * sagAmount.amt * sagAmount.scale;
        } else {
          hvSag = sagAmount.dspVal;
        }
      }

      // Clean post-VHS text overlay drawn right before CRT scanlines
      if (txtActive && !txtBurn) {
        let post = postCanvasRef.current;
        if (!post) {
          post = document.createElement('canvas');
          postCanvasRef.current = post;
          postCtxRef.current = post.getContext('2d');
        }
        if (post.width !== DW || post.height !== DH) {
          post.width = DW;
          post.height = DH;
          postImgRef.current = null;
        }
        const pcx = postCtxRef.current;
        if (pcx) {
          if (!postImgRef.current) postImgRef.current = pcx.createImageData(DW, DH);
          postImgRef.current.data.set(processed);
          pcx.putImageData(postImgRef.current, 0, 0);
          drawCustomText(pcx, t, A, DW, DH);
          processed = post;
        }
      }
      crt.render(processed, A.cmp > 0 ? ds : null, DW, DH, S, A, crtOn, false, hvSag, liteMode);
      return;
    } else {
      if (txtActive && !txtBurn) drawCustomText(dsx, t, A, DW, DH);
      processed = ds;
    }

    crt.render(processed, A.cmp > 0 ? ds : null, DW, DH, S, A, crtOn, false, 0, liteMode);
  };

  /* ---- Main animation & video-frame synced loop ---- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ds = document.createElement('canvas');
    ds.width = 320;
    ds.height = 240;
    dsCanvasRef.current = ds;
    dsCtxRef.current = ds.getContext('2d', { willReadFrequently: true });
    glCrtRef.current = new WebGLCrtRenderer(canvas);
    dspRef.current.resize(320, 240);

    wasmRef.current.init().catch(() => {});
    if (typeof VideoEncoder !== 'undefined') {
      pickCodec(640, 480, true, 30, 'auto').catch(() => {});
      pickCodec(640, 480, false, 30, 'auto').catch(() => {});
    }

    const onResize = () => fitPreview();
    window.addEventListener('resize', onResize);

    let hasNewVideoFrame = true;
    let rvfcId = 0;
    const vid = videoRef.current;
    const scheduleRvfc = () => {
      if (!vid || typeof vid.requestVideoFrameCallback !== 'function') return;
      rvfcId = vid.requestVideoFrameCallback(() => {
        hasNewVideoFrame = true;
        scheduleRvfc();
      });
    };
    scheduleRvfc();

    let rafId = 0;
    let last = 0;
    let uic = 0;

    const tick = (ts: number) => {
      rafId = requestAnimationFrame(tick);
      if (xbusyRef.current) return;
      const minFrameMs = p4ModeRef.current ? 33 : 16;
      if (ts - last < minFrameMs) return;
      const dt = Math.min(0.1, (ts - last) / 1000);
      last = ts;

      const tl = tlRef.current;
      const mode = modeRef.current;
      if (mode === 'video' && vid) {
        tl.t = vid.currentTime;
        tl.dur = vid.duration || tl.dur;
        tl.play = !vid.paused;
      } else if (tl.play) {
        tl.t += dt;
        if (tl.t >= tl.dur) {
          if (tl.loop) tl.t = 0;
          else {
            tl.t = tl.dur;
            tl.play = false;
          }
        }
      }

      if (playBtnRef.current) {
        playBtnRef.current.textContent = tl.play ? '⏸' : '▶';
      }

      const A = evalAll(tl.t);
      const fx = computeAudioFx(
        tl.t,
        A,
        eventsRef.current,
        evalParam,
        !!paramsRef.current.audioOn,
        bypassRef.current,
        eqRef.current
      );
      if (vid) audioRef.current.tick(vid, mode, tl.t, dt, fx, xbusyRef.current);

      const vidPlaying = mode === 'video' && vid && !vid.paused;
      const shouldRender =
        dirtyRef.current ||
        animRef.current ||
        (mode !== 'video' && tl.play) ||
        (vidPlaying && (hasNewVideoFrame || !vid?.requestVideoFrameCallback));

      if (!shouldRender) return;
      dirtyRef.current = 0;
      hasNewVideoFrame = false;

      const t = tl.t;
      const uiMask = p4ModeRef.current ? 7 : 3;
      if (!((uic++) & uiMask)) {
        const K = keysRef.current;
        for (const k in K) {
          const inp = inputRefs.current[k];
          if (inp && document.activeElement !== inp) {
            inp.value = String(A[k]);
            const out = outputRefs.current[k];
            if (out) out.textContent = (+A[k]).toFixed(2);
          }
        }
        if (scrubRef.current) {
          scrubRef.current.max = String(tl.dur);
          if (document.activeElement !== scrubRef.current) {
            scrubRef.current.value = String(t);
          }
        }
        if (timeTextRef.current) {
          timeTextRef.current.textContent = t.toFixed(2) + 's';
        }
        updateKeyBtnClasses();
      }

      setupSize(A, false);
      const fId = animRef.current ? ++fcRef.current : 0;
      const maxPrevScale = p4ModeRef.current ? 2 : 4;
      const targetPrevW = p4ModeRef.current ? 480 : A.pq ? 960 : 640;
      const scale = Math.min(maxPrevScale, Math.max(2, Math.round(targetPrevW / dspRef.current.dw)));
      produce(t, A, scale, fId * 7919 + 7, fId, false);
      fitPreview();
    };

    setMode('demo', 10);
    tlRef.current.play = true;
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      if (vid && rvfcId && typeof vid.cancelVideoFrameCallback === 'function') {
        vid.cancelVideoFrameCallback(rvfcId);
      }
      window.removeEventListener('resize', onResize);
      glCrtRef.current?.dispose();
    };
  }, []);

  /* ---- Warm WebCodecs cache whenever export target geometry/format changes ---- */
  useEffect(() => {
    if (typeof VideoEncoder === 'undefined') return;
    const PW = [480, 640, 960, 1280][xq] || 960;
    const { w: W, h: H } = srcDimRef.current;
    const cr = Math.round(paramsRef.current.crop) || 0;
    const rawDh = paramsRef.current.dh || 240;
    const ar = [W / H, 4 / 3, 1, 16 / 9, 3 / 4][cr] || W / H;
    const dh = Math.max(16, (rawDh | 0) & ~1);
    const dw = Math.max(16, Math.round(dh * ar) & ~1);
    const S = Math.max(1, Math.round(PW / dw));
    const W2 = (dw * S) & ~1;
    const H2 = (dh * S) & ~1;
    const fps = xfps || 30;
    pickCodec(W2, H2, true, fps, xfmt).catch(() => {});
    pickCodec(W2, H2, false, fps, xfmt).catch(() => {});
  }, [xq, xfps, xfmt]);

  /* ---- Media loading ---- */
  const loadFile = async (f: File | undefined | null) => {
    if (!f) return;
    const vid = videoRef.current;
    if (!vid) return;
    audioRef.current.ensure(vid);
    audioRef.current.stop();
    audioRef.current.abuf = null;
    audioDecodePromiseRef.current = null;
    sourceFileRef.current = null;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    const u = URL.createObjectURL(f);
    objectUrlRef.current = u;

    const lowerName = f.name.toLowerCase();
    const isVideo =
      f.type.startsWith('video') || /\.(mp4|m4v|mov|webm|mkv|avi|ogv|mpeg|mpg)$/i.test(lowerName);
    const isImage =
      f.type.startsWith('image') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(lowerName);

    if (isVideo) {
      sourceFileRef.current = f;
      vid.muted = false;
      vid.volume = 1;
      vid.preservesPitch = false;
      (vid as unknown as { mozPreservesPitch?: boolean }).mozPreservesPitch = false;
      (vid as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = false;
      vid.src = u;
      vid.loop = tlRef.current.loop;
      vid.onseeked = () => {
        dirtyRef.current = 1;
      };
      vid.onloadeddata = () => {
        srcDimRef.current = { w: vid.videoWidth || 640, h: vid.videoHeight || 480 };
        setMode('video', vid.duration || 10);
        audioRef.current.ensure(vid);
        vid
          .play()
          .then(() => {
            tlRef.current.play = true;
          })
          .catch(() => {
            setStatusText('Tap ▶ to start playback with sound.');
          });
      };
      const maxAudioBytes = p4ModeRef.current ? 256 * 1024 * 1024 : 512 * 1024 * 1024;
      const decodePromise = audioRef.current.decodeFile(f, maxAudioBytes).then((decoded) => {
        vid.muted = decoded;
        return decoded;
      });
      audioDecodePromiseRef.current = decodePromise;
      await decodePromise;
    } else if (isImage) {
      const i = new Image();
      i.onload = () => {
        imgRef.current = i;
        srcDimRef.current = { w: i.width, h: i.height };
        setMode('image', Math.max(1, lenInput || 10));
        tlRef.current.play = true;
        URL.revokeObjectURL(u);
        objectUrlRef.current = null;
      };
      i.src = u;
    }
  };

  /* ---- Events ---- */
  const addEvent = (type: EventType, start: number, len: number, overrides?: ParamMap) => {
    const evs = eventsRef.current;
    const nextN = Math.max(0, ...evs.filter((x) => x.type === type).map((x) => x.n)) + 1;
    const id = nextIdRef.current++;
    const e: TimelineEvent = { id, type, start, len, n: nextN };
    evs.push(e);
    Object.assign(paramsRef.current, createDefaultEventParams(type, id));
    if (overrides) {
      const q: ParamMap = {};
      for (const k in overrides) q[`e${id}.${k}`] = overrides[k];
      Object.assign(paramsRef.current, q);
    }
    setEventsList([...evs]);
    refreshKeys();
    dirtyRef.current = 1;
    return e;
  };

  const delEvent = (id: number) => {
    const evs = eventsRef.current;
    const idx = evs.findIndex((x) => x.id === id);
    if (idx >= 0) evs.splice(idx, 1);
    const pf = `e${id}.`;
    for (const k of Object.keys(paramsRef.current)) if (k.startsWith(pf)) delete paramsRef.current[k];
    for (const k of Object.keys(keysRef.current)) if (k.startsWith(pf)) delete keysRef.current[k];
    delete inputRefs.current[pf];
    setEventsList([...evs]);
    refreshKeys();
    dirtyRef.current = 1;
  };

  const clearEvents = () => {
    for (const e of [...eventsRef.current]) {
      const pf = `e${e.id}.`;
      for (const k of Object.keys(paramsRef.current)) if (k.startsWith(pf)) delete paramsRef.current[k];
      for (const k of Object.keys(keysRef.current)) if (k.startsWith(pf)) delete keysRef.current[k];
    }
    eventsRef.current = [];
    setEventsList([]);
    refreshKeys();
    dirtyRef.current = 1;
  };

  const loadReferencePack = () => {
    clearEvents();
    addEvent('track', 0, 0, {
      pos: 0.12, th: 0.012, tn: 0.3, sh: 0.1, col: 0.8, bw: 0.3,
      bend: 0.2, bendD: 0.2, bl: 0, stretch: 0.2, jump: 0.008, auto: 0,
    });
    addEvent('track', 0, 0, {
      pos: 0.93, th: 0.01, tn: 0.3, sh: 0.08, col: 0.8, bw: 0.3,
      bend: 0.2, bendD: 0, bl: 0, stretch: 0.2, auto: 0,
    });
    addEvent('track', 1, 3.6, {
      pos: 0.8, th: 0.13, tn: 0.8, sh: 0.5, col: 0.5, bw: 0.6,
      bl: 0.4, bend: 0.6, bendD: 0.4, wave: 1.5, jump: 0.015, stretch: 0.5, soft: 0.5, auto: -0.13,
    });
    addEvent('track', 4.6, 2.2, {
      pos: 0.75, th: 0.012, tn: 0.5, sh: 0.2, col: 0.3, bw: 0.8,
      bl: 0.1, bend: 0.3, bendD: 0.2, stretch: 0.3, auto: -0.3,
    });
    addEvent('vhold', 3, 1.4, {
      off: 0, str: 0, wrap: 1, auto: 0.9, top: 0.05, bot: 0.03, tear: 0.4,
    });
    addEvent('hhold', 4, 1.2, { off: 0.12, str: 0.5, seam: 0.55, tint: 40 });
    addEvent('hhold', 5.8, 0.5, { liq: 0.9, seam: 0, off: 0, str: 0, sw: 0 });
    addEvent('scan', 6.4, 2.8, {
      pos: 0.05, auto: 0.3, th: 0.012, len: 0.35, dir: 1, var: 0.6,
      bw: 1, bright: 0.3, warp: 0.5, amp: 0.4, wave: 1.5,
    });
    addEvent('audio', 4, 2.4, { muf: 0.85, rate: 0.64, wob: 0.6, ramp: 0.7 });
    applyParamValues({ over: 0.35, tear: 0.15, hueLink: 0.9, jit: 0.1 });
    seek(0);
    setUiRevision((v) => v + 1);
  };

  /* ---- Native Save-As Snapshot & Export ---- */
  const handleSnapshot = async () => {
    const oc = canvasRef.current;
    if (!oc) return;
    const filename = `ntscrt-${Date.now()}.png`;
    const dest = await pickSaveDestination(filename, 'png');
    if (!dest) {
      setStatusText('Snapshot save cancelled.');
      return;
    }
    // Redraw synchronously right before toBlob so preserveDrawingBuffer=false always captures live pixels
    const A = evalAll(tlRef.current.t);
    setupSize(A, false);
    const scale = Math.max(2, Math.round((A.pq ? 960 : 640) / dspRef.current.dw));
    const fId = fcRef.current;
    produce(tlRef.current.t, A, scale, fId * 7919 + 7, fId, false);
    const blob = await new Promise<Blob | null>((res) => oc.toBlob(res, 'image/png'));
    if (!blob) return;
    const msg = await saveToDestination(dest, blob);
    setStatusText(msg);
  };

  const seekVideoTo = (vid: HTMLVideoElement, s: number) =>
    new Promise<void>((res) => {
      if (Math.abs(vid.currentTime - s) < 0.002) return res();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        vid.removeEventListener('seeked', finish);
        res();
      };
      vid.addEventListener('seeked', finish);
      vid.currentTime = s;
      setTimeout(finish, 600);
    });

  const exportRT = async (saveDest: SaveDestination | null) => {
    const oc = canvasRef.current;
    const vid = videoRef.current;
    if (!oc || !vid || typeof MediaRecorder === 'undefined') {
      setStatusText('This browser cannot record video.');
      return;
    }
    audioRef.current.ensure(vid);
    if (audioDecodePromiseRef.current) {
      await audioDecodePromiseRef.current.catch(() => false);
    }
    vid.muted = !!audioRef.current.abuf;
    const fps = xfps || 30;
    const cs = oc.captureStream(fps);
    const tr = [...cs.getVideoTracks()];
    if (modeRef.current === 'video' && audioRef.current.dst) {
      tr.push(...audioRef.current.dst.stream.getAudioTracks());
    }
    const mt = [
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm',
    ].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(new MediaStream(tr), mt ? { mimeType: mt, videoBitsPerSecond: 6e6 } : {});
    const ext = (rec.mimeType || mt || '').includes('mp4') ? 'mp4' : 'webm';
    const ch: BlobPart[] = [];
    setExporting(true);
    setExportResult(null);
    rec.ondataavailable = (e) => {
      if (e.data.size) ch.push(e.data);
    };
    rec.onstop = async () => {
      vid.onended = null;
      setExporting(false);
      tlRef.current.loop = true;
      setLoopOn(true);
      vid.loop = true;
      const blob = new Blob(ch, { type: `video/${ext}` });
      ch.length = 0;
      if (saveDest && saveDest.kind !== 'download') {
        const msg = await saveToDestination(saveDest, blob);
        setStatusText(`${msg} (${(blob.size / 1048576).toFixed(1)} MB)`);
      } else {
        setExportResult({ blob, ext });
      }
    };
    xstopRef.current = false;
    tlRef.current.loop = false;
    setLoopOn(false);
    vid.loop = false;
    seek(0);
    if (modeRef.current === 'video') {
      await vid.play().catch(() => {});
      vid.onended = () => {
        try {
          if (rec.state !== 'inactive') rec.stop();
        } catch {
          // ignore
        }
      };
    } else {
      tlRef.current.play = true;
      setTimeout(() => {
        try {
          if (rec.state !== 'inactive') {
            rec.stop();
            tlRef.current.play = false;
          }
        } catch {
          // ignore
        }
      }, tlRef.current.dur * 1000 + 150);
    }
    setStatusText('Recording in real time (no WebCodecs)…');
    rec.start(250);
  };

  const handleExport = async () => {
    if (xbusyRef.current) return;
    if (typeof VideoEncoder === 'undefined') {
      const dest = await pickSaveDestination(`ntscrt-${Date.now()}.webm`, 'webm');
      if (!dest) {
        setStatusText('Export cancelled.');
        return;
      }
      return exportRT(dest);
    }

    const oc = canvasRef.current;
    const vid = videoRef.current;
    if (!oc || !vid) return;

    const fps = xfps || 30;
    const PW = [480, 640, 960, 1280][xq] || 960;
    const mayHaveA =
      modeRef.current === 'video' && (!!audioRef.current.abuf || !!audioDecodePromiseRef.current);
    const dur = tlRef.current.dur;
    const N = Math.max(1, Math.floor(dur * fps));

    setupSize(evalAll(0), true);
    const DW = dspRef.current.dw;
    const DH = dspRef.current.dh;
    const S = Math.max(1, Math.round(PW / DW));
    const W2 = (DW * S) & ~1;
    const H2 = (DH * S) & ~1;

    const cd = await pickCodec(W2, H2, mayHaveA, fps, xfmt);
    if (!cd) {
      setStatusText('Selected format/codec is not supported on this device. Try Auto or WebM.');
      return;
    }

    // Prompt Save-As immediately while user gesture is active!
    const saveDest = await pickSaveDestination(`ntscrt-${Date.now()}.${cd.f}`, cd.f);
    if (!saveDest) {
      setStatusText('Export cancelled.');
      return;
    }

    xbusyRef.current = true;
    xstopRef.current = false;
    setExporting(true);
    setExportResult(null);
    vid.pause();
    audioRef.current.stop();
    tlRef.current.play = false;
    glCrtRef.current?.resetPersistence();
    if ((paramsRef.current.bwOn || 0) <= 0.5) {
      dspRef.current.releaseBwBuffers();
    }

    const vch: EncodedChunk[] = [];
    const ach: EncodedChunk[] = [];

    try {
      // Finish or retry audio decoding so exported video keeps audio even if user clicked fast
      if (modeRef.current === 'video') {
        if (audioDecodePromiseRef.current) {
          await audioDecodePromiseRef.current.catch(() => false);
        }
        if (!audioRef.current.abuf && sourceFileRef.current) {
          const maxAudioBytes = p4ModeRef.current ? 256 * 1024 * 1024 : 512 * 1024 * 1024;
          await audioRef.current.decodeFile(sourceFileRef.current, maxAudioBytes);
        }
      }
      const encodeAudio =
        modeRef.current === 'video' && !!audioRef.current.abuf && cd.audioSupported;

      let hasAnyKey = false;
      for (const _k in keysRef.current) {
        hasAnyKey = true;
        break;
      }
      const evalForFrame = (t: number) => (hasAnyKey ? evalAll(t) : paramsRef.current);
      const forceLite = xqual <= 1;

      const plan = Array.from({ length: N }, (_, idx) => idx / fps);
      let vdesc: Uint8Array | null = null;
      let adesc: Uint8Array | null = null;
      let encErr: Error | null = null;

      const venc = new VideoEncoder({
        output: (c, m) => {
          const d = new Uint8Array(c.byteLength);
          c.copyTo(d);
          vch.push({
            ts: c.timestamp,
            dur: c.duration || Math.round(1e6 / fps),
            key: c.type === 'key',
            data: d,
          });
          if (!vdesc && m?.decoderConfig?.description) vdesc = copyBuf(m.decoderConfig.description);
        },
        error: (e) => {
          encErr = e;
        },
      });

      const baseBitrate = [1.8e6, 3.2e6, 6.2e6, 10.5e6][xqual] || 6.2e6;
      const vcfg: VideoEncoderConfig = {
        codec: cd.c,
        width: W2,
        height: H2,
        bitrate: Math.round(baseBitrate * (fps > 35 ? 1.3 : 1)),
        framerate: fps,
        hardwareAcceleration: cd.hw,
        latencyMode: 'realtime',
      };
      if (cd.c.startsWith('avc')) {
        (vcfg as VideoEncoderConfig & { avc?: { format: string } }).avc = { format: 'avc' };
      }
      venc.configure(vcfg);

      // Zero-copy GPU capture whenever DW*S === W2 && DH*S === H2
      const needCrop = oc.width !== W2 || oc.height !== H2;
      const xc = needCrop ? document.createElement('canvas') : null;
      const xcx = xc ? xc.getContext('2d') : null;
      if (xc) {
        xc.width = W2;
        xc.height = H2;
      }

      const t0 = performance.now();
      let lastReportMs = 0;
      let i = 0;
      dspRef.current.hasPrevSd = false;

      const emit = async () => {
        let vfSource: HTMLCanvasElement = oc;
        if (xc && xcx) {
          xcx.drawImage(oc, 0, 0, W2, H2);
          vfSource = xc;
        }
        const vf = new VideoFrame(vfSource, {
          timestamp: Math.round((i * 1e6) / fps),
          duration: Math.round(1e6 / fps),
        });
        venc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
        vf.close();
        i++;
        while (venc.encodeQueueSize > 8) await sleep(1);
      };

      const maybeReport = async (force = false) => {
        const now = performance.now();
        if (!force && now - lastReportMs < 220) return;
        lastReportMs = now;
        const el = (now - t0) / 1000;
        const r = i / Math.max(0.1, el);
        const pct = (i / N) * (encodeAudio ? 0.9 : 1);
        setProgress(pct);
        setStatusText(
          `Turbo Render ${Math.round((i / N) * 100)}% · ${r.toFixed(1)} fps · ~${Math.max(
            0,
            Math.round((N - i) / r)
          )}s left`
        );
        await sleep(0);
      };

      // Path A: Hardware WebCodecs MP4 VideoDecoder (300-1000+ fps without VSync/seek throttling)
      let usedFastMp4Decoder = false;
      if (
        modeRef.current === 'video' &&
        sourceFileRef.current &&
        typeof VideoDecoder !== 'undefined' &&
        typeof EncodedVideoChunk !== 'undefined'
      ) {
        try {
          const mp4 = await demuxMp4Video(sourceFileRef.current);
          if (mp4 && mp4.samples.length > 0) {
            let decHw: HardwareAcceleration | null = null;
            for (const hwTry of ['prefer-hardware', 'no-preference'] as const) {
              const sup = await VideoDecoder.isConfigSupported({
                codec: mp4.codec,
                description: mp4.description.length ? mp4.description : undefined,
                hardwareAcceleration: hwTry,
              }).catch(() => ({ supported: false }));
              if (sup.supported) {
                decHw = hwTry;
                break;
              }
            }

            if (decHw) {
              usedFastMp4Decoder = true;
              const srcFile = sourceFileRef.current;
              const decodedQueue: { pts: number; frame: VideoFrame }[] = [];
              let curFrame: VideoFrame | null = null;
              let decErr: Error | null = null;
              let decFlushed = false;
              let wakeOutput: (() => void) | null = null;

              const vdec = new VideoDecoder({
                output: (frame) => {
                  decodedQueue.push({ pts: frame.timestamp, frame });
                  if (decodedQueue.length > 1 && decodedQueue[decodedQueue.length - 1].pts < decodedQueue[decodedQueue.length - 2].pts) {
                    decodedQueue.sort((a, b) => a.pts - b.pts);
                  }
                  if (wakeOutput) {
                    const fn = wakeOutput;
                    wakeOutput = null;
                    fn();
                  }
                },
                error: (e) => {
                  decErr = e;
                  if (wakeOutput) {
                    const fn = wakeOutput;
                    wakeOutput = null;
                    fn();
                  }
                },
              });

              vdec.configure({
                codec: mp4.codec,
                description: mp4.description.length ? mp4.description : undefined,
                hardwareAcceleration: decHw,
              });

              let sIdx = 0;
              let winStart = 0;
              let winEnd = 0;
              let winBytes: Uint8Array | null = null;

              const readSampleBytes = async (offset: number, size: number): Promise<Uint8Array> => {
                if (!winBytes || offset < winStart || offset + size > winEnd) {
                  const readSize = Math.max(2 * 1024 * 1024, size);
                  winStart = offset;
                  winEnd = Math.min(srcFile.size, offset + readSize);
                  winBytes = new Uint8Array(await srcFile.slice(winStart, winEnd).arrayBuffer());
                }
                const rel = offset - winStart;
                return winBytes.subarray(rel, rel + size);
              };

              const feedMore = async () => {
                while (
                  sIdx < mp4.samples.length &&
                  vdec.decodeQueueSize < 8 &&
                  decodedQueue.length < 10 &&
                  !decErr
                ) {
                  const smp = mp4.samples[sIdx];
                  const bytes = await readSampleBytes(smp.offset, smp.size);
                  vdec.decode(
                    new EncodedVideoChunk({
                      type: smp.key || sIdx === 0 ? 'key' : 'delta',
                      timestamp: smp.ptsUs,
                      duration: smp.durUs,
                      data: bytes,
                    })
                  );
                  sIdx++;
                }
                if (sIdx >= mp4.samples.length && !decFlushed && !decErr) {
                  decFlushed = true;
                  vdec.flush().then(
                    () => {
                      if (wakeOutput) {
                        const fn = wakeOutput;
                        wakeOutput = null;
                        fn();
                      }
                    },
                    (e) => {
                      decErr = e;
                      if (wakeOutput) {
                        const fn = wakeOutput;
                        wakeOutput = null;
                        fn();
                      }
                    }
                  );
                }
              };

              const waitForDecodeEvent = () =>
                new Promise<void>((res) => {
                  wakeOutput = res;
                  setTimeout(() => {
                    if (wakeOutput === res) {
                      wakeOutput = null;
                      res();
                    }
                  }, 150);
                });

              try {
                const halfFrameUs = Math.round(500_000 / fps);
                while (i < N && !xstopRef.current && !encErr && !decErr) {
                  const targetUs = Math.round((i * 1e6) / fps);

                  // Ensure decoder has produced past targetUs (or finished flushing)
                  while (!decErr && !xstopRef.current) {
                    while (
                      decodedQueue.length > 0 &&
                      (!curFrame || decodedQueue[0].pts <= targetUs + halfFrameUs)
                    ) {
                      curFrame?.close();
                      curFrame = decodedQueue.shift()!.frame;
                    }
                    const haveNextAfter = decodedQueue.length > 0 && decodedQueue[0].pts > targetUs + halfFrameUs;
                    if (curFrame && (haveNextAfter || (decFlushed && vdec.decodeQueueSize === 0))) {
                      break;
                    }
                    await feedMore();
                    if (!decodedQueue.length && (!decFlushed || vdec.decodeQueueSize > 0)) {
                      await waitForDecodeEvent();
                    } else if (decFlushed && vdec.decodeQueueSize === 0 && !decodedQueue.length) {
                      break;
                    }
                  }

                  if (decErr && i === 0) break;
                  if (!curFrame) {
                    if (decFlushed && vdec.decodeQueueSize === 0) break;
                    continue;
                  }

                  const t = plan[i];
                  produce(t, evalForFrame(t), S, (i + 1) * 7919 + 7, i, true, curFrame, forceLite);
                  await emit();
                  await maybeReport();
                }
              } finally {
                curFrame?.close();
                while (decodedQueue.length > 0) decodedQueue.shift()?.frame.close();
                try {
                  vdec.close();
                } catch {
                  // ignore
                }
              }

              // If VideoDecoder hit an unsupported stream quirk on frame 0, fall back seamlessly
              if (decErr && i === 0) {
                usedFastMp4Decoder = false;
              }
            }
          }
        } catch {
          if (i === 0) usedFastMp4Decoder = false;
        }
      }

      // Path B: Accelerated <video> playback with requestVideoFrameCallback (no throttling < 2x)
      const playing =
        !usedFastMp4Decoder &&
        modeRef.current === 'video' &&
        typeof vid.requestVideoFrameCallback === 'function';
      if (playing && i < N && !xstopRef.current && !encErr) {
        vid.muted = true;
        vid.loop = false;
        await seekVideoTo(vid, plan[i] || 0);
        let rate = 6.0;
        let dups = 0;
        let seen = 0;
        let ended = false;
        let resolveWait: (() => void) | null = null;
        vid.onended = () => {
          ended = true;
          resolveWait?.();
        };
        try {
          vid.playbackRate = rate;
        } catch {
          rate = 1;
        }
        await vid.play().catch(() => {});
        const nf = () =>
          new Promise<VideoFrameCallbackMetadata | null>((r) => {
            if (ended) return r(null);
            let done = false;
            const to = setTimeout(() => {
              if (done) return;
              done = true;
              resolveWait = null;
              r(null);
            }, 900);
            resolveWait = () => {
              if (done) return;
              done = true;
              clearTimeout(to);
              resolveWait = null;
              r(null);
            };
            vid.requestVideoFrameCallback((_a, m) => {
              if (done) return;
              done = true;
              clearTimeout(to);
              resolveWait = null;
              r(m);
            });
          });
        while (i < N && !xstopRef.current && !encErr && !ended) {
          const m = await nf();
          if (!m) break;
          const mt = m.mediaTime;
          if (mt + 0.5 / fps < i / fps) continue;
          let first = true;
          let cnt = 0;
          while (i < N && i / fps <= mt + 0.5 / fps) {
            if (first) {
              const t = plan[i];
              produce(t, evalForFrame(t), S, (i + 1) * 7919 + 7, i, true, null, forceLite);
              first = false;
            }
            cnt++;
            await emit();
          }
          seen++;
          if (cnt > 1) dups += cnt - 1;
          if (seen % 15 === 0) {
            if (dups > 4) rate = Math.max(2.0, rate * 0.9);
            else if (dups <= 1 && rate < 12) rate = Math.min(12, rate * 1.25);
            try {
              vid.playbackRate = rate;
            } catch {
              // ignore
            }
            dups = 0;
          }
          await maybeReport();
        }
        vid.onended = null;
        vid.pause();
        vid.playbackRate = 1;
        vid.muted = !!audioRef.current.abuf;
      }

      // Path C: Remaining frames / Demo card / Image sequence (full hardware speed!)
      for (; i < N && !xstopRef.current && !encErr; ) {
        const s = plan[i];
        if (modeRef.current === 'video') await seekVideoTo(vid, s);
        produce(s, evalForFrame(s), S, (i + 1) * 7919 + 7, i, true, null, forceLite);
        await emit();
        await maybeReport();
      }

      if (xstopRef.current) {
        venc.close();
        throw new Error('Stopped.');
      }
      await venc.flush();
      venc.close();
      if (encErr) throw encErr;

      if (encodeAudio) {
        setProgress(0.92);
        setStatusText('Rendering & encoding audio…');
        const directClean =
          !paramsRef.current.audioOn &&
          eventsRef.current.every((ev) => ev.type !== 'audio') &&
          !eqRef.current &&
          (paramsRef.current.rfOn || 0) < 0.5;
        const ab = await audioRef.current.renderOffline(
          plan,
          fps,
          (t) => {
            const A = evalForFrame(t);
            return computeAudioFx(
              t,
              A,
              eventsRef.current,
              evalParam,
              !!paramsRef.current.audioOn,
              bypassRef.current,
              eqRef.current
            );
          },
          directClean
        );
        const aenc = new AudioEncoder({
          output: (c, m) => {
            const d = new Uint8Array(c.byteLength);
            c.copyTo(d);
            ach.push({ ts: c.timestamp, dur: c.duration || 21333, key: true, data: d });
            if (!adesc && m?.decoderConfig?.description) adesc = copyBuf(m.decoderConfig.description);
          },
          error: (e) => {
            encErr = e;
          },
        });
        aenc.configure({ codec: cd.ac, sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
        const L = ab.getChannelData(0);
        const R = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L;
        const totalAudioSamples = Math.min(ab.length, Math.ceil((N / fps) * 48000));
        const aChunkSize = cd.ac === 'opus' ? 960 : 4096;
        for (let p = 0; p < totalAudioSamples; p += aChunkSize) {
          const nn = Math.min(aChunkSize, totalAudioSamples - p);
          const d = new Float32Array(nn * 2);
          d.set(L.subarray(p, p + nn), 0);
          d.set(R.subarray(p, p + nn), nn);
          const ad = new AudioData({
            format: 'f32-planar',
            sampleRate: 48000,
            numberOfFrames: nn,
            numberOfChannels: 2,
            timestamp: Math.round((p / 48000) * 1e6),
            data: d,
          });
          aenc.encode(ad);
          ad.close();
          while (aenc.encodeQueueSize > 20) await sleep(2);
        }
        await aenc.flush();
        aenc.close();
        if (encErr) throw encErr;
      }

      setProgress(0.98);
      setStatusText('Packaging & writing file…');
      await sleep(5);

      const bytes =
        cd.f === 'mp4'
          ? muxMP4({ w: W2, h: H2, vch, vdesc, ach, adesc, sr: 48000 })
          : muxWebM({ w: W2, h: H2, vc: cd.c, vch, ach, dur: N / fps });

      // Free encoded chunk arrays immediately to keep 2GB RAM systems comfortable
      vch.length = 0;
      ach.length = 0;

      const totalSec = ((performance.now() - t0) / 1000).toFixed(1);
      const mb = (bytes.byteLength / 1048576).toFixed(1);
      const audioNote =
        modeRef.current === 'video' && !encodeAudio && mayHaveA
          ? ' (video only — audio encoder unavailable)'
          : cd.fallbackFromMp4
          ? ' (WebM+Opus used for audio compatibility)'
          : '';

      if (saveDest.kind !== 'download') {
        const savedMsg = await saveToDestination(saveDest, bytes);
        setProgress(null);
        setStatusText(`${savedMsg} · ${mb} MB in ${totalSec}s${audioNote}`);
        const previewCap = p4ModeRef.current ? 16 * 1024 * 1024 : 64 * 1024 * 1024;
        if (bytes.byteLength < previewCap) {
          setExportResult({ blob: new Blob([bytes as unknown as BlobPart], { type: `video/${cd.f}` }), ext: cd.f });
        }
      } else {
        const blob = new Blob([bytes as unknown as BlobPart], { type: `video/${cd.f}` });
        setProgress(null);
        setStatusText(`Rendered ${mb} MB (.${cd.f}) in ${totalSec}s.${audioNote}`);
        setExportResult({ blob, ext: cd.f });
      }
    } catch (e) {
      vch.length = 0;
      ach.length = 0;
      setProgress(null);
      setStatusText(`Export problem: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      xbusyRef.current = false;
      setExporting(false);
      postImgRef.current = null;
      if (vid) vid.loop = tlRef.current.loop;
      glCrtRef.current?.resetPersistence();
      dirtyRef.current = 1;
    }
  };

  /* ---- Render slider / select row ---- */
  const renderControlRow = (it: ControlDef, keyframable: 0 | 1, pf: string) => {
    const k = pf + it[0];
    const label = it[1];
    if (Array.isArray(it[2])) {
      const options = it[2];
      const defVal = it[3] as number;
      const curVal = paramsRef.current[k] ?? defVal;
      return (
        <div className="c" key={k}>
          <span>{label}</span>
          <select
            ref={(el) => {
              inputRefs.current[k] = el;
            }}
            defaultValue={curVal}
            onChange={(e) => {
              paramsRef.current[k] = +e.target.value;
              dirtyRef.current = 1;
            }}
          >
            {options.map((opt, idx) => (
              <option key={opt} value={idx}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      );
    }

    const [, , min, max, step, defVal] = it as RangeControlDef;
    const curVal = paramsRef.current[k] ?? defVal;
    return (
      <div className="c" key={k}>
        <span>{label}</span>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          defaultValue={curVal}
          ref={(el) => {
            inputRefs.current[k] = el;
          }}
          onInput={(e) => {
            const v = +(e.target as HTMLInputElement).value;
            paramsRef.current[k] = v;
            const out = outputRefs.current[k];
            if (out) out.textContent = String(v);
            dirtyRef.current = 1;
            if (k === 'zoom') fitPreview();
            if (keysRef.current[k]) {
              setKey(k, tlRef.current.t, v);
              refreshKeys();
            }
          }}
          onDoubleClick={(e) => {
            const el = e.target as HTMLInputElement;
            el.value = String(defVal);
            paramsRef.current[k] = defVal;
            const out = outputRefs.current[k];
            if (out) out.textContent = String(defVal);
            dirtyRef.current = 1;
            if (k === 'zoom') fitPreview();
            if (keysRef.current[k]) {
              setKey(k, tlRef.current.t, defVal);
              refreshKeys();
            }
          }}
        />
        <output
          ref={(el) => {
            outputRefs.current[k] = el;
          }}
        >
          {curVal}
        </output>
        {keyframable ? (
          <button
            type="button"
            className="kb"
            title="Toggle keyframe"
            ref={(el) => {
              keyBtnRefs.current[k] = el;
            }}
            onClick={() => {
              const inp = inputRefs.current[k];
              const v = inp ? +inp.value : paramsRef.current[k];
              if (hasKey(k, tlRef.current.t)) delKey(k, tlRef.current.t);
              else setKey(k, tlRef.current.t, v);
              refreshKeys();
              dirtyRef.current = 1;
            }}
          >
            ◆
          </button>
        ) : (
          <i />
        )}
      </div>
    );
  };

  const keyTimestamps = (() => {
    void markersVersion;
    const set = new Set<number>();
    for (const k in keysRef.current) {
      for (const o of keysRef.current[k]) set.add(o.t);
    }
    return [...set];
  })();

  const tlDur = tlRef.current.dur || 10;

  return (
    <>
      <header className="studio-hdr">
        <div className="studio-brand">
          <h1>NTSCRT Studio</h1>
          <span>v0.3.1 · RF · VHS/S-VHS · CRT</span>
        </div>
        <div className="studio-hdr-actions">
          <label className="b">
            Open image / video
            <input
              id="f"
              type="file"
              accept="image/*,video/*"
              onChange={(e) => loadFile(e.target.files?.[0])}
            />
          </label>
          <button
            type="button"
            id="demo"
            onClick={() => {
              videoRef.current?.pause();
              audioRef.current.stop();
              audioRef.current.abuf = null;
              audioDecodePromiseRef.current = null;
              sourceFileRef.current = null;
              srcDimRef.current = { w: 640, h: 480 };
              setMode('demo', Math.max(1, lenInput || 10));
              tlRef.current.play = true;
            }}
          >
            Test card
          </button>
          <button
            type="button"
            id="anim"
            className={animOn ? 'on' : ''}
            onClick={() => {
              const next = !animOn;
              animRef.current = next;
              setAnimOn(next);
              dirtyRef.current = 1;
            }}
          >
            Live noise
          </button>
          <button
            type="button"
            id="bwb"
            className={bwOnUi ? 'on' : ''}
            title="Independent 1940s–1960s B&W Film & TV mode"
            onClick={() => {
              const next = !bwOnUi;
              paramsRef.current.bwOn = next ? 1 : 0;
              setBwOnUi(next);
              const cb = inputRefs.current.bwOn;
              if (cb instanceof HTMLInputElement) cb.checked = next;
              dirtyRef.current = 1;
            }}
          >
            B&amp;W 40s–60s
          </button>
          <button
            type="button"
            id="p4m"
            className={p4Mode ? 'on' : ''}
            title="Pentium 4 + 2GB RAM optimization: single-pass CRT, 30fps preview cap, 160p preview & lazy buffers"
            onClick={() => {
              const next = !p4Mode;
              p4ModeRef.current = next;
              setP4Mode(next);
              if (next) {
                setXq(0);
                setXqual(0);
                if (xfps > 24) setXfps(24);
                if ((paramsRef.current.bwOn || 0) <= 0.5) dspRef.current.releaseBwBuffers();
              }
              glCrtRef.current?.resetPersistence();
              dirtyRef.current = 1;
            }}
          >
            P4 · 2GB RAM
          </button>
          <button
            type="button"
            id="byp"
            className={bypassOn ? 'on' : ''}
            onClick={() => {
              const next = !bypassOn;
              bypassRef.current = next;
              setBypassOn(next);
              dirtyRef.current = 1;
            }}
          >
            Bypass
          </button>
          <button type="button" id="snap" onClick={handleSnapshot}>
            📷 PNG
          </button>
          <button
            type="button"
            id="thm"
            title="Toggle theme"
            onClick={() => {
              const r = document.documentElement;
              const cur =
                r.dataset.theme || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light');
              r.dataset.theme = cur === 'dark' ? 'light' : 'dark';
            }}
          >
            ◐
          </button>
        </div>
      </header>

      <div className="studio-shell">
        <section>
          <div className="top">
            <div
              className={`view${dragOver ? ' drag' : ''}`}
              id="vw"
              ref={viewRef}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
              }}
            >
              <canvas id="o" ref={canvasRef} />
            </div>
            <div className="tl">
              <button
                type="button"
                id="pl"
                ref={playBtnRef}
                onClick={() => {
                  const vid = videoRef.current;
                  if (vid) audioRef.current.ensure(vid);
                  if (modeRef.current === 'video' && vid) {
                    if (vid.paused) vid.play().catch(() => {});
                    else vid.pause();
                    tlRef.current.play = !vid.paused;
                  } else {
                    tlRef.current.play = !tlRef.current.play;
                  }
                  dirtyRef.current = 1;
                }}
              >
                ▶
              </button>
              <input
                type="range"
                id="sc"
                ref={scrubRef}
                min={0}
                max={10}
                step={0.01}
                defaultValue={0}
                onInput={(e) => seek(+(e.target as HTMLInputElement).value)}
              />
              <span id="tt" ref={timeTextRef} className="tl-time">
                0.00s
              </span>
              <div className="mk" id="mk">
                {eventsList.map((e) => {
                  const leftPct = (e.start / tlDur) * 100;
                  const widthPct = Math.max(
                    0.8,
                    ((e.len > 0 ? e.len : Math.max(0, tlDur - e.start)) / tlDur) * 100
                  );
                  return (
                    <b
                      key={`bar-${e.id}`}
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        background: EC[e.type],
                      }}
                    />
                  );
                })}
                {keyTimestamps.map((t) => (
                  <i
                    key={`kf-${t}`}
                    style={{ left: `${(t / tlDur) * 100}%` }}
                    onClick={() => seek(t)}
                  >
                    ◆
                  </i>
                ))}
              </div>
            </div>
          </div>

          <div className="deck-card">
            <div className="deck-label">Export Master &amp; Transport</div>
            <div className="bar">
              <button
                type="button"
                id="ex"
                className="on"
                disabled={exporting}
                onClick={handleExport}
              >
                ⬇ Export video
              </button>
              <select
                id="xfmt"
                aria-label="Export video format"
                value={xfmt}
                onChange={(e) => setXfmt(e.target.value as ExportFormatId)}
              >
                <option value="auto">Auto (MP4 / WebM)</option>
                <option value="mp4-h264">MP4 (H.264 Fast)</option>
                <option value="mp4-high">MP4 (H.264 High)</option>
                <option value="webm-vp9">WebM (VP9)</option>
                <option value="webm-vp8">WebM (VP8 Fast)</option>
              </select>
              <select id="xq" value={xq} onChange={(e) => setXq(+e.target.value)}>
                <option value={0}>480 wide (P4 · 2GB)</option>
                <option value={1}>640 wide</option>
                <option value={2}>960 wide</option>
                <option value={3}>1280 wide</option>
              </select>
              <select id="xfps" value={xfps} onChange={(e) => setXfps(+e.target.value)}>
                <option value={24}>24 fps</option>
                <option value={30}>30 fps</option>
                <option value={60}>60 fps</option>
              </select>
              <select
                id="xqual"
                aria-label="Export quality"
                value={xqual}
                onChange={(e) => setXqual(+e.target.value)}
              >
                <option value={0}>Ultra-Lite · 2GB RAM</option>
                <option value={1}>Fast · 4GB RAM</option>
                <option value={2}>Balanced HD</option>
                <option value={3}>Max Bitrate</option>
              </select>
              {exporting && (
                <button
                  type="button"
                  id="xs"
                  onClick={() => {
                    xstopRef.current = true;
                  }}
                >
                  Stop
                </button>
              )}
            </div>

            {progress !== null && <progress id="pg" value={progress} max={1} />}
            <div id="st">
              {exportResult ? (
                <div className="bar" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="on"
                    onClick={async () => {
                      const fname = `ntscrt-${Date.now()}.${exportResult.ext}`;
                      const dest = await pickSaveDestination(fname, exportResult.ext);
                      if (!dest) return;
                      const msg = await saveToDestination(dest, exportResult.blob);
                      setStatusText(msg);
                      setExportResult(null);
                    }}
                  >
                    Save video (.{exportResult.ext}, {(exportResult.blob.size / 1048576).toFixed(1)} MB)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setModalContent({ type: 'video', url: URL.createObjectURL(exportResult.blob) })
                    }
                  >
                    Preview
                  </button>
                </div>
              ) : (
                statusText
              )}
            </div>

            <div className="bar" style={{ marginTop: 10 }}>
              <button
                type="button"
                id="step"
                className={stepOn ? 'on' : ''}
                onClick={() => {
                  const next = !stepOn;
                  tlRef.current.step = next;
                  setStepOn(next);
                  dirtyRef.current = 1;
                }}
              >
                Step keys
              </button>
              <button
                type="button"
                id="lp"
                className={loopOn ? 'on' : ''}
                onClick={() => {
                  const next = !loopOn;
                  tlRef.current.loop = next;
                  setLoopOn(next);
                  if (videoRef.current) videoRef.current.loop = next;
                }}
              >
                Loop
              </button>
              <button
                type="button"
                id="kc"
                onClick={() => {
                  keysRef.current = {};
                  refreshKeys();
                }}
              >
                Clear keys
              </button>
              <span className="len-wrap">
                Length s
                <input
                  type="number"
                  id="len"
                  value={lenInput}
                  min={1}
                  max={600}
                  onChange={(e) => {
                    const v = Math.max(1, +e.target.value || 10);
                    setLenInput(v);
                    if (modeRef.current !== 'video') {
                      tlRef.current.dur = v;
                      if (scrubRef.current) scrubRef.current.max = String(v);
                      refreshKeys();
                    }
                  }}
                />
              </span>
              <button
                type="button"
                id="eq"
                className={eqOn ? 'on' : ''}
                onClick={() => {
                  if (videoRef.current) audioRef.current.ensure(videoRef.current);
                  const next = !eqOn;
                  eqRef.current = next;
                  setEqOn(next);
                }}
              >
                Extra muffle
              </button>
              <button
                type="button"
                id="mu"
                className={muteOn ? 'on' : ''}
                onClick={() => {
                  if (videoRef.current) audioRef.current.ensure(videoRef.current);
                  const next = !muteOn;
                  audioRef.current.setMuted(next);
                  setMuteOn(next);
                }}
              >
                Mute
              </button>
            </div>
          </div>
        </section>

        <main>
          <div className="deck-card" style={{ marginTop: 0 }}>
            <div className="deck-label">Presets &amp; Timeline Triggers</div>
            <div className="bar">
              <select
                id="pre"
                value={preVal}
                onChange={(e) => {
                  const name = e.target.value;
                  setPreVal(name);
                  if (!name) return;
                  applyParamValues({ ...BASE_PARAMS, ...LOOKS[name] });
                }}
              >
                <option value="">Look preset…</option>
                {Object.keys(LOOKS).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <select
                id="crtp"
                value={crtVal}
                onChange={(e) => {
                  const name = e.target.value;
                  setCrtVal(name);
                  if (!name) return;
                  applyParamValues(CRTS[name]);
                }}
              >
                <option value="">CRT shader…</option>
                {Object.keys(CRTS).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <button
                type="button"
                id="look"
                onClick={() =>
                  setModalContent({
                    type: 'json',
                    text: JSON.stringify({
                      P: paramsRef.current,
                      K: keysRef.current,
                      EVS: eventsRef.current,
                      nid: nextIdRef.current,
                      CT: customTextRef.current,
                    }),
                  })
                }
              >
                Look JSON
              </button>
              <button
                type="button"
                id="rst"
                onClick={() => {
                  clearEvents();
                  keysRef.current = {};
                  applyParamValues({ ...BASE_PARAMS });
                  customTextRef.current = 'REC // CH-03';
                  setCustomText('REC // CH-03');
                  setPreVal('');
                  setCrtVal('');
                  refreshKeys();
                }}
              >
                Reset
              </button>
            </div>

            <div className="bar" id="evb">
              {(['track', 'scan', 'vhold', 'hhold', 'audio'] as EventType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => addEvent(t, +tlRef.current.t.toFixed(2), DLEN[t])}
                >
                  {t === 'track'
                    ? '＋ Tracking line'
                    : t === 'scan'
                    ? '＋ Scan line'
                    : t === 'vhold'
                    ? '＋ V-hold roll'
                    : t === 'hhold'
                    ? '＋ H-hold'
                    : '＋ Audio glitch'}
                </button>
              ))}
              <button type="button" id="pack" onClick={loadReferencePack}>
                Reference pack
              </button>
            </div>
          </div>

          <div id="evs">
            {eventsList.map((ev) => (
              <details open key={ev.id} id={`ev${ev.id}`}>
                <summary>
                  <span style={{ color: EC[ev.type] }}>●</span> {EV[ev.type][0]} {ev.n}
                  <button
                    type="button"
                    className="x"
                    style={{ marginLeft: 'auto' }}
                    onClick={(x) => {
                      x.preventDefault();
                      delEvent(ev.id);
                    }}
                  >
                    ✕
                  </button>
                </summary>
                <div className="bar">
                  <small>Start s</small>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={ev.start}
                    onChange={(e) => {
                      ev.start = +e.target.value || 0;
                      setEventsList([...eventsRef.current]);
                      refreshKeys();
                      dirtyRef.current = 1;
                    }}
                  />
                  <small>Length s (0 = to end)</small>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={ev.len}
                    onChange={(e) => {
                      ev.len = +e.target.value || 0;
                      setEventsList([...eventsRef.current]);
                      refreshKeys();
                      dirtyRef.current = 1;
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      ev.start = +tlRef.current.t.toFixed(2);
                      setEventsList([...eventsRef.current]);
                      refreshKeys();
                      dirtyRef.current = 1;
                    }}
                  >
                    @ playhead
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      EV[ev.type][1].forEach((it) => {
                        const k = `e${ev.id}.${it[0]}`;
                        if (!Array.isArray(it[2])) {
                          const inp = inputRefs.current[k];
                          setKey(k, tlRef.current.t, inp ? +inp.value : paramsRef.current[k]);
                        }
                      });
                      refreshKeys();
                    }}
                  >
                    ◆ key all
                  </button>
                </div>
                {EV[ev.type][1].map((it) => renderControlRow(it, 1, `e${ev.id}.`))}
              </details>
            ))}
          </div>

          <div id="side">
            {SEC.map(([title, kz, fl, items], si) => (
              <details key={title} open={si === 1 || si === 2 || si === 5}>
                <summary>
                  {title}
                  {fl && (
                    <input
                      type="checkbox"
                      defaultChecked={!!BASE_PARAMS[fl]}
                      ref={(el) => {
                        inputRefs.current[fl] = el;
                      }}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        paramsRef.current[fl] = e.target.checked ? 1 : 0;
                        if (fl === 'bwOn') setBwOnUi(e.target.checked);
                        dirtyRef.current = 1;
                      }}
                    />
                  )}
                </summary>
                {fl === 'txtOn' && (
                  <div className="txt-input-row">
                    <span>Overlay text</span>
                    <input
                      id="txtVal"
                      type="text"
                      maxLength={80}
                      placeholder="Type custom text (or toggle checkbox above)…"
                      value={customText}
                      onChange={(e) => {
                        const val = e.target.value;
                        customTextRef.current = val;
                        setCustomText(val);
                        if (val.trim() && !paramsRef.current.txtOn) {
                          paramsRef.current.txtOn = 1;
                          const cb = inputRefs.current.txtOn;
                          if (cb instanceof HTMLInputElement) cb.checked = true;
                        }
                        dirtyRef.current = 1;
                      }}
                    />
                  </div>
                )}
                {items.map((it) => renderControlRow(it, kz, ''))}
              </details>
            ))}
          </div>

          <small style={{ display: 'block', marginTop: 10 }}>
            Pipeline: crop → downscale → RF (VSB/multipath/AWGN/AM impulse) → NTSC/VHS (CVBS vs Y/C, FM f²/sparklies, 4:1:1 chroma, 1H DOC) → glitch events → custom text → CRT (mask + HV sag + persistence + halation + glass). Tap ◆ beside any slider to key it at the playhead.
          </small>
        </main>
      </div>

      <div
        className={`m${modalContent ? ' open' : ''}`}
        id="m"
        ref={modalRef}
        onClick={(e) => {
          if (e.target === modalRef.current) setModalContent(null);
        }}
      >
        <div id="mb">
          {modalContent?.type === 'video' && <video controls playsInline src={modalContent.url} />}
          {modalContent?.type === 'json' && (
            <>
              <b>Look JSON</b> <small>(settings, events, custom text, and keys)</small>
              <textarea
                id="t"
                value={modalContent.text}
                onChange={(e) => setModalContent({ type: 'json', text: e.target.value })}
              />
              <p className="bar">
                <button
                  type="button"
                  id="ap"
                  onClick={() => {
                    try {
                      const j = JSON.parse(modalContent.text) as {
                        P?: ParamMap;
                        K?: KeyframeMap;
                        EVS?: TimelineEvent[];
                        nid?: number;
                        CT?: string;
                      };
                      clearEvents();
                      const importedEvs = j.EVS || [];
                      eventsRef.current = importedEvs;
                      nextIdRef.current = Math.max(
                        nextIdRef.current,
                        ...importedEvs.map((e) => e.id + 1),
                        j.nid || 1
                      );
                      setEventsList([...importedEvs]);
                      if (typeof j.CT === 'string') {
                        customTextRef.current = j.CT;
                        setCustomText(j.CT);
                      }
                      applyParamValues({ ...BASE_PARAMS, ...(j.P || {}) });
                      keysRef.current = j.K || {};
                      refreshKeys();
                      setModalContent(null);
                    } catch {
                      setModalContent({ type: 'json', text: 'Invalid JSON' });
                    }
                  }}
                >
                  Apply
                </button>
                <button
                  type="button"
                  id="cp"
                  onClick={() => {
                    try {
                      navigator.clipboard.writeText(modalContent.text);
                    } catch {
                      // ignore
                    }
                  }}
                >
                  Copy
                </button>
              </p>
            </>
          )}
          {modalContent && (
            <p style={{ marginTop: 10, marginBottom: 0 }}>
              <button type="button" id="x" onClick={() => setModalContent(null)}>
                Close
              </button>
            </p>
          )}
        </div>
      </div>

      <video id="v" ref={videoRef} playsInline loop className="hidden-video" />
    </>
  );
}
