import type { ParamMap, TimelineEvent } from './presets';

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
  private seed = 1;

  // Pre-allocated scanline buffers (resized only when dw/dh change)
  private Y = new Float32Array(0);
  private I = new Float32Array(0);
  private Q = new Float32Array(0);
  private T = new Float32Array(0);
  private gY = new Float32Array(0);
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

  private readonly RKN = 8;
  private readonly RK = new Float32Array(9);
  private rkP = 0;
  private readonly cos3 = new Float32Array([1, -0.5, -0.5]);
  private readonly sin3 = new Float32Array([0, 0.8660254, -0.8660254]);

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
    this.prevSd = new Uint8ClampedArray(w * h * 4);
    this.hasPrevSd = false;

    const len = w + 4;
    this.Y = new Float32Array(len);
    this.I = new Float32Array(len);
    this.Q = new Float32Array(len);
    this.T = new Float32Array(len);
    this.gY = new Float32Array(len);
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

    this.liqBuf = new Float32Array(h);
    this.sbLxPool = [];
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
    const sx = W / 320;
    const tp = ntscOn ? Math.round(A.tape) || 0 : 0;
    const per = Math.max(3, 6 * sx);
    const gen = ntscOn ? A.gen : 0;
    const gMul = 1 + gen * 0.45;
    const tpSm = tp === 0 ? 0 : tp === 1 ? 0.12 : tp === 2 ? 0.25 : 0.45;
    const sm = Math.min(0.95, (ntscOn ? A.lsmear * gMul : 0) * 0.7 + tpSm);
    const tpClp = tp === 0 ? 0 : tp === 1 ? 1 : tp === 2 ? 2 : 4;
    const R = ntscOn ? Math.round((A.clp * gMul + tpClp) * sx) : 0;
    const sig = glitchOn ? A.sig : 1;
    const snowP = (ntscOn ? A.snow * (1 + gen * 0.6) : 0) + (1 - sig) * 0.3;
    const kill = sig < 0.4 ? Math.min(1, (0.4 - sig) / 0.2) : 0;
    const hsR = ntscOn ? Math.round((A.hs * H) / 240) : 0;
    const whR = ntscOn ? Math.round(A.hswh * H) : 0;
    const trR = ntscOn ? Math.round((A.tnh * H) / 240) : 0;
    const yb1 = H - hsR;
    const yb0 = yb1 - trR;
    const brw = Math.max(0.001, A.tnsm * trR * 0.6);
    const hd = (this.rnd() - 0.5) * 360;
    const ilace = Math.round(A.interlace) || 0;
    const fOdd = frameIdx & 1;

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
    const liq = this.liqBuf;
    if (hasLiq) {
      let v = 0;
      for (let y = 0; y < H; y++) {
        v = (v + (this.rnd() - 0.5) * 0.9) * 0.93;
        liq[y] = v;
      }
    }

    let zc = 1;
    let zsn = 0;
    if (z) {
      const a = (z.tint * Math.PI) / 180;
      zc = Math.cos(a);
      zsn = Math.sin(a);
    }

    let ge = 0;
    const Y = this.Y, I = this.I, Q = this.Q, T = this.T;
    const gY = this.gY, vY = this.vY, vI = this.vI, vQ = this.vQ;
    const pI = this.pI, pQ = this.pQ, N2 = this.N2;
    const cSig = this.cSig, pComp = this.pComp, mI = this.mI, mQ = this.mQ;
    const tI = this.tI, tQ = this.tQ;
    const cos3 = this.cos3, sin3 = this.sin3;
    const buf = this.buf, prevSd = this.prevSd;
    const hasVH = VH.length > 0;
    const hasLN = LN.length > 0;
    const hasSB = SB.length > 0;
    const hasTB = tb.length > 0;

    for (let y = 0; y < H; y++) {
      let sy = y;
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
        xo += Math.sin(y * 0.09 + t * 3) * (A.edge * (1 + gen * 0.5)) * sx * 0.4;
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
        if (A.comp > 0) {
          const cm = A.comp;
          const cb = y > 0 ? A.comb : 0;
          const ps = ((y & 1) ^ fOdd) !== 0 ? -1 : 1;
          for (let x = 0; x < W; x++) {
            const k = x % 3;
            cSig[x] = Y[x] + ps * (I[x] * cos3[k] + Q[x] * sin3[k]);
          }
          for (let x = 0; x < W; x++) {
            const xm = x > 0 ? x - 1 : 0;
            const xp = x + 1 < W ? x + 1 : W - 1;
            const k = x % 3;
            const y1 = (cSig[xm] + cSig[x] + cSig[xp]) / 3;
            const y2 = (cSig[x] + pComp[x]) * 0.5;
            T[x] = y1 * (1 - cb) + y2 * cb;
            const cs1 = cSig[x];
            const cs2 = (cSig[x] - pComp[x]) * 0.5;
            const cs = cs1 * (1 - cb) + cs2 * cb;
            mI[x] = 2 * ps * cs * cos3[k];
            mQ[x] = 2 * ps * cs * sin3[k];
          }
          for (let x = 1; x < W - 1; x++) {
            Y[x] = Y[x] * (1 - cm) + T[x] * cm;
            I[x] = I[x] * (1 - cm) + ((mI[x - 1] + mI[x] + mI[x + 1]) / 3) * cm;
            Q[x] = Q[x] * (1 - cm) + ((mQ[x - 1] + mQ[x] + mQ[x + 1]) / 3) * cm;
          }
          pComp.set(cSig.subarray(0, W));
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
        if (A.ghost !== 0) {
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
          const gh = A.ghost * 0.6;
          for (let x = d; x < W; x++) Y[x] += gh * gs[x - d];
        }

        if (A.fleck > 0 && this.rnd() < A.fleck * 0.2 * (1 + gen * 0.4)) {
          const x0 = (this.rnd() * W) | 0;
          const len = 8 + ((this.rnd() * 40) | 0);
          const end = Math.min(W, x0 + len);
          for (let x = x0; x < end; x++) Y[x] += 150 * (1 - (x - x0) / len);
        }

        const cd = Math.round(A.cdx * sx);
        pI[0] = pQ[0] = 0;
        for (let x = 0; x < W; x++) {
          pI[x + 1] = pI[x] + I[x];
          pQ[x + 1] = pQ[x] + Q[x];
        }
        for (let x = 0; x < W; x++) {
          let c = x - cd;
          if (c < 0) c = 0;
          else if (c >= W) c = W - 1;
          const lo = c - R < 0 ? 0 : c - R;
          const hi = c + R >= W ? W - 1 : c + R;
          const k = hi - lo + 1;
          tI[x] = (pI[hi + 1] - pI[lo]) / k;
          tQ[x] = (pQ[hi + 1] - pQ[lo]) / k;
        }
        const cbl = Math.min(0.94, A.cbleed * 0.75 + gen * 0.12);
        if (cbl > 0) {
          const a = 1 - cbl;
          for (let x = 1; x < W; x++) {
            tI[x] = tI[x - 1] + (tI[x] - tI[x - 1]) * a;
            tQ[x] = tQ[x - 1] + (tQ[x] - tQ[x - 1]) * a;
          }
        }

        const ang = ((A.cph + (this.rnd() - 0.5) * A.cphn * (1 + gen * 0.5) * 40) * Math.PI) / 180;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const loss = this.rnd() < A.closs * (1 + gen * 0.7);
        const cs = A.csat;
        const vb = A.vblend;
        const v2Blend = vb * 0.5;
        for (let x = 0; x < W; x++) {
          if (loss) {
            I[x] = 0;
            Q[x] = 0;
          } else {
            const a = tI[x] * cs;
            const b = tQ[x] * cs;
            I[x] = a * ca - b * sa;
            Q[x] = a * sa + b * ca;
          }
          if (vb > 0 && y > 0) {
            I[x] = I[x] * (1 - v2Blend) + vI[x] * v2Blend;
            Q[x] = Q[x] * (1 - v2Blend) + vQ[x] * v2Blend;
          }
        }

        let v1 = 0, v2 = 0, v3 = 0;
        const ln = A.lnoise * gMul * 40 * ng;
        const cn = A.cnoise * gMul * 30 * ng;
        if (ln > 0 || cn > 0) {
          for (let x = 0; x < W; x++) {
            v1 = v1 * 0.6 + (this.rnd() - 0.5) * 0.8;
            v2 = v2 * 0.8 + (this.rnd() - 0.5) * 0.6;
            v3 = v3 * 0.8 + (this.rnd() - 0.5) * 0.6;
            Y[x] += v1 * ln;
            I[x] += v2 * cn;
            Q[x] += v3 * cn;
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
          const ph = y * 0.92 + t * 26;
          for (let x = 0; x < W; x++) Y[x] += Math.sin(x * 0.38 + ph) * rf;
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
        for (let x = 0; x < W; x++) {
          if (this.rnd() < sp) Y[x] = this.rnd() * 255;
        }
      }
      if (glitchOn && sig < 0.4) {
        const sgScale = (0.4 - sig) * 220;
        for (let x = 0; x < W; x++) Y[x] += (this.rnd() - 0.5) * sgScale;
      }

      const blank = glitchOn && ((A.bars > 0 && y >= H * (1 - A.bars)) || (A.barsT > 0 && y < H * A.barsT));
      const o = y * W * 4;
      if (blank) {
        for (let x = 0; x < W; x++) {
          const k = o + x * 4;
          buf[k] = 0;
          buf[k + 1] = 0;
          buf[k + 2] = 0;
          buf[k + 3] = 255;
        }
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

      vY.set(Y.subarray(0, W));
      vI.set(I.subarray(0, W));
      vQ.set(Q.subarray(0, W));
    }

    if (ilace === 2) {
      prevSd.set(sd);
      this.hasPrevSd = true;
    }
    this.lastGE = ge / H;
    return buf;
  }
}
