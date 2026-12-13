export type SelectControlDef = [key: string, label: string, options: string[], defaultValue: number];
export type RangeControlDef = [
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  defaultValue: number
];
export type ControlDef = SelectControlDef | RangeControlDef;

export type SectionDef = [
  title: string,
  keyframable: 0 | 1,
  flagKey: string | null,
  items: ControlDef[]
];

export type EventType = 'track' | 'scan' | 'vhold' | 'hhold' | 'audio';

export interface TimelineEvent {
  id: number;
  type: EventType;
  start: number;
  len: number;
  n: number;
}

export interface Keyframe {
  t: number;
  v: number;
}

export type KeyframeMap = Record<string, Keyframe[]>;
export type ParamMap = Record<string, number>;

export const SEC: SectionDef[] = [
  [
    'Crop & Downscale',
    0,
    null,
    [
      ['crop', 'Crop', ['Original', '4:3', '1:1', '16:9', '3:4'], 1],
      ['dh', 'Downscale height', 60, 480, 1, 240],
      ['samp', 'Sampling', ['Chunky', 'Smooth'], 0],
      ['interlace', 'Interlace', ['Off (240p)', 'Field flicker', '480i Combed'], 0],
    ],
  ],
  [
    'NTSC (VHS)',
    1,
    'ntscOn',
    [
      ['tape', 'Tape speed', ['Off', 'SP', 'LP', 'EP'], 3],
      ['gen', 'Dub generation loss', 0, 4, 0.1, 0],
      ['comp', 'Composite (dot crawl)', 0, 1, 0.01, 0.25],
      ['comb', 'Comb filter (2D)', 0, 1, 0.01, 0.4],
      ['lsmear', 'Luma smear', 0, 1, 0.01, 0.25],
      ['clp', 'Chroma low-pass', 0, 12, 1, 4],
      ['cbleed', 'Chroma bleed (right)', 0, 1, 0.01, 0.25],
      ['csat', 'Chroma saturation', 0, 2, 0.05, 1.05],
      ['cdx', 'Chroma delay H', -8, 8, 1, 2],
      ['cph', 'Chroma phase error', -180, 180, 1, 0],
      ['cphn', 'Chroma phase noise', 0, 1, 0.01, 0.1],
      ['lnoise', 'Luma noise', 0, 1, 0.01, 0.12],
      ['cnoise', 'Chroma noise', 0, 1, 0.01, 0.15],
      ['snow', 'Snow', 0, 0.05, 0.001, 0.004],
      ['fleck', 'Tape flecks', 0, 1, 0.01, 0.15],
      ['ring', 'Ringing (right)', 0, 1, 0.01, 0.25],
      ['sharp', 'Sharpen (right)', 0, 1, 0.01, 0.3],
      ['tsat', 'Highlight compress', 0, 1, 0.01, 0.2],
      ['bstreak', 'Dark highlight tails', 0, 1, 0.01, 0],
      ['ghost', 'Ghost (− dark, + light)', -1, 1, 0.01, 0],
      ['gdel', 'Ghost delay', 1, 40, 1, 12],
      ['gblur', 'Ghost blur (horizontal)', 0, 40, 1, 0],
      ['edge', 'Edge wave', 0, 1.5, 0.05, 0.12],
      ['closs', 'Chroma loss', 0, 0.1, 0.001, 0.01],
      ['vblend', 'Vert. blend chroma', 0, 1, 0.05, 1],
      ['hs', 'Head switching height (240 = full)', 0, 240, 1, 6],
      ['hss', 'Head switching: snow', 0, 1, 0.01, 0.3],
      ['hsa', 'Head switching: snow anisotropy', 0, 1, 0.01, 0.5],
      ['hsw', 'Head switching wave (0 = off)', 0, 3, 0.01, 1],
      ['hsx', 'Head switching wave shift', -1, 1, 0.01, 0],
      ['hswh', 'Head switching wave height', 0, 1, 0.005, 0.025],
      ['tnh', 'Track noise: height', 0, 120, 1, 12],
      ['tnw', 'Track noise: wave', 0, 50, 0.5, 5],
      ['tns', 'Track noise: snow', 0, 1, 0.01, 0.15],
      ['tna', 'Track noise: snow anisotropy', 0, 1, 0.01, 0.5],
      ['tni', 'Track noise: intensity', 0, 1, 0.01, 0.25],
      ['tnsm', 'Track noise: edge smooth', 0, 1, 0.01, 0.5],
    ],
  ],
  [
    'Glitch (receiver + VCR)',
    1,
    'glitchOn',
    [
      ['sig', 'Signal strength', 0, 1, 0.01, 1],
      ['bri', 'Brightness', 0.5, 3, 0.05, 1],
      ['hum', 'Hum', 0, 1, 0.01, 0],
      ['rfint', 'RF herringbone', 0, 1, 0.01, 0],
      ['jit', 'Time-base jitter', 0, 1, 0.01, 0],
      ['pause', 'VCR Pause noise', 0, 1, 0.01, 0],
      ['crk', 'Tape crinkle', 0, 1, 0.01, 0],
      ['clog', 'Head clog', 0, 1, 0.01, 0],
      ['drop', 'Dropouts', 0, 1, 0.01, 0],
      ['dcomp', 'Dropout comp.', 0, 1, 1, 0],
      ['over', 'Luma overload', 0, 1, 0.01, 0],
      ['tear', 'Block tear', 0, 1, 0.01, 0],
      ['blue', 'Blue no-signal', 0, 1, 0.01, 0],
      ['bars', 'Black bars bottom', 0, 0.2, 0.005, 0.03],
      ['barsT', 'Black bars top', 0, 0.2, 0.005, 0.015],
      ['stutter', 'Freeze / stutter', 0, 1, 0.01, 0],
      ['hue', 'Hue shift', -180, 180, 1, 0],
      ['hueLink', 'Hue ↔ glitch', 0, 1, 0.01, 0.6],
      ['osdOn', 'OSD show', 0, 1, 1, 0],
      [
        'osd',
        'OSD text',
        ['PLAY ▶', 'PAUSE ❚❚', 'REW ◀◀', 'FF ▶▶', 'STOP ■', 'REC ●', 'SP', 'SLP', 'CH 03', 'VIDEO 1', 'AUX'],
        0,
      ],
      ['osdMode', 'OSD extras', ['None', 'Tape counter', 'Camcorder date', 'Counter + Date'], 0],
      ['osdCol', 'OSD color', ['White', 'Green (VCR)', 'Amber (Cam)', 'Cyan'], 0],
    ],
  ],
  [
    'CRT',
    1,
    'crtOn',
    [
      ['scan', 'Scanlines', 0, 1, 0.01, 0.6],
      ['mask', 'Phosphor mask', 0, 1, 0.01, 0.35],
      ['maskT', 'Mask type', ['Aperture grille', 'Slot mask (TV)', 'Shadow mask', 'Wide grille'], 1],
      ['curve', 'Curvature', 0, 0.3, 0.01, 0.08],
      ['glow', 'Glow (beam spread)', 0, 1, 0.01, 0.3],
      ['bloom', 'Phosphor halation', 0, 1, 0.01, 0.35],
      ['conv', 'RGB convergence', 0, 4, 0.1, 0.4],
      ['bezel', 'Rounded bezel', 0, 1, 0.01, 0.25],
      ['glare', 'Glass glare', 0, 1, 0.01, 0.15],
      ['warm', 'Warm phosphor', -1, 1, 0.05, 0.05],
      ['vig', 'Vignette', 0, 1, 0.01, 0.3],
      ['cbri', 'Brightness', 0.5, 2, 0.05, 1.1],
    ],
  ],
  [
    'Audio (VHS / TV)',
    1,
    'audioOn',
    [
      ['amuf', 'Tape muffle', 0, 1, 0.01, 0.25],
      ['awow', 'Wow & flutter', 0, 1, 0.01, 0.1],
      ['ahiss', 'Tape hiss', 0, 1, 0.01, 0.08],
      ['ahum', '60Hz AC hum', 0, 1, 0.01, 0],
      ['asat', 'Tape saturation', 0, 1, 0.01, 0.2],
    ],
  ],
  [
    'View',
    0,
    null,
    [
      ['cmp', 'Compare split', 0, 1, 0.01, 0],
      ['zoom', 'Zoom', 1, 4, 0.1, 1],
      ['pq', 'Preview quality', ['Fast', 'Full'], 0],
    ],
  ],
];

