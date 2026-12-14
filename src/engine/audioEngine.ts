import type { ParamMap, TimelineEvent } from './presets';

const ss = (x: number): number => {
  const c = x < 0 ? 0 : x > 1 ? 1 : x;
  return c * c * (3 - 2 * c);
};

export function makeSatCurve(k: number): Float32Array<ArrayBuffer> {
  const n = 256;
  const c = new Float32Array(new ArrayBuffer(n * 4));
  const th = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    c[i] = Math.tanh(x * k) / th;
  }
  return c;
}

export function makeNoiseBuf(ctx: BaseAudioContext): AudioBuffer {
  const len = ctx.sampleRate * 2;
  const b = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = b.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.85 * b0 + 0.15 * w;
    b1 = 0.6 * b1 + 0.4 * w;
    d[i] = (w * 0.55 + b0 * 0.3 + b1 * 0.15) * 0.5;
  }
  return b;
}

export interface AudioFxState {
  sp: number;
  mf: number;
  wb: number;
  act: boolean;
  c: number;
  f: number;
  hiss: number;
  hum: number;
  sat: number;
}

export function computeAudioFx(
  t: number,
  A: ParamMap,
  evs: TimelineEvent[],
  evalParam: (key: string, time: number) => number,
  audioOn: boolean,
  bypass: boolean,
  eqOn: boolean
): AudioFxState {
  const ao = audioOn && !bypass;
  let sp = 1;
  let mf = 0;
  let wb = 0;
  let act = false;

  for (const e of evs) {
    if (e.type !== 'audio') continue;
    const u = t - e.start;
    const rp = evalParam(`e${e.id}.ramp`, t) || 0.6;
    const r = evalParam(`e${e.id}.rate`, t);
    const L = e.len;
    const lag = L > 0 ? (1 - r) * L : 0;
    const Wc = Math.max(1.5, 4 * Math.abs(lag));
    if (u < 0 || (L > 0 && u > L + rp + Wc)) continue;
    act = true;
    let env = ss(u / rp);
    if (L > 0) env *= 1 - ss((u - L) / rp);
    sp *= 1 + (r - 1) * env;
    mf = Math.max(mf, evalParam(`e${e.id}.muf`, t) * env);
    wb = Math.max(wb, evalParam(`e${e.id}.wob`, t) * env);
    if (L > 0) {
      const x = (u - (L + rp)) / Wc;
      if (x > 0 && x < 1) {
        sp *= 1 + ((2 * lag) / Wc) * Math.pow(Math.sin(Math.PI * x), 2);
      }
    }
  }

  const wowC =
    (ao ? A.awow : 0) *
    35 *
    (Math.sin(6.2832 * 0.73 * t) * 0.7 + Math.sin(6.2832 * 5.8 * t + 0.4) * 0.35);
  const glitchC = wb * 100 * (Math.sin(6.2832 * 5.3 * t) * 0.7 + Math.sin(6.2832 * 1.9 * t + 1) * 0.5);
  const totMuf = Math.min(1, Math.max(mf, ao ? A.amuf : 0) + (eqOn ? 0.35 : 0));
  const freq = Math.min(eqOn ? 5500 : 22000, 22000 * Math.pow(0.022, totMuf));

  const rfHiss = ao && (A.rfOn || 0) >= 0.5 ? (A.rfNoise || 0) * 0.35 : 0;
  const rfHum = ao && (A.rfOn || 0) >= 0.5 ? Math.abs(A.rfTune || 0) * 0.28 : 0;

  return {
    sp,
    mf,
    wb,
    act,
    c: glitchC + wowC,
    f: freq,
    hiss: ao ? Math.min(1, A.ahiss + rfHiss) : 0,
    hum: ao ? Math.min(1, A.ahum + rfHum) : 0,
    sat: ao ? A.asat : 0,
  };
}

export class AudioEngine {
  private actx: AudioContext | null = null;
  private afh!: BiquadFilterNode;
  private afl!: BiquadFilterNode;
  private shaper!: WaveShaperNode;
  private mg!: GainNode;
  private comp!: DynamicsCompressorNode;
  public dst: MediaStreamAudioDestinationNode | null = null;
  public abuf: AudioBuffer | null = null;
  private asrc: AudioBufferSourceNode | null = null;
  private hissSrc: AudioBufferSourceNode | null = null;
  private hissG: GainNode | null = null;
  private humOsc: OscillatorNode | null = null;
  private humG: GainNode | null = null;
  private apos = 0;
  private lastVidT = 0;
  private lastAsat = -1;
  private muted = false;

