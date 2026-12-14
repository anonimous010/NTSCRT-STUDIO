import type { ParamMap, TimelineEvent } from './presets';

const EMPTY_U8 = new Uint8ClampedArray(0);
const EMPTY_F32 = new Float32Array(0);

// 4 KB L1-cache-resident sine lookup table for Pentium 4 / legacy FPU speedup
const SIN_BITS = 10;
const SIN_MASK = (1 << SIN_BITS) - 1;
const RAD_TO_LUT = (1 << SIN_BITS) / (Math.PI * 2);
const SIN_LUT = new Float32Array(1 << SIN_BITS);
for (let i = 0; i < SIN_LUT.length; i++) {
  SIN_LUT[i] = Math.sin((i * Math.PI * 2) / SIN_LUT.length);
}

const ss = (x: number): number => {
  const c = x < 0 ? 0 : x > 1 ? 1 : x;
  return c * c * (3 - 2 * c);
};

interface TrackLine {
  cy: number;
  th: number;
  sh: number;
  B: number;
  tn: number;
  bl: number;
  col: number;
  bw: number;
  str: number;
  soft: number;
  bend: number;
  bendD: number;
  wave: number;
  jump: number;
}

interface VHoldEvent {
  off: number;
  str: number;
  wrap: boolean;
  top: number;
  bot: number;
  tear: number;
  wob: number;
}

interface HHoldEvent {
  off: number;
  str: number;
  seam: number;
  tint: number;
  liq: number;
  sw: number;
}

interface ScanBand {
  cy: number;
  th: number;
  bw: number;
  br: number;
  soft: number;
  warp: number;
  amp: number;
  wave: number;
  len: number;
  dv: number;
  lx: Float32Array;
}

interface TearBand {
  y0: number;
  h: number;
  s: number;
}

export class SignalDsp {
  public dw = 0;
  public dh = 0;
  public buf = new Uint8ClampedArray(0);
  public prevSd = new Uint8ClampedArray(0);
  public hasPrevSd = false;
  private lastGE = 0;
  private agcState = 128;
  private seed = 1;

  // Pre-allocated scanline buffers (resized only when dw/dh change)
  private Y = new Float32Array(0);
  private I = new Float32Array(0);
  private Q = new Float32Array(0);
  private T = new Float32Array(0);
  private gY = new Float32Array(0);
  private gI = new Float32Array(0);
  private gQ = new Float32Array(0);
  private vY = new Float32Array(0);
  private vI = new Float32Array(0);
  private vQ = new Float32Array(0);
  private pI = new Float32Array(0);
  private pQ = new Float32Array(0);
  private N1 = new Float32Array(0);
  private N2 = new Float32Array(0);
  private cSig = new Float32Array(0);
  private pComp = new Float32Array(0);
  private mI = new Float32Array(0);
  private mQ = new Float32Array(0);
  private tI = new Float32Array(0);
  private tQ = new Float32Array(0);

  private liqBuf = new Float32Array(0);
  private sbLxPool: Float32Array[] = [];
  private bwLuma = new Float32Array(0);
  private bwHi = new Float32Array(0);
  private bwLagBuf = new Float32Array(0);
  private bwChroma = new Float32Array(0);
  private bwBloom = new Float32Array(0);
  private bwRowTmp = new Float32Array(0);
  private bwGrainRow = new Float32Array(0);
  private bwCoarse = new Float32Array(0);
  private bwCoarseW = 0;
  private bwCoarseH = 0;
  private hasBwLag = false;
  public bwHvSagVal = 0;
  private hvSagState = 0;
  public colorHvSagVal = 0;
  private colorHvSagState = 0;
  private readonly scratches = Array.from({ length: 10 }, () => ({
    active: false,
    x: 0.5,
    vx: 0,
    life: 0,
    dark: true,
    alpha: 0.3,
    w: 1,
    phase: 0,
    chatter: false,
  }));

  private readonly RKN = 8;
  private readonly RK = new Float32Array(9);
  private rkP = 0;
  private cosSc = new Float32Array(0);
  private sinSc = new Float32Array(0);

  // Reusable event lists (cleared via length = 0)
  private readonly lnList: TrackLine[] = [];
  private readonly vhList: VHoldEvent[] = [];
  private readonly hhList: HHoldEvent[] = [];
  private readonly sbList: ScanBand[] = [];
  private readonly tbList: TearBand[] = [];

  public resize(w: number, h: number) {
    if (w === this.dw && h === this.dh && this.buf.length === w * h * 4) return;
    this.dw = w;
    this.dh = h;
    this.buf = new Uint8ClampedArray(w * h * 4);
    // Lazy allocations: prevSd and B&W buffers are only allocated when actually enabled
    this.prevSd = EMPTY_U8;
    this.hasPrevSd = false;

    const len = w + 4;
    this.Y = new Float32Array(len);
    this.I = new Float32Array(len);
    this.Q = new Float32Array(len);
    this.T = new Float32Array(len);
    this.gY = new Float32Array(len);
    this.gI = new Float32Array(len);
    this.gQ = new Float32Array(len);
    this.vY = new Float32Array(len);
    this.vI = new Float32Array(len);
    this.vQ = new Float32Array(len);
    this.pI = new Float32Array(len);
    this.pQ = new Float32Array(len);
    this.N1 = new Float32Array(len);
    this.N2 = new Float32Array(len);
    this.cSig = new Float32Array(len);
    this.pComp = new Float32Array(len);
    this.mI = new Float32Array(len);
    this.mQ = new Float32Array(len);
    this.tI = new Float32Array(len);
    this.tQ = new Float32Array(len);

    // NTSC-M 3.579545 MHz subcarrier oscillator across 52.6us active line (188.28 cycles/line),
    // clamped below pixel Nyquist limit (2*PI/3 rad/px) at low preview widths to prevent aliasing
    this.cosSc = new Float32Array(w);
    this.sinSc = new Float32Array(w);
    const omegaSc = w > 564 ? (6.28318530718 * 188.28) / w : 2.09439510239;
    for (let x = 0; x < w; x++) {
      const th = omegaSc * x;
      this.cosSc[x] = Math.cos(th);
      this.sinSc[x] = Math.sin(th);
    }

    this.liqBuf = EMPTY_F32;
    this.sbLxPool = [];
    this.releaseBwBuffers();
    this.bwHvSagVal = 0;
    this.hvSagState = 0;
    this.colorHvSagVal = 0;
    this.colorHvSagState = 0;
  }

  public releaseBwBuffers() {
    this.bwLuma = EMPTY_F32;
    this.bwHi = EMPTY_F32;
    this.bwLagBuf = EMPTY_F32;
    this.bwChroma = EMPTY_F32;
    this.bwBloom = EMPTY_F32;
    this.bwRowTmp = EMPTY_F32;
    this.bwGrainRow = EMPTY_F32;
    this.bwCoarse = EMPTY_F32;
    this.bwCoarseW = 0;
    this.bwCoarseH = 0;
    this.hasBwLag = false;
  }

  private ensureBwBuffers(needLag: boolean, needHi: boolean, needCrawl: boolean, needCoarse: boolean) {
    const w = this.dw;
    const h = this.dh;
    const total = w * h;
    if (this.bwLuma.length !== total) this.bwLuma = new Float32Array(total);
    if (needHi) {
      if (this.bwHi.length !== total) this.bwHi = new Float32Array(total);
    } else if (this.bwHi.length > 0) {
      this.bwHi = EMPTY_F32;
    }
    if (needLag) {
      if (this.bwLagBuf.length !== total) {
        this.bwLagBuf = new Float32Array(total);
        this.hasBwLag = false;
      }
    } else if (this.bwLagBuf.length > 0) {
      this.bwLagBuf = EMPTY_F32;
      this.hasBwLag = false;
    }
    if (needCrawl) {
      if (this.bwChroma.length !== total) this.bwChroma = new Float32Array(total);
    } else if (this.bwChroma.length > 0) {
      this.bwChroma = EMPTY_F32;
    }
    const maxWH = Math.max(w, h);
    if (this.bwBloom.length !== maxWH) this.bwBloom = new Float32Array(maxWH);
    if (this.bwRowTmp.length !== w) this.bwRowTmp = new Float32Array(w);
    if (this.bwGrainRow.length !== w) this.bwGrainRow = new Float32Array(w);
    if (needCoarse) {
      const cw = Math.max(8, (w >> 1) + 2);
      const ch = Math.max(8, (h >> 1) + 2);
      if (this.bwCoarseW !== cw || this.bwCoarseH !== ch || this.bwCoarse.length !== cw * ch) {
        this.bwCoarseW = cw;
        this.bwCoarseH = ch;
        this.bwCoarse = new Float32Array(cw * ch);
      }
    } else if (this.bwCoarse.length > 0) {
      this.bwCoarse = EMPTY_F32;
      this.bwCoarseW = 0;
      this.bwCoarseH = 0;
    }
  }

  public setSeed(sd0: number) {
    this.seed = sd0 | 0;
  }