export const LOOKS: Record<string, ParamMap> = {
  'Default (VHS SP)': {},
  'Clean S-Video': {
    tape: 0, comp: 0, lsmear: 0.05, clp: 2, cbleed: 0.05, cdx: 0,
    lnoise: 0.03, cnoise: 0.03, snow: 0, fleck: 0, ring: 0.1, edge: 0,
    hs: 0, tnh: 0, closs: 0, bstreak: 0, gen: 0,
  },
  'Composite RCA (Dot Crawl)': {
    tape: 0, comp: 0.85, comb: 0.35, lsmear: 0.08, clp: 3, cbleed: 0.1, cdx: 1,
    lnoise: 0.04, cnoise: 0.04, snow: 0, fleck: 0, ring: 0.3, sharp: 0.35,
    edge: 0, hs: 0, tnh: 0, closs: 0,
  },
  'RF Channel 3 (TV Antenna)': {
    tape: 0, comp: 0.95, comb: 0.1, rfint: 0.45, ghost: 0.42, gdel: 14, gblur: 3,
    sig: 0.55, hum: 0.18, lnoise: 0.18, cnoise: 0.22, hs: 0, tnh: 0, osdOn: 1, osd: 8, osdCol: 1,
  },
  'Worn Rental VHS (EP)': {
    tape: 3, gen: 1.2, comp: 0.45, lsmear: 0.5, clp: 8, cbleed: 0.6, csat: 1.2,
    cdx: 4, cphn: 0.4, lnoise: 0.35, cnoise: 0.4, snow: 0.018, fleck: 0.5, edge: 0.5,
    closs: 0.05, bstreak: 0.3, hs: 10, tnh: 18, tni: 0.5, jit: 0.2, ghost: -0.25, awow: 0.28, ahiss: 0.22,
  },
  '3rd Gen Dub (Bootleg)': {
    tape: 3, gen: 3.2, comp: 0.6, comb: 0.15, lsmear: 0.65, clp: 10, cbleed: 0.75,
    csat: 1.4, cdx: 5, cph: 18, cphn: 0.55, lnoise: 0.42, cnoise: 0.5, fleck: 0.65,
    ring: 0.45, sharp: 0.5, bstreak: 0.45, edge: 0.65, closs: 0.08, hs: 14, tnh: 24,
    tni: 0.6, jit: 0.25, awow: 0.45, amuf: 0.6, asat: 0.5,
  },
  '1994 Camcorder + Date': {
    tape: 1, comp: 0.4, lsmear: 0.2, clp: 4, cbleed: 0.25, csat: 1.15, tsat: 0.45,
    bstreak: 0.55, lnoise: 0.14, cnoise: 0.16, osdOn: 1, osd: 5, osdMode: 2, osdCol: 0, interlace: 2, awow: 0.15,
  },
  'VCR Pause / Tracking': {
    tape: 3, pause: 0.85, jit: 0.25, hs: 12, tnh: 28, tni: 0.7, tns: 0.4,
    osdOn: 1, osd: 1, osdMode: 1, osdCol: 1,
  },
  'NTSC-RT style glitch': {
    over: 0.5, tear: 0.35, jit: 0.3, sig: 0.85, hueLink: 0.9, hs: 12, bars: 0.04, comp: 0.6,
  },
  'Blue no-signal + PLAY': {
    blue: 1, osdOn: 1, osd: 0, osdCol: 0, sig: 0.7, jit: 0.15, bars: 0.03,
  },
  'Weak signal / snow': {
    sig: 0.3, rfint: 0.35, ghost: 0.5, gdel: 14, hum: 0.2, ahiss: 0.35, ahum: 0.25,
  },
  'Dark ghost (negative)': {
    ghost: -0.6, gdel: 10, ring: 0.4, bstreak: 0.4,
  },
};