  public ensure(vid: HTMLVideoElement) {
    if (this.actx) {
      this.actx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const actx = new AC();
      this.actx = actx;
      const s = actx.createMediaElementSource(vid);
      this.afh = actx.createBiquadFilter();
      this.afh.type = 'highpass';
      this.afh.frequency.value = 32;
      this.afh.Q.value = 0.55;

      this.afl = actx.createBiquadFilter();
      this.afl.type = 'lowpass';
      this.afl.frequency.value = 22000;

      this.shaper = actx.createWaveShaper();
      this.shaper.oversample = '2x';

      this.mg = actx.createGain();
      this.mg.gain.value = this.muted ? 0 : 1.04;

      this.comp = actx.createDynamicsCompressor();
      this.comp.threshold.value = -18;
      this.comp.knee.value = 14;
      this.comp.ratio.value = 2;
      this.comp.attack.value = 0.012;
      this.comp.release.value = 0.22;

      this.dst = actx.createMediaStreamDestination();
      s.connect(this.afh);
      this.afh.connect(this.afl);
      this.afl.connect(this.shaper);
      this.shaper.connect(this.mg);
      this.mg.connect(this.comp);
      this.comp.connect(this.dst);
      this.comp.connect(actx.destination);

      this.hissSrc = actx.createBufferSource();
      this.hissSrc.buffer = makeNoiseBuf(actx);
      this.hissSrc.loop = true;
      const hf = actx.createBiquadFilter();
      hf.type = 'bandpass';
      hf.frequency.value = 2600;
      hf.Q.value = 0.45;
      this.hissG = actx.createGain();
      this.hissG.gain.value = 0;
      this.hissSrc.connect(hf);
      hf.connect(this.hissG);
      this.hissG.connect(this.mg);
      this.hissSrc.start();

      this.humOsc = actx.createOscillator();
      this.humOsc.type = 'sawtooth';
      this.humOsc.frequency.value = 60;
      const humF = actx.createBiquadFilter();
      humF.type = 'lowpass';
      humF.frequency.value = 220;
      this.humG = actx.createGain();
      this.humG.gain.value = 0;
      this.humOsc.connect(humF);
      humF.connect(this.humG);
      this.humG.connect(this.mg);
      this.humOsc.start();

      actx.resume().catch(() => {});
    } catch {
      this.actx = null;
    }
  }

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.mg) this.mg.gain.value = m ? 0 : 1.04;
  }

  public async decodeFile(file: File, maxBytes = 512 * 1024 * 1024): Promise<boolean> {
    if (file.size > maxBytes) {
      this.abuf = null;
      return false;
    }
    try {
      const buf = await file.arrayBuffer();
      const ctx =
        this.actx ||
        (typeof OfflineAudioContext !== 'undefined' ? new OfflineAudioContext(1, 1, 48000) : null);
      if (!ctx) {
        this.abuf = null;
        return false;
      }
      this.abuf = await ctx.decodeAudioData(buf);
      return true;
    } catch {
      this.abuf = null;
      return false;
    }
  }

  public stop() {
    try {
      this.asrc?.stop();
    } catch {
      // ignore
    }
    this.asrc = null;
  }

  private start(off: number) {
    if (!this.abuf || !this.actx) return;
    this.stop();
    const src = this.actx.createBufferSource();
    src.buffer = this.abuf;
    src.connect(this.afh);
    src.start(0, Math.max(0, Math.min(off, this.abuf.duration - 0.01)));
    this.asrc = src;
    this.apos = off;
  }

  public tick(
    vid: HTMLVideoElement,
    mode: string,
    t: number,
    dt: number,
    fx: AudioFxState,
    xbusy: boolean
  ) {
    if (!this.actx) return;
    const playingVid = mode === 'video' && !vid.paused;
    if (this.shaper && Math.abs(fx.sat - this.lastAsat) > 0.01) {
      this.lastAsat = fx.sat;
      this.shaper.curve = fx.sat > 0.02 ? makeSatCurve(1 + fx.sat * 6) : null;
    }
    if (this.hissG) {
      this.hissG.gain.setTargetAtTime(playingVid ? fx.hiss * 0.09 : 0, this.actx.currentTime, 0.04);
    }
    if (this.humG) {
      this.humG.gain.setTargetAtTime(playingVid ? fx.hum * 0.045 : 0, this.actx.currentTime, 0.04);
    }
    if (mode !== 'video') {
      this.stop();
      return;
    }
    if (this.abuf) {
      if (!vid.paused && !this.asrc) this.start(vid.currentTime);
      if (vid.paused && this.asrc) this.stop();
    }
    this.afl.frequency.setTargetAtTime(fx.f, this.actx.currentTime, 0.03);
    if (this.asrc) {
      this.asrc.playbackRate.setTargetAtTime(fx.sp, this.actx.currentTime, 0.03);
      this.asrc.detune.setTargetAtTime(fx.c, this.actx.currentTime, 0.02);
      this.apos += dt * fx.sp * Math.pow(2, fx.c / 1200);
      const jumpedBack = vid.currentTime < this.lastVidT - 0.5;
      if (jumpedBack || Math.abs(this.apos - vid.currentTime) > (fx.act ? 2.5 : 0.3)) {
        this.start(vid.currentTime);
      }
    }
    this.lastVidT = vid.currentTime;
    if (!xbusy && vid.playbackRate !== 1) vid.playbackRate = 1;
  }

  public async renderOffline(
    plan: number[],
    fps: number,
    getFx: (t: number) => AudioFxState,
    directClean = false
  ): Promise<AudioBuffer> {
    const abuf = this.abuf!;
    const sr = 48000;
    const n = Math.ceil((plan.length / fps) * sr);
    if (directClean && abuf.sampleRate === sr) {
      return abuf;
    }
    const oc2 = new OfflineAudioContext(2, n, sr);
    const src = oc2.createBufferSource();
    src.buffer = abuf;

    if (directClean) {
      src.connect(oc2.destination);
      src.start(0, plan[0] || 0);
      return oc2.startRendering();
    }

    const hp = oc2.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 32;
    hp.Q.value = 0.55;
    const f = oc2.createBiquadFilter();
    f.type = 'lowpass';
    const sh = oc2.createWaveShaper();
    sh.oversample = '2x';
    const fx0 = getFx(plan[0]);
    if (fx0.sat > 0.02) sh.curve = makeSatCurve(1 + fx0.sat * 6);
    const comp2 = oc2.createDynamicsCompressor();
    comp2.threshold.value = -18;
    comp2.knee.value = 14;
    comp2.ratio.value = 2;
    comp2.attack.value = 0.012;
    comp2.release.value = 0.22;

    src.connect(hp);
    hp.connect(f);
    f.connect(sh);
    sh.connect(comp2);
    comp2.connect(oc2.destination);

    const hs = oc2.createBufferSource();
    hs.buffer = makeNoiseBuf(oc2);
    hs.loop = true;
    const hsf = oc2.createBiquadFilter();
    hsf.type = 'bandpass';
    hsf.frequency.value = 2600;
    hsf.Q.value = 0.45;
    const hsg = oc2.createGain();
    hs.connect(hsf);
    hsf.connect(hsg);
    hsg.connect(comp2);
    hs.start(0);

    const ho = oc2.createOscillator();
    ho.type = 'sawtooth';
    ho.frequency.value = 60;
    const hof = oc2.createBiquadFilter();
    hof.type = 'lowpass';
    hof.frequency.value = 220;
    const hog = oc2.createGain();
    ho.connect(hof);
    hof.connect(hog);
    hog.connect(comp2);
    ho.start(0);

    // Step automation at ~10Hz instead of per-frame (cuts OfflineAudioContext graph overhead ~5x)
    const step = Math.max(1, Math.round(fps / 10));
    for (let i = 0; i < plan.length; i += step) {
      const o = i / fps;
      const fx = getFx(plan[i]);
      if (i === 0) {
        src.playbackRate.setValueAtTime(fx.sp, 0);
        src.detune.setValueAtTime(fx.c, 0);
        f.frequency.setValueAtTime(fx.f, 0);
        hsg.gain.setValueAtTime(fx.hiss * 0.09, 0);
        hog.gain.setValueAtTime(fx.hum * 0.045, 0);
      } else {
        src.playbackRate.linearRampToValueAtTime(fx.sp, o);
        src.detune.linearRampToValueAtTime(fx.c, o);
        f.frequency.linearRampToValueAtTime(fx.f, o);
        hsg.gain.linearRampToValueAtTime(fx.hiss * 0.09, o);
        hog.gain.linearRampToValueAtTime(fx.hum * 0.045, o);
      }
    }
    src.start(0, plan[0] || 0);
    return oc2.startRendering();
  }
}