  public rnd(): number {
    let s = (this.seed + 0x6d2b79f5) | 0;
    this.seed = s;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private ringF(a: Float32Array, o: Float32Array, W: number, amt: number, per: number) {
    const RK = this.RK;
    const RKN = this.RKN;
    if (this.rkP !== per) {
      this.rkP = per;
      for (let k = 1; k <= RKN; k++) {
        RK[k] = Math.exp(-k / 3) * Math.cos((6.2832 * k) / per);
      }
    }
    if (amt === 0) {
      o.set(a.subarray(0, W));
      return;
    }
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let k = 1; k <= RKN; k++) {
        const i = x - k;
        if (i < 1) break;
        s += RK[k] * (a[i] - a[i - 1]);
      }
      o[x] = a[x] + amt * s;
    }
  }

  private mkNoise(W: number, per: number, ani: number, snow: number) {
    const N1 = this.N1;
    let run = 0;
    let val = 0;
    for (let x = 0; x < W; x++) {
      if (run <= 0) {
        run = 1 + ((this.rnd() * ani) | 0);
        val = (this.rnd() - 0.5) * 2;
      }
      N1[x] = val * 0.8 + (this.rnd() - 0.5) * 0.5;
      run--;
      if (snow > 0 && this.rnd() < snow) {
        N1[x] = (this.rnd() < 0.5 ? -1 : 1) * 1.6;
      }
    }
    for (let x = 1; x < W; x++) {
      N1[x] = N1[x - 1] + (N1[x] - N1[x - 1]) * 0.6;
    }
    this.ringF(N1, this.N2, W, 1.3, per);
  }

  private getSbLx(idx: number, W: number): Float32Array {
    let arr = this.sbLxPool[idx];
    if (!arr || arr.length < W) {
      arr = new Float32Array(W);
      this.sbLxPool[idx] = arr;
    }
    return arr;
  }

  public process(
    sd: Uint8ClampedArray,
    t: number,
    A: ParamMap,
    frameIdx: number,
    evs: TimelineEvent[],
    ntscOn: boolean,
    glitchOn: boolean
  ): Uint8ClampedArray {
    const W = this.dw;
    const H = this.dh;
    const ilace = Math.round(A.interlace) || 0;
    if ((A.bwOn || 0) > 0.5 && !ntscOn && !glitchOn && ilace !== 2 && !eventsRefHasActive(evs, t)) {
      this.applyVintageBw(sd, false, t, frameIdx, A);
      this.colorHvSagVal = 0;
      return this.buf;
    }
    const sx = W / 320;
    const tp = ntscOn ? Math.min(4, Math.max(0, Math.round(A.tape) || 0)) : 0;
    const per = Math.max(3, 6 * sx);
    const gen = ntscOn ? A.gen : 0;
    const gMul = 1 + gen * 0.45;
    const tpSm = [0, 0.12, 0.24, 0.42, 0.04][tp];
    const sm = Math.min(0.95, (ntscOn ? A.lsmear * gMul : 0) * 0.7 + tpSm);
    const tpClp = [0, 1, 2, 4, 1][tp];
    const tpSnr = [1, 1, 1.35, 1.65, 0.72][tp];
    const tpEdge = [0, 0.08, 0.14, 0.22, 0.05][tp];
    const R = ntscOn ? Math.round((A.clp * gMul + tpClp) * sx) : 0;
    const ycClean = (A.ycSep || 0) >= 0.5;
    const rfActive = ntscOn && (A.rfOn || 0) >= 0.5;
    const sig = glitchOn ? A.sig : 1;
    const snowP = (ntscOn ? A.snow * (1 + gen * 0.6) * tpSnr : 0) + (1 - sig) * 0.3;
    const kill = sig < 0.4 ? Math.min(1, (0.4 - sig) / 0.2) : 0;
    const hsR = ntscOn ? Math.round((A.hs * H) / 240) : 0;
    const whR = ntscOn ? Math.round(A.hswh * H) : 0;
    const trR = ntscOn ? Math.round((A.tnh * H) / 240) : 0;
    const yb1 = H - hsR;
    const yb0 = yb1 - trR;
    const brw = Math.max(0.001, A.tnsm * trR * 0.6);
    const hd = (this.rnd() - 0.5) * 360;
    const fOdd = frameIdx & 1;
    let colorYSum = 0;

    // Vertical mechanical transport micro-jitter (capstan / pinch-roller instability)
    let vJitOff = 0;
    if (glitchOn && (A.jitV || 0) > 0) {
      const jv = A.jitV;
      if (this.rnd() < 0.45 + jv * 0.45) {
        vJitOff = Math.round((this.rnd() - 0.5) * jv * Math.max(2, H * 0.04));
      }
    }

    // VHS AGC exposure pumping + RF airplane flutter
    const agcAmt = ntscOn ? (A.agcPump || 0) : 0;
    const agcFlutter = rfActive && agcAmt > 0 ? 1 + Math.sin(t * 21.5) * 0.045 * agcAmt : 1;
    const agcGain =
      agcAmt > 0
        ? Math.max(0.74, Math.min(1.38, (1 + ((118 - this.agcState) / 145) * agcAmt) * agcFlutter))
        : 1;
    let frameYAccum = 0;

    let ovY0 = 0;
    let ovH = 0;
    let ovGn = 0;
    let hasOv = false;
    if (glitchOn && A.over > 0 && this.rnd() < A.over * 0.6) {
      hasOv = true;
      ovY0 = this.rnd() * H;
      ovH = H * A.over * (0.3 + 0.7 * this.rnd());
      ovGn = 2 + this.rnd() * 4;
    }

    const tb = this.tbList;
    tb.length = 0;
    if (glitchOn && A.tear > 0 && this.rnd() < A.tear * 0.7) {
      const c = 1 + ((this.rnd() * 3) | 0);
      for (let i = 0; i < c; i++) {
        tb.push({
          y0: this.rnd() * H,
          h: H * (0.02 + 0.1 * this.rnd()),
          s: (this.rnd() - 0.5) * W * 0.5 * A.tear,
        });
      }
    }

    const LN = this.lnList;
    const VH = this.vhList;
    const HH = this.hhList;
    const SB = this.sbList;
    LN.length = 0;
    VH.length = 0;
    HH.length = 0;
    SB.length = 0;

    let sbCount = 0;
    for (let ei = 0; ei < evs.length; ei++) {
      const e = evs[ei];
      if (!(t >= e.start && (e.len <= 0 || t < e.start + e.len))) continue;
      const pf = `e${e.id}.`;
      const u = t - e.start;
      if (e.type === 'track') {
        const sh = A[pf + 'sh'];
        const sg = (e.id % 2 ? 1 : -1) * (this.rnd() < 0.15 ? -1 : 1);
        LN.push({
          cy: ((((A[pf + 'pos'] + A[pf + 'auto'] * u) % 1) + 1) % 1) * H,
          th: Math.max(2, A[pf + 'th'] * H),
          sh,
          B: sg * sh * W * 0.12 * (0.8 + 0.4 * this.rnd()),
          tn: A[pf + 'tn'],
          bl: A[pf + 'bl'],
          col: A[pf + 'col'],
          bw: A[pf + 'bw'],
          str: A[pf + 'stretch'],
          soft: A[pf + 'soft'],
          bend: A[pf + 'bend'],
          bendD: A[pf + 'bendD'],
          wave: A[pf + 'wave'],
          jump: A[pf + 'jump'],
        });
      } else if (e.type === 'vhold') {
        VH.push({
          off: A[pf + 'off'] + A[pf + 'auto'] * u,
          str: A[pf + 'str'],
          wrap: A[pf + 'wrap'] > 0.5,
          top: A[pf + 'top'],
          bot: A[pf + 'bot'],
          tear: A[pf + 'tear'],
          wob: A[pf + 'wob'],
        });
      } else if (e.type === 'hhold') {
        HH.push({
          off: A[pf + 'off'],
          str: A[pf + 'str'],
          seam: A[pf + 'seam'],
          tint: A[pf + 'tint'],
          liq: A[pf + 'liq'],
          sw: A[pf + 'sw'],
        });
      } else if (e.type === 'scan') {
        const ln = A[pf + 'len'] * H;
        const vr = A[pf + 'var'];
        const lx = this.getSbLx(sbCount++, W);
        let run = 0;
        let val = 1;
        for (let x = 0; x < W; x++) {
          if (run <= 0) {
            run = 1 + ((this.rnd() * 12) | 0);
            val = 1 - vr * this.rnd();
          }
          lx[x] = ln * val;
          run--;
        }
        SB.push({
          cy: (A[pf + 'pos'] + A[pf + 'auto'] * u) * H,
          th: Math.max(2, A[pf + 'th'] * H),
          bw: A[pf + 'bw'],
          br: A[pf + 'bright'],
          soft: A[pf + 'soft'],
          warp: A[pf + 'warp'],
          amp: A[pf + 'amp'],
          wave: A[pf + 'wave'],
          len: ln,
          dv: A[pf + 'dir'] >= 0 ? 1 : -1,
          lx,
        });
      }
    }

    let voff = 0, vst = 0, vtop = 0, vbot = 0, vtear = 0, vwob = 0, vwrap = false;
    for (let i = 0; i < VH.length; i++) {
      const v = VH[i];
      voff += v.off;
      vst += v.str;
      if (v.top > vtop) vtop = v.top;
      if (v.bot > vbot) vbot = v.bot;
      if (v.tear > vtear) vtear = v.tear;
      if (v.wob > vwob) vwob = v.wob;
      vwrap = vwrap || v.wrap;
    }
    const vs = Math.max(0.2, 1 + vst);
    const z = HH.length > 0 ? HH[0] : null;
    let liqA = 0;
    for (let i = 0; i < HH.length; i++) {
      if (HH[i].liq > liqA) liqA = HH[i].liq;
    }
    const zs2 = z ? Math.max(0.2, 1 + z.str) : 1;
    const whole = z ? z.seam < 0.001 : false;

    const hasLiq = liqA > 0;
    if (hasLiq) {
      if (this.liqBuf.length !== H) this.liqBuf = new Float32Array(H);
      const liq = this.liqBuf;
      let v = 0;
      for (let y = 0; y < H; y++) {
        v = (v + (this.rnd() - 0.5) * 0.9) * 0.93;
        liq[y] = v;
      }
    }
    const liq = this.liqBuf;

    let zc = 1;
    let zsn = 0;
    if (z) {
      const a = (z.tint * Math.PI) / 180;
      zc = Math.cos(a);
      zsn = Math.sin(a);
    }

    let ge = 0;
    const Y = this.Y, I = this.I, Q = this.Q, T = this.T;
    const gY = this.gY, gI = this.gI, gQ = this.gQ, vY = this.vY, vI = this.vI, vQ = this.vQ;
    const pI = this.pI, pQ = this.pQ, N2 = this.N2;
    const cSig = this.cSig, pComp = this.pComp, mI = this.mI, mQ = this.mQ;
    const tI = this.tI, tQ = this.tQ;
    const cosSc = this.cosSc, sinSc = this.sinSc;
    const beatOmega = Math.min(2.35, (6.28318530718 * 48.43) / Math.max(1, W));
    const buf = this.buf;
    if (ilace === 2) {
      if (this.prevSd.length !== W * H * 4) {
        this.prevSd = new Uint8ClampedArray(W * H * 4);
        this.hasPrevSd = false;
      }
    } else if (this.prevSd.length > 0) {
      this.prevSd = EMPTY_U8;
      this.hasPrevSd = false;
    }
    const prevSd = this.prevSd;
    const needPrevLine = A.vblend > 0 || (glitchOn && A.dcomp > 0);
    const hasVH = VH.length > 0;
    const hasLN = LN.length > 0;
    const hasSB = SB.length > 0;
    const hasTB = tb.length > 0;

    for (let y = 0; y < H; y++) {
      let sy = y + vJitOff;
      if (sy < 0) sy = 0;
      else if (sy >= H) sy = H - 1;
      let bar = false;
      let vedge = false;
      let rowBlack = false;
      let xo = 0;
      let ng = 1;
      let clog = false;
      let L: TrackLine | null = null;
      let Lw = 0;
      let act = 0;
      let bandW = 0;
      let pauseBand = 0;

      if (hasVH) {
        const yy = Math.floor((((y + 0.5) / H - 0.5) / vs + 0.5 - voff) * H);
        if (vwrap) {
          sy = ((yy % H) + H) % H;
          const e1 = H * vtop;
          const e2 = H * (1 - vbot);
          bar = sy < e1 || sy >= e2;
          vedge = bar && (Math.abs(sy - e1) < 2 || Math.abs(sy - e2) < 2 || sy < 1.5 || sy > H - 2);
          const dd = Math.min(sy, H - 1 - sy) / H;
          if (vtear > 0 && dd < 0.14) {
            const f = 1 - dd / 0.14;
            xo += (this.rnd() - 0.5) * vtear * 40 * f + Math.sin(y * 0.5) * vtear * 6 * f;
          }
        } else if (yy < 0 || yy >= H) {
          rowBlack = true;
          sy = 0;
        } else {
          sy = yy;
        }
        xo += Math.sin(y * 0.3 + t * 20) * vwob * 3;
        act = 0.3;
      }

      if (ntscOn) {
        const edgeEff = A.edge * (1 + gen * 0.5) + tpEdge * (1 + gen * 0.35);
        xo += Math.sin(y * 0.09 + t * 3) * edgeEff * sx * 0.4;
        if (tp > 0 && (gen > 0.3 || A.edge > 0.2)) {
          const topLim = Math.max(4, H * 0.11);
          if (y < topLim) {
            const ff = 1 - y / topLim;
            xo += ff * ff * (A.edge * 0.65 + gen * 0.55) * sx * (Math.sin(t * 6.5) * 2.1 + (this.rnd() - 0.5) * 1.3);
          }
        }
        if (hsR && y >= yb1) ng += 1.5;
        if (whR > 0 && y >= H - whR) {
          const d = (y - (H - whR) + 1) / whR;
          xo +=
            A.hsw * (d * d * W * 0.12 + (this.rnd() - 0.5) * 8 + Math.sin(d * 9.42 + A.hsx * 6.2832) * W * 0.012 * d) +
            A.hsx * W * 0.15 * d;
        }
        if (!(hsR && y >= yb1) && trR > 0 && y >= yb0 - brw) {
          bandW = y >= yb0 ? 1 : ss((y - (yb0 - brw)) / brw);
          ng += bandW * 2;
          xo += bandW * A.tnw * sx * (Math.sin(y * 0.55 + t * 9) * 0.5 + (this.rnd() - 0.5) * 0.9);
        }
        if (rfActive && (A.rfImp || 0) > 0.005 && this.rnd() < A.rfImp * 0.14) {
          xo += (this.rnd() - 0.5) * A.rfImp * 14 * sx;
        }
      }

      if (glitchOn) {
        if (A.jit > 0) xo += (this.rnd() - 0.5) * A.jit * 8;
        if (A.pause > 0) {
          const p1 = Math.abs(y - H * (0.22 + Math.sin(t * 19) * 0.015)) / (H * 0.08);
          const p2 = Math.abs(y - H * (0.76 + Math.cos(t * 17) * 0.015)) / (H * 0.09);
          pauseBand = Math.max(p1 < 1 ? 1 - p1 : 0, p2 < 1 ? 1 - p2 : 0) * A.pause;
          if (pauseBand > 0) {
            ng += pauseBand * 3;
            xo += (this.rnd() - 0.5) * pauseBand * 12 * sx;
            act = Math.max(act, pauseBand * 0.6);
          }
          if (fOdd) sy = Math.min(H - 1, sy + 1);
        }
        if (A.crk > 0 && this.rnd() < A.crk * 0.08) xo += (this.rnd() - 0.5) * A.crk * 40;
        if (A.clog > 0) {
          const hc = ((t * 0.13 + 0.4) % 1) * H;
          if (y > hc && y < hc + A.clog * H * 0.1) clog = true;
        }
        if (hasTB) {
          for (let i = 0; i < tb.length; i++) {
            const b = tb[i];
            if (y >= b.y0 && y < b.y0 + b.h) {
              xo += b.s;
              act = 1;
            }
          }
        }
        if (sig < 0.15) xo += (this.rnd() - 0.5) * W * (0.15 - sig) * 4;
      }

      if (hasLiq) {
        xo += liq[y] * liqA * W * 0.35;
        act = Math.max(act, Math.min(1, Math.abs(liq[y] * liqA) * 3));
      }

      if (hasLN) {
        let js = 0;
        for (let i = 0; i < LN.length; i++) {
          const l = LN[i];
          const d = y - l.cy;
          const ad = Math.abs(d);
          const hw = l.th * 0.5;
          const rw = Math.max(0.001, l.soft * l.th * 0.6);
          const he = hw + rw;
          if (ad <= he) {
            const w = ad <= hw ? 1 : 1 - ss((ad - hw) / rw);
            if (w > Lw) {
              L = l;
              Lw = w;
            }
            xo += l.B + (this.rnd() - 0.5) * l.sh * W * 0.04 * (0.5 + l.tn) * w;
            ng += l.tn * 4 * w;
            act = 1;
          } else if (d < 0) {
            if (l.bend > 0) {
              const zz = (-d - he) / (H * 0.16 * l.bend);
              if (zz < 1) {
                const e = (1 - zz) * (1 - zz);
                xo += l.B * e * (1 + 0.6 * Math.sin(zz * l.wave * 6.2832));
                act = Math.max(act, 0.5 * e);
              }
            }
          } else if (l.bendD > 0) {
            const zz = (d - he) / (H * 0.12 * l.bendD);
            if (zz < 1) {
              const e = (1 - zz) * (1 - zz);
              xo += l.B * e * (1 + 0.6 * Math.sin(zz * l.wave * 6.2832));
              act = Math.max(act, 0.4 * e);
            }
          }
          if (d > -he) js += l.jump * H * ss((d + he) / (2 * he));
        }
        if (js) sy = (((sy + Math.round(js)) % H) + H) % H;
      }

      if (hasSB) {
        for (let i = 0; i < SB.length; i++) {
          const b = SB[i];
          const d = y - b.cy;
          const he = b.th * 0.5 + Math.max(0.5, b.soft * b.th * 0.8);
          if (d < -he && b.warp > 0) {
            const zz = (-d - he) / (H * 0.2 * b.warp);
            if (zz < 1) {
              const e = (1 - zz) * (1 - zz);
              xo += b.amp * W * 0.08 * e * Math.sin(zz * b.wave * 6.2832);
              act = Math.max(act, 0.4 * e);
            }
          }
        }
      }

      xo = Math.round(xo);
      act = Math.max(act, Math.min(1, Math.abs(xo) / (W * 0.08)));

      const usePrev = ilace === 2 && this.hasPrevSd && (y & 1) === 1;
      const srcData = usePrev ? prevSd : sd;
      const piv = z ? (whole ? W * 0.5 : z.seam * W + Math.sin(y * 0.05 + t * 5) * z.sw * W * 0.03) : 0;
      const b0 = sy * W * 4;
      const b1 = Math.min(H - 1, sy + 1) * W * 4;
      if (z) act = Math.max(act, 0.5);

      const ilace1Odd = ilace === 1 && fOdd === 1;
      for (let x = 0; x < W; x++) {
        let q = x + xo;
        let zn = false;
        if (z && (whole || x >= piv)) {
          q = Math.round(piv + (x - piv) / zs2 - z.off * W + xo);
          zn = true;
        }
        if (q < 0 || q >= W) {
          if (zn || Math.abs(q - x) > 3) {
            Y[x] = 0;
            I[x] = 0;
            Q[x] = 0;
            continue;
          }
          q = q < 0 ? 0 : W - 1;
        }
        const i = b0 + q * 4;
        let r = srcData[i];
        let gg = srcData[i + 1];
        let b = srcData[i + 2];
        if (ilace1Odd) {
          const i2 = b1 + q * 4;
          r = r * 0.6 + srcData[i2] * 0.4;
          gg = gg * 0.6 + srcData[i2 + 1] * 0.4;
          b = b * 0.6 + srcData[i2 + 2] * 0.4;
        }
        const aa = 0.596 * r - 0.274 * gg - 0.322 * b;
        const cc = 0.211 * r - 0.523 * gg + 0.312 * b;
        Y[x] = 0.299 * r + 0.587 * gg + 0.114 * b;
        if (zn) {
          I[x] = aa * zc - cc * zsn;
          Q[x] = aa * zsn + cc * zc;
        } else {
          I[x] = aa;
          Q[x] = cc;
        }
      }

      if (hasSB) {
        for (let bi = 0; bi < SB.length; bi++) {
          const b = SB[bi];
          if (b.len <= 0) continue;
          const dist = (y - b.cy) * b.dv;
          if (dist <= 0 || dist > b.len) continue;
          const rc = Math.max(0, Math.min(H - 1, Math.round(b.cy))) * W * 4;
          for (let x = 0; x < W; x++) {
            const lx = b.lx[x];
            if (dist > lx) continue;
            let q = x + xo;
            if (q < 0) q = 0;
            else if (q >= W) q = W - 1;
            const f = 1 - ss((dist - 0.6 * lx) / Math.max(1, 0.4 * lx));
            const i = rc + q * 4;
            const r = sd[i];
            const gg = sd[i + 1];
            const bb = sd[i + 2];
            Y[x] += (0.299 * r + 0.587 * gg + 0.114 * bb - Y[x]) * f;
            const k = 1 - b.bw * f;
            I[x] = (I[x] + (0.596 * r - 0.274 * gg - 0.322 * bb - I[x]) * f) * k;
            Q[x] = (Q[x] + (0.211 * r - 0.523 * gg + 0.312 * bb - Q[x]) * f) * k;
          }
        }
      }

      if (ntscOn) {
        // Step 2: RF / Antenna Link (VHF/UHF multipath, VSB Nyquist ramp, fine-tune detune, AWGN & AM impulse)
        if (rfActive) {
          const gh1 = A.ghost || 0;
          const gh2 = A.ghost2 || 0;
          if (gh1 !== 0 || gh2 !== 0) {
            gY.set(Y.subarray(0, W));
            gI.set(I.subarray(0, W));
            gQ.set(Q.subarray(0, W));
            const gb = Math.round((A.gblur || 0) * sx);
            let gs = gY;
            if (gb > 0) {
              pI[0] = 0;
              for (let x = 0; x < W; x++) pI[x + 1] = pI[x] + gY[x];
              for (let x = 0; x < W; x++) {
                const lo = x - gb < 0 ? 0 : x - gb;
                const hi = x + gb >= W ? W - 1 : x + gb;
                T[x] = (pI[hi + 1] - pI[lo]) / (hi - lo + 1);
              }
              gs = T;
            }
            if (gh1 !== 0) {
              const d1 = Math.max(1, Math.round(A.gdel * sx));
              const g1 = gh1 * 0.6;
              const th1 = A.gdel * 0.37;
              const c1 = Math.cos(th1);
              const s1 = Math.sin(th1);
              const cg1 = gh1 * 0.34;
              for (let x = d1; x < W; x++) {
                const sx1 = x - d1;
                Y[x] += g1 * gs[sx1];
                const gi = gI[sx1];
                const gq = gQ[sx1];
                I[x] += cg1 * (gi * c1 - gq * s1);
                Q[x] += cg1 * (gi * s1 + gq * c1);
              }
            }
            if (gh2 !== 0) {
              const d2 = Math.max(2, Math.round((A.gdel * 1.75 + 4) * sx));
              const g2 = gh2 * 0.48;
              const th2 = A.gdel * 0.63 + 1.1;
              const c2 = Math.cos(th2);
              const s2 = Math.sin(th2);
              const cg2 = gh2 * 0.25;
              for (let x = d2; x < W; x++) {
                const sx2 = x - d2;
                Y[x] += g2 * gs[sx2];
                const gi = gI[sx2];
                const gq = gQ[sx2];
                I[x] += cg2 * (gi * c2 - gq * s2);
                Q[x] += cg2 * (gi * s2 + gq * c2);
              }
            }
          }

          // True FCC NTSC Negative-AM / VSB RF Carrier & Non-Coherent Envelope Detector
          // IRE = 7.5 + 92.5*(Y/255); Carrier Envelope Ac(IRE) = 0.75 - 0.625*(IRE/100)
          // Envelope detector: v_det = sqrt((Ac + nI)^2 + (m_q + nQ)^2)
          const vsb = A.rfVsb || 0;
          const rfn = A.rfNoise || 0;
          const rfi = A.rfImp || 0;
          const det = A.rfTune || 0;

          if (vsb > 0.01) {
            const vsbAl = Math.max(0.35, 1 - vsb * 0.45);
            for (let x = 1; x < W; x++) Y[x] = Y[x - 1] + (Y[x] - Y[x - 1]) * vsbAl;
            T.set(Y.subarray(0, W));
            this.ringF(T, Y, W, vsb * 0.38, per);
          }

          if (Math.abs(det) > 0.005) {
            const hueRad = (det * 42 * Math.PI) / 180;
            const hc = Math.cos(hueRad);
            const hsSin = Math.sin(hueRad);
            for (let x = 0; x < W; x++) {
              const ii = I[x];
              const qq = Q[x];
              I[x] = ii * hc - qq * hsSin;
              Q[x] = ii * hsSin + qq * hc;
            }
            if (det < 0) {
              const softAl = Math.max(0.45, 1 + det * 0.45);
              for (let x = 1; x < W; x++) Y[x] = Y[x - 1] + (Y[x] - Y[x - 1]) * softAl;
            } else if (W > 2) {
              const pk = det * 0.55;
              let prevY = Y[0];
              for (let x = 1; x < W; x++) {
                const cur = Y[x];
                Y[x] = cur + pk * (cur - prevY);
                prevY = cur;
              }
            }
            // 920.455 kHz intercarrier sound/subcarrier beat (|4.5 MHz - 3.579545 MHz| = 48.43 cyc/line) via SIN_LUT
            const beatAmp = Math.abs(det) * 20;
            const beatStep = beatOmega * RAD_TO_LUT;
            let beatIdx = (y * 0.85 + t * 34) * RAD_TO_LUT;
            for (let x = 0; x < W; x++) {
              Y[x] += SIN_LUT[(beatIdx | 0) & SIN_MASK] * beatAmp;
              beatIdx += beatStep;
            }
          }

          if (vsb > 0.01 || rfn > 0.005 || rfi > 0.005) {
            const kIre = 92.5 / 255;
            const kAc = 0.625 / 100;
            for (let x = 0; x < W; x++) {
              const ire = 7.5 + Y[x] * kIre;
              const ac = 0.75 - ire * kAc;
              T[x] = ac < 0.05 ? 0.05 : ac;
            }

            // Negative-modulation AM ignition impulses raise RF envelope toward sync tip (+1.0 -> dark streaks)
            if (rfi > 0.005 && W > 8 && this.rnd() < rfi * 0.28) {
              const spikes = 1 + ((this.rnd() * 2) | 0);
              for (let sp = 0; sp < spikes; sp++) {
                const x0 = (this.rnd() * (W - 6)) | 0;
                const len = 2 + ((this.rnd() * 12 * sx) | 0);
                const end = Math.min(W - 3, x0 + len);
                const depth = 0.34 + this.rnd() * 0.34;
                for (let x = x0; x < end; x++) {
                  const env = 1 - (x - x0) / Math.max(1, len);
                  T[x] = Math.min(1.06, T[x] + depth * (0.48 + 0.52 * env));
                  I[x] *= 0.35;
                  Q[x] *= 0.35;
                }
                const tailEnd = Math.min(W, end + 3);
                for (let x = end; x < tailEnd; x++) {
                  T[x] = Math.max(0.04, T[x] - 0.16 * (1 - (x - end) / 3) * rfi);
                }
              }
            }

            // VSB quadrature residual m_q + RF AWGN non-coherent envelope detector (branchless fast hypot + inline PRNG)
            const qScale = vsb * 0.52;
            const hasQ = qScale > 0.001;
            const rfSigma = rfn * 0.115 * ng;
            const hasRfNoise = rfSigma > 0.0005;
            const cnRf = rfn * 38 * ng;
            const kInvDet = 100 / 0.625;
            const kIreOut = 255 / 92.5;
            let xsRf = this.seed | 0 || 71717;
            const invURf = 2.3283064365386963e-10;
            for (let x = 0; x < W; x++) {
              const xm1 = x > 0 ? x - 1 : 0;
              const xm2 = x > 1 ? x - 2 : xm1;
              const xp1 = x + 1 < W ? x + 1 : W - 1;
              const ac = T[x];
              let mq = hasQ ? qScale * (0.65 * (ac - T[xm1]) + 0.35 * (T[xp1] - T[xm2])) : 0;
              let ni = 0;
              if (hasRfNoise) {
                xsRf ^= xsRf << 13; xsRf ^= xsRf >>> 17; xsRf ^= xsRf << 5;
                const rA = (xsRf >>> 0) * invURf;
                xsRf ^= xsRf << 13; xsRf ^= xsRf >>> 17; xsRf ^= xsRf << 5;
                const rB = (xsRf >>> 0) * invURf;
                xsRf ^= xsRf << 13; xsRf ^= xsRf >>> 17; xsRf ^= xsRf << 5;
                const rC = (xsRf >>> 0) * invURf;
                ni = (rA + rB - 1.0) * 1.414 * rfSigma;
                mq += (rB + rC - 1.0) * 1.2 * rfSigma;
                I[x] += (rA - rC) * 1.65 * cnRf;
                Q[x] += (rC - rB) * 1.65 * cnRf;
              }
              const acn = ac + ni;
              const aa = acn < 0 ? -acn : acn;
              const am = mq < 0 ? -mq : mq;
              let vDet: number;
              if (am === 0) {
                vDet = aa;
              } else {
                const hi = aa > am ? aa : am;
                const lo = aa > am ? am : aa;
                vDet = hi + (lo * lo) / (hi + hi + lo * 0.36);
              }
              const ireOut = (0.75 - vDet) * kInvDet;
              Y[x] = (ireOut - 7.5) * kIreOut;
            }
            this.seed = xsRf;
          }
        }

        // Step 3 & 4: Composite CVBS QAM Multiplexing (f_sc = 3.579545 MHz, Diff Gain/Phase, 2D 1H Comb)
        if (!ycClean && A.comp > 0) {
          const cm = A.comp;
          const cb = y > 0 ? A.comb : 0;
          const ps = ((y & 1) ^ fOdd) !== 0 ? -1 : 1;
          const nlAmt = cm * (0.35 + gen * 0.45);
          for (let x = 0; x < W; x++) {
            const yNorm = Y[x] * 0.00392157;
            // NTSC Differential Gain & Differential Phase near peak white
            const dg = 1 - nlAmt * 0.07 * Math.max(0, yNorm - 0.4);
            const dp = nlAmt * 0.14 * (yNorm - 0.5);
            const ii = I[x] * dg;
            const qq = Q[x] * dg;
            const itx = ii - qq * dp;
            const qtx = qq + ii * dp;
            cSig[x] = Y[x] + ps * (itx * cosSc[x] + qtx * sinSc[x]);
          }
          for (let x = 0; x < W; x++) {
            const xm = x > 0 ? x - 1 : 0;
            const xp = x + 1 < W ? x + 1 : W - 1;
            const y1 = (cSig[xm] + cSig[x] + cSig[xp]) / 3;
            const y2 = (cSig[x] + pComp[x]) * 0.5;
            T[x] = y1 * (1 - cb) + y2 * cb;
            const cs1 = cSig[x];
            const cs2 = (cSig[x] - pComp[x]) * 0.5;
            const cs = cs1 * (1 - cb) + cs2 * cb;
            mI[x] = 2 * ps * cs * cosSc[x];
            mQ[x] = 2 * ps * cs * sinSc[x];
          }
          for (let x = 1; x < W - 1; x++) {
            Y[x] = Y[x] * (1 - cm) + T[x] * cm;
            I[x] = I[x] * (1 - cm) + ((mI[x - 1] + mI[x] + mI[x + 1]) / 3) * cm;
            Q[x] = Q[x] * (1 - cm) + ((mQ[x - 1] + mQ[x] + mQ[x + 1]) / 3) * cm;
          }
          pComp.set(cSig.subarray(0, W));
        }

        // NTSC Cross-Color Rainbow (high-frequency luma transitions bleeding into 3.58MHz chroma subcarrier)
        const ccAmt = A.crossColor || 0;
        if (!ycClean && ccAmt > 0 && W > 3) {
          const psC = ((y & 1) ^ fOdd) !== 0 ? -1 : 1;
          const combAtten = 1 - Math.max(0, Math.min(1, A.comb || 0)) * 0.55;
          const ccGain = ccAmt * 0.92 * gMul * combAtten;
          for (let x = 2; x < W - 1; x++) {
            const hf = Y[x] - 0.5 * (Y[x - 2] + Y[x + 1]);
            const ahf = Math.abs(hf);
            if (ahf > 4) {
              const knee = Math.min(1, (ahf - 4) / 14);
              const leak = hf * knee * ccGain * psC;
              I[x] += leak * cosSc[x];
              Q[x] += leak * sinSc[x];
            }
          }
        }

        if (sm > 0) {
          const a = 1 - sm;
          for (let x = 1; x < W; x++) Y[x] = Y[x - 1] + (Y[x] - Y[x - 1]) * a;
        }
        if (A.sharp > 0) {
          const sh = A.sharp * 1.4;
          T[0] = Y[0];
          T[1] = Y[1];
          for (let x = 2; x < W; x++) T[x] = Y[x] + sh * (Y[x] - 0.5 * (Y[x - 1] + Y[x - 2]));
        } else {
          T.set(Y.subarray(0, W));
        }
        this.ringF(T, Y, W, A.ring * 1.5, per);

        // VHS FM Luminance: f^2 triangular high-frequency noise & edge overmodulation sparklies
        const fmN = A.fmNoise || 0;
        if (fmN > 0.005) {
          const fmAmp = fmN * tpSnr * gMul * 36 * ng;
          let xs = this.seed | 0 || 13579;
          xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
          const ra0 = (xs >>> 0) * 2.3283064365386963e-10;
          xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
          const rb0 = (xs >>> 0) * 2.3283064365386963e-10;
          let prevFm = (ra0 + rb0 - 1) * 1.25;
          for (let x = 0; x < W; x++) {
            xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
            const ra = (xs >>> 0) * 2.3283064365386963e-10;
            xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
            const rb = (xs >>> 0) * 2.3283064365386963e-10;
            const curFm = (ra + rb - 1) * 1.25;
            Y[x] += (curFm - prevFm) * fmAmp;
            prevFm = curFm;
          }
          this.seed = xs;
        }
        const fmSp = A.fmSparkle || 0;
        if (fmSp > 0.005 && W > 4) {
          const spProb = fmSp * 0.16 * gMul;
          let xs = this.seed | 0 || 24681;
          for (let x = 1; x < W - 1; x++) {
            const edge = Y[x] - Y[x - 1];
            if (edge > 36 || edge < -36) {
              xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
              if ((xs >>> 0) * 2.3283064365386963e-10 < spProb) {
                xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
                const slen = 1 + ((((xs >>> 0) * 2.3283064365386963e-10) * 3.5 * sx) | 0);
                const sval = edge > 0 ? 248 : 10;
                const end = Math.min(W, x + slen);
                for (let k = x; k < end; k++) Y[k] = sval;
                x = end;
              }
            }
          }
          this.seed = xs;
        }

        if (A.bstreak > 0) {
          let dr = 0;
          const bs = A.bstreak * 0.75;
          for (let x = 0; x < W; x++) {
            const v = Y[x];
            if (v > 205) dr = Math.min(140, dr + (v - 205) * 0.28);
            else dr *= 0.92;
            Y[x] = v - dr * bs;
          }
        }
        if (A.tsat > 0) {
          const kn = 255 - A.tsat * 90;
          const s = A.tsat;
          const denom = 95 - s * 55;
          for (let x = 0; x < W; x++) {
            if (Y[x] > kn) {
              const ex = Y[x] - kn;
              Y[x] = kn + ex / (1 + ex / denom);
            }
          }
        }
        if (!rfActive && (A.ghost !== 0 || (A.ghost2 || 0) !== 0)) {
          gY.set(Y.subarray(0, W));
          const d = Math.round(A.gdel * sx);
          const gb = Math.round(A.gblur * sx);
          let gs = gY;
          if (gb > 0) {
            pI[0] = 0;
            for (let x = 0; x < W; x++) pI[x + 1] = pI[x] + gY[x];
            for (let x = 0; x < W; x++) {
              const lo = x - gb < 0 ? 0 : x - gb;
              const hi = x + gb >= W ? W - 1 : x + gb;
              T[x] = (pI[hi + 1] - pI[lo]) / (hi - lo + 1);
            }
            gs = T;
          }
          if (A.ghost !== 0) {
            const gh = A.ghost * 0.6;
            for (let x = d; x < W; x++) Y[x] += gh * gs[x - d];
          }
          if ((A.ghost2 || 0) !== 0) {
            const d2 = Math.max(2, Math.round((A.gdel * 1.75 + 4) * sx));
            const gh2 = A.ghost2 * 0.48;
            for (let x = d2; x < W; x++) Y[x] += gh2 * gs[x - d2];
          }
        }

        if (A.fleck > 0 && this.rnd() < A.fleck * 0.2 * (1 + gen * 0.4)) {
          const x0 = (this.rnd() * W) | 0;
          const len = 8 + ((this.rnd() * 40) | 0);
          const end = Math.min(W, x0 + len);
          for (let x = x0; x < end; x++) Y[x] += 150 * (1 - (x - x0) / len);
        }

        const cd = Math.round((A.cdx + gen * 1.15 * (tp > 0 ? 1 : 0.35)) * sx);
        const rQ = R + Math.round((tp === 0 && !ycClean ? 2 : 1) * sx);
        pI[0] = pQ[0] = 0;
        for (let x = 0; x < W; x++) {
          pI[x + 1] = pI[x] + I[x];
          pQ[x + 1] = pQ[x] + Q[x];
        }
        for (let x = 0; x < W; x++) {
          let c = x - cd;
          if (c < 0) c = 0;
          else if (c >= W) c = W - 1;
          const loI = c - R < 0 ? 0 : c - R;
          const hiI = c + R >= W ? W - 1 : c + R;
          tI[x] = (pI[hiI + 1] - pI[loI]) / (hiI - loI + 1);
          const loQ = c - rQ < 0 ? 0 : c - rQ;
          const hiQ = c + rQ >= W ? W - 1 : c + rQ;
          tQ[x] = (pQ[hiQ + 1] - pQ[loQ]) / (hiQ - loQ + 1);
        }
        const cbl = Math.min(0.94, A.cbleed * 0.75 + gen * 0.12);
        if (cbl > 0) {
          const a = 1 - cbl;
          for (let x = 1; x < W; x++) {
            tI[x] = tI[x - 1] + (tI[x] - tI[x - 1]) * a;
            tQ[x] = tQ[x - 1] + (tQ[x] - tQ[x - 1]) * a;
          }
        }

        // VHS 4:1:1 chroma stepping (horizontal chroma quantization)
        const csb = A.chromaSub || 0;
        if (csb > 0) {
          const stepW = Math.max(2, Math.round((2 + csb * 5) * sx));
          for (let x = 0; x < W; x += stepW) {
            const end = Math.min(W, x + stepW);
            let sI = 0;
            let sQ = 0;
            for (let k = x; k < end; k++) {
              sI += tI[k];
              sQ += tQ[k];
            }
            const inv = 1 / (end - x);
            const avgI = sI * inv;
            const avgQ = sQ * inv;
            for (let k = x; k < end; k++) {
              tI[k] = tI[k] + (avgI - tI[k]) * csb;
              tQ[k] = tQ[k] + (avgQ - tQ[k]) * csb;
            }
          }
        }

        const ang = ((A.cph + (this.rnd() - 0.5) * A.cphn * (1 + gen * 0.5) * 40) * Math.PI) / 180;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const loss = this.rnd() < A.closs * (1 + gen * 0.7);
        const cs = A.csat;
        const vb = A.vblend;
        const v2Blend = vb * 0.5;
        if (loss) {
          I.fill(0, 0, W);
          Q.fill(0, 0, W);
        } else if (vb > 0 && y > 0) {
          const keep = 1 - v2Blend;
          for (let x = 0; x < W; x++) {
            const a = tI[x] * cs;
            const b = tQ[x] * cs;
            I[x] = (a * ca - b * sa) * keep + vI[x] * v2Blend;
            Q[x] = (a * sa + b * ca) * keep + vQ[x] * v2Blend;
          }
        } else {
          for (let x = 0; x < W; x++) {
            const a = tI[x] * cs;
            const b = tQ[x] * cs;
            I[x] = a * ca - b * sa;
            Q[x] = a * sa + b * ca;
          }
        }

        let v1 = 0, v2 = 0, v3 = 0;
        const ln = A.lnoise * gMul * tpSnr * 40 * ng;
        const cn = A.cnoise * gMul * tpSnr * 30 * ng;
        if (ln > 0 || cn > 0) {
          let xs = this.seed | 0 || 31337;
          const invU = 2.3283064365386963e-10;
          for (let x = 0; x < W; x++) {
            xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
            const r1 = (xs >>> 0) * invU;
            xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
            const r2 = (xs >>> 0) * invU;
            xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
            const r3 = (xs >>> 0) * invU;
            v1 = v1 * 0.6 + (r1 - 0.5) * 0.8;
            v2 = v2 * 0.8 + (r2 - 0.5) * 0.6;
            v3 = v3 * 0.8 + (r3 - 0.5) * 0.6;
            Y[x] += v1 * ln;
            I[x] += v2 * cn;
            Q[x] += v3 * cn;
          }
          this.seed = xs;
        }

        // Colored magnetic oxide tape scratches & dropouts
        const ox = A.oxideDrop || 0;
        if (ox > 0 && this.rnd() < ox * 0.14 * gMul) {
          const x0 = (this.rnd() * W) | 0;
          const len = 6 + ((this.rnd() * 34 * sx) | 0);
          const end = Math.min(W, x0 + len);
          const brightSpike = this.rnd() < 0.6;
          const tintI = (this.rnd() - 0.5) * 140 * ox;
          const tintQ = (this.rnd() - 0.5) * 140 * ox;
          for (let x = x0; x < end; x++) {
            const env = 1 - (x - x0) / len;
            Y[x] = brightSpike ? Math.min(255, Y[x] + 165 * env) : Y[x] * (1 - 0.85 * env);
            I[x] += tintI * env;
            Q[x] += tintQ * env;
          }
        }

        // Accumulate luma sample for AGC exposure pump & apply current AGC gain
        if (agcAmt > 0) {
          let rowSum = 0;
          const step = Math.max(1, W >> 4);
          let cnt = 0;
          for (let x = 0; x < W; x += step) {
            rowSum += Y[x];
            cnt++;
          }
          frameYAccum += rowSum / Math.max(1, cnt);
          if (agcGain !== 1) {
            const rowAgc = agcGain + Math.sin((y / H) * 3.14 + t * 2) * 0.02 * agcAmt;
            for (let x = 0; x < W; x++) Y[x] *= rowAgc;
          }
        }

        if (bandW > 0) {
          this.mkNoise(W, per, 1 + A.tna * 14, 0);
          const tw = A.tni * bandW;
          for (let x = 0; x < W; x++) {
            Y[x] += N2[x] * tw * 130;
            I[x] += (this.rnd() - 0.5) * tw * 80;
            Q[x] += (this.rnd() - 0.5) * tw * 80;
          }
          const sp = A.tns * 0.05 * bandW;
          for (let x = 0; x < W; x++) {
            if (this.rnd() < sp) {
              const ln2 = 1 + ((this.rnd() * (1 + A.tna * 30)) | 0);
              for (let k = 0; k < ln2 && x + k < W; k++) Y[x + k] = 200 + this.rnd() * 55;
              x += ln2;
            }
          }
        }
      }

      if (ntscOn && hsR && y >= yb1 && A.hss > 0) {
        const d = Math.min(1, (y - yb1 + 1) / Math.max(1, Math.min(hsR, H * 0.12)));
        const sw = A.hss * d;
        this.mkNoise(W, per, 1 + A.hsa * 14, 0);
        for (let x = 0; x < W; x++) {
          Y[x] += N2[x] * sw * 110;
          I[x] += (this.rnd() - 0.5) * sw * 50;
          Q[x] += (this.rnd() - 0.5) * sw * 50;
        }
        const sp = sw * 0.05;
        for (let x = 0; x < W; x++) {
          if (this.rnd() < sp) {
            const l2 = 1 + ((this.rnd() * (1 + A.hsa * 30)) | 0);
            for (let k = 0; k < l2 && x + k < W; k++) Y[x + k] = 200 + this.rnd() * 55;
            x += l2;
          }
        }
      }

      if (glitchOn) {
        const hum = 1 + A.hum * 0.3 * Math.sin((y / H) * 6.283 + t * 3);
        const kf = 1 - kill * (0.7 + 0.3 * this.rnd());
        const ybMul = hum * A.bri;
        if (ybMul !== 1 || kf !== 1) {
          for (let x = 0; x < W; x++) {
            Y[x] *= ybMul;
            I[x] *= kf;
            Q[x] *= kf;
          }
        }
        if (A.rfint > 0) {
          const rf = A.rfint * 26;
          const rfStep = 0.38 * RAD_TO_LUT;
          let rfIdx = (y * 0.92 + t * 26) * RAD_TO_LUT;
          for (let x = 0; x < W; x++) {
            Y[x] += SIN_LUT[(rfIdx | 0) & SIN_MASK] * rf;
            rfIdx += rfStep;
          }
        }
        if (pauseBand > 0) {
          this.mkNoise(W, per, 12, 0);
          for (let x = 0; x < W; x++) {
            Y[x] = Y[x] * (1 - pauseBand * 0.55) + (128 + N2[x] * 140) * pauseBand * 0.7;
            if (this.rnd() < pauseBand * 0.06) Y[x] = 245;
            I[x] *= 1 - pauseBand * 0.6;
            Q[x] *= 1 - pauseBand * 0.6;
          }
        }
        if (hasOv && y >= ovY0 && y < ovY0 + ovH) {
          for (let x = 0; x < W; x++) {
            Y[x] = Y[x] * ovGn + 90;
            I[x] *= 0.4;
            Q[x] *= 0.4;
          }
          for (let x = 1; x < W; x++) Y[x] = Y[x - 1] + (Y[x] - Y[x - 1]) * 0.25;
          act = Math.max(act, 0.7);
        }
        if (A.drop > 0 && this.rnd() < A.drop * 0.06) {
          const x0 = (this.rnd() * W) | 0;
          const len = 5 + ((this.rnd() * 30) | 0);
          const end = Math.min(W, x0 + len);
          for (let x = x0; x < end; x++) {
            if (A.dcomp && y > 0) {
              Y[x] = vY[x];
              I[x] = vI[x];
              Q[x] = vQ[x];
            } else {
              Y[x] = 255;
              I[x] = Q[x] = 0;
            }
          }
        }
        if (clog) {
          for (let x = 0; x < W; x++) {
            Y[x] = 40 + this.rnd() * 190;
            I[x] = Q[x] = 0;
          }
        }
      }

      if (bar || rowBlack) {
        for (let x = 0; x < W; x++) {
          Y[x] = vedge ? this.rnd() * 140 : 0;
          I[x] = Q[x] = 0;
        }
      } else if (vedge) {
        for (let x = 0; x < W; x++) Y[x] = Y[x] * 0.6 + this.rnd() * 60;
      }

      if (L) {
        const k = L.tn * 0.7 * Lw;
        const cm = L.col * Lw * (1 - L.bw);
        let bl = 0;
        let ph = this.rnd() * 6.28;
        if (L.str > 0) {
          let run = 0, hy = 0, hi = 0, hq = 0;
          const mx = 1 + L.str * 24;
          for (let x = 0; x < W; x++) {
            if (run <= 0) {
              run = 1 + ((this.rnd() * mx) | 0);
              hy = Y[x];
              hi = I[x];
              hq = Q[x];
            }
            Y[x] += (hy - Y[x]) * Lw;
            I[x] += (hi - I[x]) * Lw;
            Q[x] += (hq - Q[x]) * Lw;
            run--;
          }
        }
        this.mkNoise(W, per, 1 + L.tn * 8 + L.str * 16, L.tn * 0.012);
        for (let x = 0; x < W; x++) {
          if (this.rnd() < 0.03) bl = 1 - bl;
          if (this.rnd() < 0.06) ph = this.rnd() * 6.28;
          Y[x] = Y[x] * (1 - k) + (128 + N2[x] * 150) * k + bl * L.bl * 200 * (0.4 + 0.6 * this.rnd()) * Lw;
          I[x] = I[x] * (1 - cm * 0.6) + Math.cos(ph) * cm * 110;
          Q[x] = Q[x] * (1 - cm * 0.6) + Math.sin(ph) * cm * 110;
          const m = 1 - L.bw * Lw;
          I[x] *= m;
          Q[x] *= m;
        }
      }

      if (hasSB) {
        for (let bi = 0; bi < SB.length; bi++) {
          const b = SB[bi];
          const ad = Math.abs(y - b.cy);
          const hw = b.th * 0.5;
          const rw = Math.max(0.5, b.soft * b.th * 0.8);
          const w = ad <= hw ? 1 : ad <= hw + rw ? 1 - ss((ad - hw) / rw) : 0;
          if (w > 0) {
            const k = 1 - b.bw * w;
            const yMul = 1 + b.br * 0.4 * w;
            const yAdd = b.br * 40 * w;
            for (let x = 0; x < W; x++) {
              Y[x] = Y[x] * yMul + yAdd;
              I[x] *= k;
              Q[x] *= k;
            }
            act = Math.max(act, 0.2);
          }
        }
      }

      if (glitchOn) {
        const hh = ((A.hue + A.hueLink * (act * hd * (0.6 + 0.4 * this.rnd()) + this.lastGE * hd * 0.6)) * Math.PI) / 180;
        if (hh !== 0) {
          const c = Math.cos(hh);
          const s = Math.sin(hh);
          for (let x = 0; x < W; x++) {
            const a = I[x];
            const b = Q[x];
            I[x] = a * c - b * s;
            Q[x] = a * s + b * c;
          }
        }
      }
      ge += act;

      if (snowP > 0) {
        const sp = snowP * ng;
        if (sp > 0.0001) {
          let xs = this.seed | 0 || 98765;
          const spThresh = (sp * 4294967295) >>> 0;
          for (let x = 0; x < W; x++) {
            xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
            if ((xs >>> 0) < spThresh) {
              xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
              Y[x] = (xs & 255);
            }
          }
          this.seed = xs;
        }
      }
      if (glitchOn && sig < 0.4) {
        const sgScale = (0.4 - sig) * 220;
        let xs = this.seed | 0 || 54321;
        for (let x = 0; x < W; x++) {
          xs ^= xs << 13; xs ^= xs >>> 17; xs ^= xs << 5;
          Y[x] += ((xs >>> 0) * 2.3283064365386963e-10 - 0.5) * sgScale;
        }
        this.seed = xs;
      }

      const blank = glitchOn && ((A.bars > 0 && y >= H * (1 - A.bars)) || (A.barsT > 0 && y < H * A.barsT));
      const o = y * W * 4;
      if (blank) {
        buf.fill(0, o, o + W * 4);
        for (let k = o + 3; k < o + W * 4; k += 4) buf[k] = 255;
      } else {
        for (let x = 0; x < W; x++) {
          const yy = Y[x];
          const ii = I[x];
          const qq = Q[x];
          const k = o + x * 4;
          buf[k] = yy + 0.956 * ii + 0.621 * qq;
          buf[k + 1] = yy - 0.272 * ii - 0.647 * qq;
          buf[k + 2] = yy - 1.106 * ii + 1.703 * qq;
          buf[k + 3] = 255;
        }
      }
      if ((A.crtSag || 0) > 0.01) {
        const step = Math.max(1, W >> 4);
        for (let x = 0; x < W; x += step) {
          colorYSum += Math.max(0, Math.min(255, Y[x]));
        }
      }

      if (needPrevLine) {
        vY.set(Y.subarray(0, W));
        vI.set(I.subarray(0, W));
        vQ.set(Q.subarray(0, W));
      }
    }

    if (ilace === 2) {
      prevSd.set(sd);
      this.hasPrevSd = true;
    }
    if (agcAmt > 0) {
      const avgY = frameYAccum / Math.max(1, H);
      this.agcState = this.agcState * 0.82 + avgY * 0.18;
    }
    this.lastGE = ge / H;
    if ((A.crtSag || 0) > 0.01) {
      const step = Math.max(1, W >> 4);
      const rowSamples = Math.ceil(W / step);
      const cnt = Math.max(1, H * rowSamples);
      const avgNorm = Math.max(0, Math.min(1, colorYSum / (cnt * 255)));
      this.colorHvSagState = this.colorHvSagState * 0.72 + avgNorm * 0.28;
      this.colorHvSagVal = this.colorHvSagState * A.crtSag * 0.055;
    } else {
      this.colorHvSagVal = 0;
    }

    if ((A.bwOn || 0) > 0.5) {
      this.applyVintageBw(sd, ntscOn || glitchOn || eventsRefHasActive(evs, t), t, frameIdx, A);
    } else {
      if (this.bwLuma.length > 0) this.releaseBwBuffers();
      this.bwHvSagVal = 0;
    }

    return buf;
  }

  private applyVintageBw(
    sd: Uint8ClampedArray,
    hadPriorPass: boolean,
    t: number,
    frameIdx: number,
    A: ParamMap
  ) {
    const W = this.dw;
    const H = this.dh;
    const era = Math.round(A.bwEra ?? 1); // 0=40s Iconoscope/Ortho, 1=50s Image Orthicon, 2=60s Vidicon
    const tint = Math.round(A.bwTint ?? 1); // 0=Silver Neutral, 1=P4 (#DCE6F2), 2=Warm Archive, 3=Sepia
    const grainAmt = A.bwGrain ?? 0.52;
    const coarseAmt = A.bwCoarseGrain ?? 0.45;
    const bigSpotsAmt = A.bwBigSpots ?? 0.22;
    const scratchAmt = A.bwScratch ?? 0.28;
    const orthoAmt = A.bwOrtho ?? 0.48;
    const vidLagAmt = A.bwVidiconLag ?? 0.3;
    const shadingAmt = A.bwShading ?? 0.25;
    const halationAmt = A.bwHalation ?? 0.38;
    const ifBwAmt = A.bwIfBw ?? 0.38;
    const ringAmt = A.bwRing ?? 0.3;
    const ghostAmt = A.bwGhost ?? 0.14;
    const impulseAmt = A.bwImpulse ?? 0.28;
    const crawlAmt = A.bwMonoCrawl ?? 0.2;
    const rfBeatAmt = A.bwRfBeat ?? 0.15;
    const humBarAmt = A.bwHumBar ?? 0.22;
    const hvSagAmt = A.bwHvSag ?? 0.35;
    const flickerAmt = A.bwFlicker ?? 0.2;
    const weaveAmt = A.bwWeave ?? 0.22;
    const contrast = A.bwContrast ?? 1.15;
    const fade = A.bwFade ?? 0.08;
    const vigAmt = A.bwVig ?? 0.35;

    this.ensureBwBuffers(
      vidLagAmt > 0.01,
      orthoAmt > 0.01 || halationAmt > 0.01,
      crawlAmt > 0.01,
      coarseAmt > 0.01
    );

    const src = hadPriorPass ? this.buf : sd;
    const buf = this.buf;
    const bwLuma = this.bwLuma;
    const bwHi = this.bwHi;
    const bwLag = this.bwLagBuf;
    const bwChroma = this.bwChroma;
    const bwBloom = this.bwBloom;
    const bwRowTmp = this.bwRowTmp;
    const bwGrainRow = this.bwGrainRow;
    const scaleX = W / 320;

    // 1. Sync oscillator drift, gate weave & 60Hz S-deflection
    const wx =
      weaveAmt > 0
        ? Math.sin(t * 5.7) * weaveAmt * 1.3 + (this.rnd() - 0.5) * weaveAmt * 1.4
        : 0;
    const wy =
      weaveAmt > 0
        ? Math.round(Math.cos(t * 4.3) * weaveAmt * 1.0 + (this.rnd() - 0.5) * weaveAmt * 1.1)
        : 0;
    const flicker =
      flickerAmt > 0
        ? 1 + flickerAmt * (Math.sin(t * 41.0) * 0.045 + Math.sin(t * 17.3) * 0.03 + (this.rnd() - 0.5) * 0.075)
        : 1;

    // Spectral sensitivity: 1940s Iconoscope (orthochromatic, blue-green sensitive) vs Rec.601 / NTSC 1953
    const wR = era === 0 ? 0.15 : 0.299;
    const wG = era === 0 ? 0.58 : 0.587;
    const wB = era === 0 ? 0.27 : 0.114;

    const invHalfW = 2 / W;
    const invHalfH = 2 / H;
    const total = W * H;

    // Stage A: Luma conversion + H-sync phase wobble + 60Hz S-bend + Iconoscope shading + Vidicon lag
    const lagDecay = 0.35 + vidLagAmt * 0.54;
    const lagMix = vidLagAmt * 0.65;
    const needCrawl = crawlAmt > 0.01;
    const sBendAmp = humBarAmt * 2.2 * scaleX;
    const sBendPhase = t * 1.15;
    const hSyncAmp = weaveAmt * 1.4 * scaleX;

    const ilaceBw = Math.round(A.interlace) || 0;
    const fOddBw = frameIdx & 1;

    for (let y = 0; y < H; y++) {
      let sy = y + wy;
      if (sy < 0) sy = 0;
      else if (sy >= H) sy = H - 1;
      const rowOff = sy * W * 4;
      const outRow = y * W;
      const ny = (y + 0.5) * invHalfH - 1;
      // 2:1 Interlaced P4 phosphor inter-field decay on alternate lines
      const fieldDecay = ilaceBw > 0 && ((y & 1) ^ fOddBw) !== 0 ? 0.935 : 1.0;

      // Relaxation oscillator horizontal phase jitter + 60Hz AC S-deflection
      const rowS = sBendAmp > 0 ? Math.sin((y / H) * 6.2832 + sBendPhase) * sBendAmp : 0;
      const rowJit = hSyncAmp > 0 ? (this.rnd() - 0.5) * hSyncAmp : 0;
      const rowDx = Math.round(wx + rowS + rowJit);

      for (let x = 0; x < W; x++) {
        let sx = x + rowDx;
        if (sx < 0) sx = 0;
        else if (sx >= W) sx = W - 1;
        const p = rowOff + sx * 4;
        const r = src[p];
        const g = src[p + 1];
        const b = src[p + 2];
        let lum = (wR * r + wG * g + wB * b) * fieldDecay;

        if (needCrawl) {
          // 3.58MHz color subcarrier amplitude in original signal
          const ci = 0.596 * r - 0.274 * g - 0.322 * b;
          const cq = 0.211 * r - 0.523 * g + 0.312 * b;
          bwChroma[outRow + x] = Math.abs(ci) + Math.abs(cq);
        }

        // Iconoscope asymmetric mica-plate shading (darkens one diagonal/edges unevenly)
        if (shadingAmt > 0.01) {
          const nx = (x + 0.5) * invHalfW - 1;
          const asym = (nx * 0.28 - ny * 0.34 - 0.25 * (nx * nx + ny * ny)) * shadingAmt;
          lum *= Math.max(0.45, Math.min(1.25, 1.0 + asym));
        }

        bwLuma[outRow + x] = lum;
      }
    }

    // Vidicon comet-tailing / temporal photoconductor persistence on highlights
    if (vidLagAmt > 0.01) {
      if (!this.hasBwLag) {
        bwLag.set(bwLuma);
        this.hasBwLag = true;
      } else {
        for (let i = 0; i < total; i++) {
          const v = bwLuma[i];
          let lg = bwLag[i] * lagDecay;
          if (v > 145 && v > lg) lg = v;
          bwLag[i] = lg;
          if (lg > v && lg > 110) {
            bwLuma[i] = v + (lg - v) * lagMix;
          }
        }
      }
    } else {
      this.hasBwLag = false;
    }

    // Stage B: Image Orthicon Dark Halo (IO target secondary electron redistribution) & 2D Tube Halation
    if (orthoAmt > 0.01 || halationAmt > 0.01) {
      for (let i = 0; i < total; i++) {
        const v = bwLuma[i];
        bwHi[i] = v > 195 ? (v - 195) * 2.2 : 0;
      }
      // Fast separable 2D IIR blur of bright highlights
      for (let y = 0; y < H; y++) {
        const row = y * W;
        let acc = 0;
        for (let x = 0; x < W; x++) {
          acc = acc * 0.78 + bwHi[row + x] * 0.22;
          bwBloom[x] = acc;
        }
        acc = 0;
        for (let x = W - 1; x >= 0; x--) {
          acc = acc * 0.78 + bwHi[row + x] * 0.22;
          bwHi[row + x] = (bwBloom[x] + acc) * 0.5;
        }
      }
      for (let x = 0; x < W; x++) {
        let acc = 0;
        for (let y = 0; y < H; y++) {
          const idx = y * W + x;
          acc = acc * 0.74 + bwHi[idx] * 0.26;
          bwBloom[y] = acc;
        }
        acc = 0;
        for (let y = H - 1; y >= 0; y--) {
          const idx = y * W + x;
          acc = acc * 0.74 + bwHi[idx] * 0.26;
          bwHi[idx] = (bwBloom[y] + acc) * 0.5;
        }
      }

      const oMix = orthoAmt * 1.15;
      const hMix = halationAmt * 0.68;
      for (let i = 0; i < total; i++) {
        const v = bwLuma[i];
        const glow = bwHi[i];
        let nv = v + glow * hMix;
        // IO dark border around bright objects (subtract blurred high-intensity field outside highlight core)
        if (oMix > 0.01 && glow > 2.5 && v < 208) {
          const darkMask = Math.max(0.15, 1 - Math.max(0, v - 95) / 115);
          nv -= glow * oMix * darkMask;
        }
        bwLuma[i] = nv < 0 ? 0 : nv > 255 ? 255 : nv;
      }
    }

    // Stage C: RF & IF Channel (2.8MHz Low-Pass, Peaking Overshoot, VSB Negative-AM Envelope Detector, Multipath, 3.58MHz Crawl, 60Hz Hum, Beat)
    const ifAlpha = ifBwAmt > 0.01 ? 1 - Math.min(0.72, ifBwAmt * 0.68) : 1;
    const peakGain = ringAmt * 1.15;
    const ghostDelay = Math.max(2, Math.round(11 * scaleX));
    const ghostScale = ghostAmt * 0.48;
    const fOdd = frameIdx & 1;
    const cosScBw = this.cosSc;

    for (let y = 0; y < H; y++) {
      const row = y * W;
      bwRowTmp.set(bwLuma.subarray(row, row + W));

      // 1) IF 2.8MHz horizontal low-pass (zero-phase bidirectional)
      if (ifAlpha < 0.999) {
        let lp = bwRowTmp[0];
        for (let x = 1; x < W; x++) {
          lp += (bwRowTmp[x] - lp) * ifAlpha;
          bwRowTmp[x] = lp;
        }
        lp = bwRowTmp[W - 1];
        for (let x = W - 2; x >= 0; x--) {
          lp += (bwRowTmp[x] - lp) * ifAlpha;
          bwRowTmp[x] = lp;
        }
      }

      // 2) Video amplifier peaking-coil overshoot & damped ringing
      if (peakGain > 0.01 && W > 3) {
        let ringCarry = 0;
        let prev = bwRowTmp[0];
        for (let x = 1; x < W - 1; x++) {
          const cur = bwRowTmp[x];
          const edge = cur - prev;
          prev = cur;
          ringCarry = ringCarry * -0.42 + edge * peakGain * 0.55;
          bwLuma[row + x] = cur + ringCarry + edge * peakGain * 0.25;
        }
      } else {
        bwLuma.set(bwRowTmp, row);
      }

      // 3) Multipath RF Ghosting (+ bright reflection / - negative inverted ghost)
      if (Math.abs(ghostScale) > 0.01 && ghostDelay < W) {
        for (let x = ghostDelay; x < W; x++) {
          bwLuma[row + x] += ghostScale * bwRowTmp[x - ghostDelay];
        }
      }

      // 4) True FCC IRE -> Negative-AM VSB Envelope Detector (quadrature distortion + negative ignition impulse)
      if (ifBwAmt > 0.02 || impulseAmt > 0.01) {
        const kIre = 92.5 / 255;
        const kAc = 0.625 / 100;
        for (let x = 0; x < W; x++) {
          const ire = 7.5 + bwLuma[row + x] * kIre;
          const ac = 0.75 - ire * kAc;
          bwBloom[x] = ac < 0.05 ? 0.05 : ac;
        }
        if (impulseAmt > 0.01 && W > 8 && this.rnd() < impulseAmt * 0.24) {
          const spikes = 1 + ((this.rnd() * 2) | 0);
          for (let sp = 0; sp < spikes; sp++) {
            const x0 = (this.rnd() * (W - 6)) | 0;
            const len = 2 + ((this.rnd() * 11 * scaleX) | 0);
            const end = Math.min(W - 3, x0 + len);
            const depth = 0.34 + this.rnd() * 0.36;
            for (let x = x0; x < end; x++) {
              const env = 1 - (x - x0) / Math.max(1, len);
              bwBloom[x] = Math.min(1.06, bwBloom[x] + depth * (0.48 + 0.52 * env));
            }
            const tailEnd = Math.min(W, end + 3);
            for (let x = end; x < tailEnd; x++) {
              bwBloom[x] = Math.max(0.04, bwBloom[x] - 0.18 * (1 - (x - end) / 3) * impulseAmt);
            }
          }
        }
        const qScaleBw = ifBwAmt * 0.42;
        const hasQBw = qScaleBw > 0.001;
        const kInvDetBw = 100 / 0.625;
        const kIreOutBw = 255 / 92.5;
        for (let x = 0; x < W; x++) {
          const ac = bwBloom[x];
          let vDet: number;
          if (!hasQBw) {
            vDet = ac < 0 ? -ac : ac;
          } else {
            const xm1 = x > 0 ? x - 1 : 0;
            const xm2 = x > 1 ? x - 2 : xm1;
            const xp1 = x + 1 < W ? x + 1 : W - 1;
            const mq = qScaleBw * (0.65 * (ac - bwBloom[xm1]) + 0.35 * (bwBloom[xp1] - bwBloom[xm2]));
            const aa = ac < 0 ? -ac : ac;
            const am = mq < 0 ? -mq : mq;
            const hi = aa > am ? aa : am;
            const lo = aa > am ? am : aa;
            vDet = hi + (lo * lo) / (hi + hi + lo * 0.36);
          }
          const ireOut = (0.75 - vDet) * kInvDetBw;
          bwLuma[row + x] = (ireOut - 7.5) * kIreOutBw;
        }
      }

      // 5) 3.58MHz color subcarrier dot crawl on pre-color B&W sets
      if (needCrawl) {
        const psBw = ((y & 1) ^ fOdd) !== 0 ? -1 : 1;
        const crawlGain = crawlAmt * 0.36 * psBw;
        for (let x = 0; x < W; x++) {
          const cm = bwChroma[row + x];
          if (cm > 14) {
            bwLuma[row + x] += cosScBw[x] * cm * crawlGain;
          }
        }
      }

      // 6) 60Hz / 120Hz Power Supply Hum Bars (slow drifting bright/dark horizontal waves)
      if (humBarAmt > 0.01) {
        const humWave = Math.sin((y / H) * 6.2832 - t * 0.85) * 0.7 + Math.sin((y / H) * 12.5664 - t * 1.7) * 0.3;
        const humMul = 1 + humBarAmt * 0.16 * humWave;
        for (let x = 0; x < W; x++) bwLuma[row + x] *= humMul;
      }

      // 7) Co-channel Herringbone & 4.5MHz Sound-in-Picture FM buzz via SIN_LUT
      if (rfBeatAmt > 0.01) {
        const beatAmp = rfBeatAmt * 16;
        const beatStepBw = 0.44 * RAD_TO_LUT;
        let phIdx = (y * 0.72 + t * 5.2) * RAD_TO_LUT;
        const buzz = Math.sin(y * 2.15 + t * 44) * rfBeatAmt * 7;
        for (let x = 0; x < W; x++) {
          bwLuma[row + x] += SIN_LUT[(phIdx | 0) & SIN_MASK] * beatAmp + buzz;
          phIdx += beatStepBw;
        }
      }
    }

    // Stage D: Dense Silver / RF Grain ("granito" — dominant authentic texture) + Contrast, 7.5 IRE Setup & Vignette
    const cW = this.bwCoarseW;
    const cH = this.bwCoarseH;
    const bwCoarse = this.bwCoarse;
    let xsG = this.seed | 0 || 42424;
    const invUG = 2.3283064365386963e-10;
    if (coarseAmt > 0.01) {
      const cLen = cW * cH;
      for (let i = 0; i < cLen; i++) {
        xsG ^= xsG << 13; xsG ^= xsG >>> 17; xsG ^= xsG << 5;
        const r1 = (xsG >>> 0) * invUG;
        xsG ^= xsG << 13; xsG ^= xsG >>> 17; xsG ^= xsG << 5;
        const r2 = (xsG >>> 0) * invUG;
        xsG ^= xsG << 13; xsG ^= xsG >>> 17; xsG ^= xsG << 5;
        const r3 = (xsG >>> 0) * invUG;
        bwCoarse[i] = (r1 + r2 + r3 - 1.5) * 0.92;
      }
      for (let cy = 0; cy < cH; cy++) {
        const ro = cy * cW;
        let prev = 0;
        for (let cx = 0; cx < cW; cx++) {
          const v = bwCoarse[ro + cx] * 0.72 + prev * 0.28;
          bwCoarse[ro + cx] = v;
          prev = v;
        }
      }
    }

    bwGrainRow.fill(0);
    const floor = fade * 108;
    const scale = 1 - fade * 0.42;
    const softClip = era === 1 ? 0.26 : 0.16;
    const gAmp = grainAmt * 50;
    const cgAmp = coarseAmt * 56;
    let avgSum = 0;

    const inv255 = 0.00392157;
    const vigK = vigAmt * 0.42;
    const hasCg = cgAmp > 0;
    const hasFg = gAmp > 0;
    for (let y = 0; y < H; y++) {
      const row = y * W;
      const ny = (y + 0.5) * invHalfH - 1;
      const ny2 = ny * ny;
      const cy0 = y >> 1;
      const oddY = (y & 1) !== 0;
      const cRowBase = cy0 * cW;
      let prevG = 0;

      for (let x = 0; x < W; x++) {
        let v = (bwLuma[row + x] - 128) * contrast + 128;
        v *= flicker;
        if (v > 205) {
          const ex = v - 205;
          v = 205 + ex / (1 + ex * softClip * 0.025);
        }
        if (v < 0) v = 0;
        v = floor + v * scale;

        if (vigAmt > 0) {
          const nx = (x + 0.5) * invHalfW - 1;
          const vf = 1 - vigK * (nx * nx + ny2);
          v *= vf < 0.22 ? 0.22 : vf;
        }

        avgSum += v;
        const norm = v * inv255;
        const dMid = norm - 0.46;
        let midW = 1.0 - dMid * dMid * 1.7;
        if (midW < 0.26) midW = 0.26;

        // Coarse heavy grain clumps ("granito grueso") via fast bitshift bilinear lookup
        if (hasCg) {
          const cIdx = cRowBase + (x >> 1);
          const c00 = bwCoarse[cIdx];
          let coarse: number;
          if ((x & 1) === 0) {
            coarse = oddY ? (c00 + bwCoarse[cIdx + cW]) * 0.5 : c00;
          } else {
            const top = (c00 + bwCoarse[cIdx + 1]) * 0.5;
            coarse = oddY ? (top + (bwCoarse[cIdx + cW] + bwCoarse[cIdx + cW + 1]) * 0.5) * 0.5 : top;
          }
          v += coarse * cgAmp * midW;
        }

        // Fine 2D correlated silver/RF grain ("granito") using inlined Xorshift32
        if (hasFg) {
          xsG ^= xsG << 13; xsG ^= xsG >>> 17; xsG ^= xsG << 5;
          const r1 = (xsG >>> 0) * invUG;
          xsG ^= xsG << 13; xsG ^= xsG >>> 17; xsG ^= xsG << 5;
          const r2 = (xsG >>> 0) * invUG;
          const raw = (r1 + r2 - 1) * 1.28;
          const clump = raw * 0.58 + prevG * 0.24 + bwGrainRow[x] * 0.18;
          prevG = clump;
          bwGrainRow[x] = clump;
          v += clump * gAmp * midW;
        }

        bwLuma[row + x] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
    this.seed = xsG;

    // Track average luma for CRT HV Regulation Sag (anode voltage drop under high beam current)
    const frameNorm = Math.min(1, Math.max(0, avgSum / Math.max(1, total * 255)));
    this.hvSagState = this.hvSagState * 0.72 + frameNorm * 0.28;
    this.bwHvSagVal = this.hvSagState * hvSagAmt * 0.075;

    // Stage E: Vertical film scratches (subtle kinescope/print wear)
    if (scratchAmt > 0.02) {
      const maxActive = Math.max(1, Math.min(10, Math.round(scratchAmt * 6)));
      for (let sIdx = 0; sIdx < maxActive; sIdx++) {
        const sc = this.scratches[sIdx];
        if (!sc.active || sc.life <= 0) {
          if (this.rnd() < 0.055 * scratchAmt + 0.015) {
            sc.active = true;
            sc.x = 0.04 + this.rnd() * 0.92;
            sc.vx = (this.rnd() - 0.5) * 0.0032;
            sc.life = 12 + ((this.rnd() * 70) | 0);
            sc.dark = this.rnd() < 0.7;
            sc.alpha = (0.14 + this.rnd() * 0.36) * scratchAmt;
            sc.w = this.rnd() < 0.22 ? 2 : 1;
            sc.phase = this.rnd() * 6.28;
            sc.chatter = this.rnd() < 0.28;
          }
          continue;
        }
        sc.x += sc.vx + (this.rnd() - 0.5) * 0.0012;
        sc.life--;
        if (sc.x < 0.01 || sc.x > 0.99) {
          sc.active = false;
          continue;
        }
        const baseX = Math.round(sc.x * (W - 1));
        const target = sc.dark ? 14 : 244;
        const fullHeight = this.rnd() < 0.65;
        const yStart = fullHeight ? 0 : (this.rnd() * H * 0.5) | 0;
        const yEnd = fullHeight ? H : Math.min(H, yStart + ((H * (0.2 + this.rnd() * 0.55)) | 0));
        for (let y = yStart; y < yEnd; y++) {
          if (sc.chatter && ((y >> 2) & 1) === 1 && this.rnd() < 0.65) continue;
          if (this.rnd() < 0.07) continue;
          const jx = baseX + Math.round(Math.sin(y * 0.035 + sc.phase) * 0.8);
          if (jx < 0 || jx >= W) continue;
          const idx = y * W + jx;
          bwLuma[idx] = bwLuma[idx] * (1 - sc.alpha) + target * sc.alpha;
          if (sc.w > 1 && jx + 1 < W) {
            const a2 = sc.alpha * 0.45;
            bwLuma[idx + 1] = bwLuma[idx + 1] * (1 - a2) + target * a2;
          }
        }
      }
    }

    // Stage F: Rare, Truly Irregular Asymmetric Film Stains ("manchas raras, nada de círculos perfectos")
    if (bigSpotsAmt > 0.04) {
      // Sparse probability: mostly 0–2 irregular smudges per frame, occasional giant ragged blotch
      const triggerChance = 0.28 * bigSpotsAmt + (bigSpotsAmt > 0.7 ? 0.25 : 0);
      if (this.rnd() < triggerChance) {
        const stainCount = 1 + ((this.rnd() * (1 + bigSpotsAmt * 2.5)) | 0);
        for (let s = 0; s < stainCount; s++) {
          const isGiant = this.rnd() < 0.28 * bigSpotsAmt;
          const isDark = this.rnd() < 0.68;
          const rad = (isGiant ? 3.5 + this.rnd() * 6.5 : 1.4 + this.rnd() * 2.4) * Math.max(0.8, scaleX);
          const cx = 6 + this.rnd() * (W - 12);
          const cy = 6 + this.rnd() * (H - 12);
          const ax = rad * (0.55 + this.rnd() * 1.1);
          const ay = rad * (0.45 + this.rnd() * 1.0);
          const skew = (this.rnd() - 0.5) * 0.9;
          const coreVal = isDark ? 12 + this.rnd() * 28 : 220 + this.rnd() * 30;
          const baseAlpha = (0.35 + this.rnd() * 0.48) * Math.min(1, 0.35 + bigSpotsAmt * 0.75);

          const x0 = Math.max(0, Math.floor(cx - ax * 1.6));
          const x1 = Math.min(W - 1, Math.ceil(cx + ax * 1.6));
          const y0 = Math.max(0, Math.floor(cy - ay * 1.6));
          const y1 = Math.min(H - 1, Math.ceil(cy + ay * 1.6));
          const invAx = 1 / Math.max(0.6, ax);
          const invAy = 1 / Math.max(0.6, ay);
          const phaseSeed = (frameIdx * 73 + s * 139) | 0;

          for (let py = y0; py <= y1; py++) {
            const dy = (py - cy) * invAy;
            const row = py * W;
            for (let px = x0; px <= x1; px++) {
              const dx = ((px - cx) + (py - cy) * skew) * invAx;
              // Irregular fractal-like integer hash warps the boundary so it NEVER looks circular
              let h = Math.imul((px + phaseSeed) ^ (py * 374761393), 668265263);
              h = Math.imul(h ^ (h >>> 13), 1274126177);
              const n = ((h ^ (h >>> 16)) & 255) / 255;
              const warped = Math.abs(dx) * 0.68 + Math.abs(dy) * 0.68 + (dx * dx + dy * dy) * 0.35 + (n - 0.45) * 0.72;
              if (warped < 1.05) {
                const soft = warped < 0.45 ? 1 : (1.05 - warped) / 0.6;
                const w = baseAlpha * soft * (0.65 + 0.35 * n);
                const idx = row + px;
                bwLuma[idx] = bwLuma[idx] * (1 - w) + coreVal * w;
              }
            }
          }
        }
      }
    }

    // Stage G: Output Phosphor / Film Stock Tone (#DCE6F2 for authentic P4 CRT phosphor)
    let tR = 1.0;
    let tG = 1.0;
    let tB = 1.0;
    if (tint === 1) {
      // P4 Monochrome CRT Phosphor (#DCE6F2 = 220/255, 230/255, 242/255 -> 0.909, 0.950, 1.000)
      tR = 0.909;
      tG = 0.95;
      tB = 1.0;
    } else if (tint === 2) {
      // Warm Archive
      tR = 1.05;
      tG = 1.01;
      tB = 0.91;
    } else if (tint === 3) {
      // Sepia Print
      tR = 1.1;
      tG = 0.98;
      tB = 0.81;
    }

    for (let p = 0; p < total; p++) {
      const v = bwLuma[p];
      const o = p * 4;
      buf[o] = v * tR;
      buf[o + 1] = v * tG;
      buf[o + 2] = v * tB;
      buf[o + 3] = 255;
    }
  }
}

function eventsRefHasActive(evs: TimelineEvent[], t: number): boolean {
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    if (t >= e.start && (e.len <= 0 || t < e.start + e.len)) return true;
  }
  return false;
}