export const CRTS: Record<string, ParamMap> = {
  'Consumer TV (Slot Mask)': {
    scan: 0.6, mask: 0.45, maskT: 1, curve: 0.09, glow: 0.3, bloom: 0.35,
    conv: 0.5, bezel: 0.25, glare: 0.15, warm: 0.08, vig: 0.3, cbri: 1.15,
  },
  'Sony Trinitron (Aperture)': {
    scan: 0.65, mask: 0.4, maskT: 0, curve: 0.04, glow: 0.25, bloom: 0.3,
    conv: 0.2, bezel: 0.1, glare: 0.1, warm: -0.05, vig: 0.2, cbri: 1.2,
  },
  '90s Monitor (Shadow Mask)': {
    scan: 0.45, mask: 0.55, maskT: 2, curve: 0.06, glow: 0.2, bloom: 0.25,
    conv: 0.3, bezel: 0.15, glare: 0.12, warm: 0, vig: 0.25, cbri: 1.2,
  },
  'crt-royale': {
    scan: 0.65, mask: 0.5, maskT: 1, curve: 0.1, glow: 0.5, bloom: 0.55,
    conv: 0.6, bezel: 0.3, glare: 0.15, warm: 0.05, vig: 0.4, cbri: 1.2,
  },
  'crt-hyllian': {
    scan: 0.5, mask: 0.3, maskT: 0, curve: 0.06, glow: 0.3, bloom: 0.25,
    conv: 0.2, bezel: 0.15, glare: 0.08, warm: 0, vig: 0.2, cbri: 1.1,
  },
  crtglow: {
    scan: 0.45, mask: 0.35, maskT: 1, curve: 0.08, glow: 0.9, bloom: 0.8,
    conv: 0.5, bezel: 0.25, glare: 0.2, warm: 0.1, vig: 0.3, cbri: 1.15,
  },
  crtsim: {
    scan: 0.6, mask: 0.4, maskT: 2, curve: 0.14, glow: 0.4, bloom: 0.45,
    conv: 0.8, bezel: 0.45, glare: 0.22, warm: 0.1, vig: 0.5, cbri: 1.15,
  },
};

export const EV: Record<EventType, [string, ControlDef[]]> = {
  track: [
    'Tracking line',
    [
      ['pos', 'Position (top→bottom)', 0, 1, 0.005, 0.7],
      ['th', 'Thickness', 0.003, 0.3, 0.001, 0.05],
      ['tn', 'Noise', 0, 1, 0.01, 0.6],
      ['sh', 'Shift', 0, 1, 0.01, 0.35],
      ['bl', 'White blowout', 0, 1, 0.01, 0.25],
      ['col', 'Color streaks', 0, 1, 0.01, 0.4],
      ['bw', 'Black & white', 0, 1, 0.01, 0.7],
      ['stretch', 'Stretch (smear)', 0, 1, 0.01, 0.4],
      ['soft', 'Edge smoothing', 0, 1, 0.01, 0.4],
      ['bend', 'Warp above', 0, 1, 0.01, 0.5],
      ['bendD', 'Warp below', 0, 1, 0.01, 0.3],
      ['wave', 'Wave cycles', 0, 6, 0.1, 1.5],
      ['jump', 'Jump below', -0.1, 0.1, 0.002, 0],
      ['auto', 'Auto scroll (− = up)', -1, 1, 0.01, -0.12],
    ],
  ],
  scan: [
    'Scan line (vertical stretch)',
    [
      ['pos', 'Position (top→bottom)', -0.3, 1.3, 0.005, 0.3],
      ['th', 'Line thickness', 0.003, 0.3, 0.001, 0.012],
      ['auto', 'Sweep speed (+ down)', -2, 2, 0.01, 0.2],
      ['len', 'Stretch length', 0, 1, 0.01, 0.35],
      ['dir', 'Stretch direction (+ down / − up)', -1, 1, 0.01, 1],
      ['var', 'Streak variation', 0, 1, 0.01, 0.6],
      ['bw', 'Black & white', 0, 1, 0.01, 1],
      ['bright', 'Line brightness', 0, 1, 0.01, 0.3],
      ['soft', 'Edge smoothing', 0, 1, 0.01, 0.5],
      ['warp', 'Warp above (height)', 0, 1, 0.01, 0.5],
      ['amp', 'Warp strength', 0, 1, 0.01, 0.4],
      ['wave', 'Wave cycles', 0, 6, 0.1, 1.5],
    ],
  ],
  vhold: [
    'V-hold roll (lost tracking)',
    [
      ['off', 'Offset', -1, 1, 0.005, 0],
      ['str', 'Stretch', -0.7, 3, 0.01, 0],
      ['wrap', 'Roll (1) / slide out (0)', 0, 1, 1, 1],
      ['auto', 'Roll speed (screens/s)', -3, 3, 0.01, 0.8],
      ['top', 'Black bar – top', 0, 0.2, 0.005, 0.04],
      ['bot', 'Black bar – bottom', 0, 0.2, 0.005, 0.03],
      ['tear', 'Sync tear at seam', 0, 1, 0.01, 0.35],
      ['wob', 'Wobble', 0, 1, 0.01, 0.2],
    ],
  ],
  hhold: [
    'H-hold (offset / stretch)',
    [
      ['off', 'Offset', -1, 1, 0.005, 0.15],
      ['str', 'Stretch', -0.7, 3, 0.01, 0.5],
      ['seam', 'Zone start (0 = whole)', 0, 1, 0.005, 0.55],
      ['tint', 'Zone hue', -180, 180, 1, 40],
      ['liq', 'Liquid tear', 0, 1, 0.01, 0],
      ['sw', 'Seam wobble', 0, 1, 0.01, 0.2],
    ],
  ],
  audio: [
    'Audio glitch (video keeps normal speed)',
    [
      ['muf', 'Muffle', 0, 1, 0.01, 0.8],
      ['rate', 'Tape rate (audio)', 0.25, 1.5, 0.01, 0.64],
      ['wob', 'Pitch wobble', 0, 1, 0.01, 0.6],
      ['ramp', 'Ease in/out s', 0.05, 2, 0.01, 0.7],
    ],
  ],
};

export const EC: Record<EventType, string> = {
  track: '#e03',
  scan: '#999',
  vhold: '#29f',
  hhold: '#2b6',
  audio: '#fa0',
};

export const DLEN: Record<EventType, number> = {
  track: 2,
  scan: 3,
  vhold: 1.5,
  hhold: 0.8,
  audio: 2,
};

export function createBaseParams(): ParamMap {
  const p: ParamMap = { ntscOn: 1, glitchOn: 1, crtOn: 1, audioOn: 1 };
  for (const [, , , items] of SEC) {
    for (const it of items) {
      if (Array.isArray(it[2])) {
        p[it[0]] = it[3] as number;
      } else {
        p[it[0]] = it[5] as number;
      }
    }
  }
  return p;
}

export function createDefaultEventParams(type: EventType, id: number): ParamMap {
  const out: ParamMap = {};
  for (const it of EV[type][1]) {
    const key = `e${id}.${it[0]}`;
    out[key] = Array.isArray(it[2]) ? (it[3] as number) : (it[5] as number);
  }
  return out;
}

export const OSD_LABELS = [
  'PLAY ▶',
  'PAUSE ❚❚',
  'REW ◀◀',
  'FF ▶▶',
  'STOP ■',
  'REC ●',
  'SP',
  'SLP',
  'CH 03',
  'VIDEO 1',
  'AUX',
];

export const OSD_COLORS = ['#f4f4f8', '#68ff78', '#ffb84d', '#68f0ff'];
