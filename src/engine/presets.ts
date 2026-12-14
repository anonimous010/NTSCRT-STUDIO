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
    'NTSC Color (RF & VHS / S-VHS)',
    1,
    'ntscOn',
    [
      ['ycSep', 'Signal path', ['Composite (CVBS)', 'S-Video / S-VHS (Y/C)'], 0],
      ['tape', 'Magnetic tape', ['Off (Broadcast)', 'VHS SP', 'VHS LP', 'VHS EP / SLP', 'S-VHS (Hi-Band)'], 3],
      ['gen', 'Dub generation loss', 0, 4, 0.1, 0],
      ['comp', 'Composite (dot crawl)', 0, 1, 0.01, 0.25],
      ['comb', 'Comb filter (2D)', 0, 1, 0.01, 0.4],
      ['crossColor', 'Cross-color rainbow', 0, 1, 0.01, 0.15],
      ['lsmear', 'Luma bandwidth smear', 0, 1, 0.01, 0.25],
      ['fmNoise', 'VHS FM f² noise (high-freq)', 0, 1, 0.02, 0.22],
      ['fmSparkle', 'VHS FM sparklies (edge)', 0, 1, 0.02, 0.14],
      ['clp', 'Chroma low-pass', 0, 12, 1, 4],
      ['chromaSub', 'Color-under 4:1:1 step', 0, 1, 0.05, 0.25],
      ['cbleed', 'Chroma bleed (right)', 0, 1, 0.01, 0.25],
      ['csat', 'Chroma saturation', 0, 2, 0.05, 1.05],
      ['cdx', 'Chroma delay H', -8, 8, 1, 2],
      ['cph', 'Chroma phase error', -180, 180, 1, 0],
      ['cphn', 'Chroma phase noise', 0, 1, 0.01, 0.1],
      ['lnoise', 'Luma noise', 0, 1, 0.01, 0.12],
      ['cnoise', 'Chroma noise', 0, 1, 0.01, 0.15],
      ['snow', 'Snow', 0, 0.05, 0.001, 0.004],
      ['fleck', 'Tape flecks', 0, 1, 0.01, 0.15],
      ['oxideDrop', 'Oxide tape scratches', 0, 1, 0.05, 0.1],
      ['agcPump', 'AGC exposure pump', 0, 1, 0.05, 0],
      ['ring', 'Ringing (right)', 0, 1, 0.01, 0.25],
      ['sharp', 'Pre-emphasis sharp', 0, 1, 0.01, 0.3],
      ['tsat', 'Highlight compress', 0, 1, 0.01, 0.2],
      ['bstreak', 'FM dark highlight tails', 0, 1, 0.01, 0],
      ['rfOn', 'RF Antenna link (VHF/UHF)', ['Off', 'On'], 0],
      ['rfVsb', 'RF VSB / IF roll-off', 0, 1, 0.02, 0.25],
      ['rfTune', 'RF fine tuning detune', -1, 1, 0.02, 0],
      ['rfNoise', 'RF AWGN thermal snow', 0, 1, 0.02, 0.12],
      ['rfImp', 'RF impulse bursts (AM)', 0, 1, 0.02, 0],
      ['ghost', 'Multipath ghost 1 (−/+)', -1, 1, 0.01, 0],
      ['ghost2', 'Multipath ghost 2 (−/+)', -1, 1, 0.02, 0],
      ['gdel', 'Ghost delay', 1, 40, 1, 12],
      ['gblur', 'Ghost blur (horizontal)', 0, 40, 1, 0],
      ['edge', 'Edge wave', 0, 1.5, 0.05, 0.12],
      ['closs', 'Chroma loss', 0, 0.1, 0.001, 0.01],
      ['vblend', '1H Azimuth comb chroma', 0, 1, 0.05, 1],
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
    'Vintage B&W (40s–60s Film & TV)',
    1,
    'bwOn',
    [
      ['bwEra', 'Era camera / TV tube', ['1940s Iconoscope (Ortho)', '1950s Image Orthicon', '1960s Vidicon / B&W TV'], 1],
      ['bwTint', 'Phosphor / stock tone', ['Silver Neutral', 'P4 Phosphor (#DCE6F2)', 'Warm Archive', 'Sepia Print'], 1],
      ['bwGrain', 'Fine RF & silver grain (granito)', 0, 1, 0.02, 0.52],
      ['bwCoarseGrain', 'Coarse heavy grain (granito grueso)', 0, 1, 0.02, 0.45],
      ['bwBigSpots', 'Rare irregular stains (manchas raras)', 0, 1, 0.02, 0.22],
      ['bwScratch', 'Vertical film wear (rayas)', 0, 1, 0.02, 0.28],
      ['bwOrtho', 'IO dark halo (halo negro 50s)', 0, 1, 0.02, 0.48],
      ['bwVidiconLag', 'Vidicon comet-tail lag (inercia)', 0, 1, 0.02, 0.3],
      ['bwShading', 'Iconoscope shading (40s bordes)', 0, 1, 0.02, 0.25],
      ['bwHalation', '2D tube / optical halation', 0, 1, 0.02, 0.38],
      ['bwIfBw', 'IF 2.8MHz low-pass soften', 0, 1, 0.02, 0.38],
      ['bwRing', 'Peaking overshoot (ringing)', 0, 1, 0.02, 0.3],
      ['bwGhost', 'Multipath RF ghost (−/+)', -1, 1, 0.02, 0.14],
      ['bwImpulse', 'AM negative impulse (rayas negras)', 0, 1, 0.02, 0.28],
      ['bwMonoCrawl', '3.58MHz color dot crawl (B&W)', 0, 1, 0.02, 0.2],
      ['bwRfBeat', 'Co-channel & audio FM buzz', 0, 1, 0.02, 0.15],
      ['bwHumBar', '60Hz hum bar + S-deflection', 0, 1, 0.02, 0.22],
      ['bwHvSag', 'HV sag blooming (expansión)', 0, 1, 0.02, 0.35],
      ['bwCornerBlur', 'CRT corner spot defocus', 0, 1, 0.02, 0.42],
      ['bwFlicker', 'Shutter / field flutter', 0, 1, 0.02, 0.2],
      ['bwWeave', 'H-sync jitter / gate weave', 0, 1, 0.02, 0.22],
      ['bwContrast', 'Tonal contrast', 0.5, 1.8, 0.05, 1.15],
      ['bwFade', 'Black setup (7.5 IRE / fade)', 0, 0.4, 0.01, 0.08],
      ['bwVig', 'Tube / lens vignette', 0, 1, 0.02, 0.35],
      ['bwPureCrt', 'Monochrome P4 CRT (no RGB mask)', 0, 1, 1, 1],
    ],
  ],
  [
    'Custom Text Overlay',
    1,
    'txtOn',
    [
      ['txtX', 'Position X (%)', 2, 98, 1, 50],
      ['txtY', 'Position Y (%)', 4, 96, 1, 86],
      ['txtSize', 'Font size', 8, 48, 1, 16],
      ['txtFont', 'Font style', ['VCR Mono', 'Broadcast Sans', 'Camcorder Serif', 'Pixel Terminal'], 0],
      ['txtCol', 'Text color', ['White', 'VCR Green', 'Amber Gold', 'Cyan', 'Magenta', 'Signal Red'], 0],
      ['txtShadow', 'Style', ['Outline', 'Drop Shadow', 'Broadcast Box', 'Clean'], 0],
      ['txtBlink', 'Blink pulse', 0, 1, 0.05, 0],
      ['txtBurn', 'Signal pipeline', ['Clean OSD (post-VHS)', 'Burn into VHS tape'], 1],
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
      ['jit', 'Time-base jitter H', 0, 1, 0.01, 0],
      ['jitV', 'Transport jitter V', 0, 1, 0.01, 0],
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
      ['crtSag', 'HV beam bloom (70s sag)', 0, 1, 0.02, 0.18],
      ['persist', 'Phosphor persistence', 0, 0.85, 0.05, 0.15],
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
  '1970s VHF Antenna (Rabbit Ears)': {
    ycSep: 0, tape: 0, gen: 0, rfOn: 1, rfVsb: 0.42, rfTune: 0.32, rfNoise: 0.28, rfImp: 0.26,
    comp: 0.88, comb: 0.08, crossColor: 0.62, lsmear: 0.18, clp: 4, chromaSub: 0, cbleed: 0.12, cdx: 1,
    ghost: 0.48, ghost2: -0.22, gdel: 14, gblur: 3, rfint: 0.32, hum: 0.22, sig: 0.66,
    lnoise: 0.16, cnoise: 0.22, fmNoise: 0, fmSparkle: 0, hs: 0, tnh: 0,
    curve: 0.18, conv: 1.05, crtSag: 0.55, bloom: 0.48, glow: 0.42, bezel: 0.5, warm: 0.2,
    osdOn: 1, osd: 8, osdCol: 1,
  },
  '1977 Early VHS (Chroma Bleed)': {
    ycSep: 0, tape: 2, gen: 0.6, rfOn: 0, comp: 0.55, comb: 0.12, crossColor: 0.35,
    lsmear: 0.44, fmNoise: 0.38, fmSparkle: 0.22, clp: 7, chromaSub: 0.45, cbleed: 0.68, csat: 1.18,
    cdx: 4, cph: 8, cphn: 0.26, lnoise: 0.24, cnoise: 0.28, bstreak: 0.24, hs: 9, tnh: 12,
    curve: 0.15, crtSag: 0.42, conv: 0.85, warm: 0.14,
  },
  '1980s Rental VHS (2nd Gen + DOC)': {
    ycSep: 0, tape: 3, gen: 1.6, rfOn: 0, comp: 0.48, comb: 0.28, crossColor: 0.34,
    lsmear: 0.48, fmNoise: 0.52, fmSparkle: 0.36, clp: 8, chromaSub: 0.55, cbleed: 0.62, csat: 1.22,
    cdx: 4, cphn: 0.38, lnoise: 0.28, cnoise: 0.36, snow: 0.014, fleck: 0.42, oxideDrop: 0.34,
    drop: 0.28, dcomp: 1, agcPump: 0.25, edge: 0.46, closs: 0.04, bstreak: 0.32,
    hs: 10, tnh: 18, tni: 0.48, jit: 0.22, jitV: 0.16, awow: 0.28, ahiss: 0.24,
  },
  '1990s S-VHS (Clean Y/C Hi-Res)': {
    ycSep: 1, tape: 4, gen: 0.2, rfOn: 0, comp: 0, comb: 0.9, crossColor: 0,
    lsmear: 0.04, fmNoise: 0.14, fmSparkle: 0.06, clp: 3, chromaSub: 0.15, cbleed: 0.14, csat: 1.08,
    cdx: 1, cphn: 0.08, lnoise: 0.07, cnoise: 0.09, snow: 0, fleck: 0.05, oxideDrop: 0.06,
    sharp: 0.42, ring: 0.18, edge: 0.06, hs: 4, tnh: 4, tni: 0.12, jit: 0.06,
    curve: 0.04, maskT: 0, conv: 0.2, crtSag: 0.08, bezel: 0.1,
  },
  '1990s Cable TV (Composite)': {
    ycSep: 0, tape: 0, gen: 0, rfOn: 1, rfVsb: 0.18, rfTune: -0.06, rfNoise: 0.14, rfImp: 0.05,
    comp: 0.72, comb: 0.52, crossColor: 0.52, lsmear: 0.08, clp: 3, chromaSub: 0.08, cbleed: 0.14,
    cdx: 1, csat: 1.12, ghost: 0.2, ghost2: 0.08, gdel: 10, gblur: 3, rfint: 0.14, hum: 0.08,
    lnoise: 0.08, cnoise: 0.1, sharp: 0.4, ring: 0.28, hs: 0, tnh: 0,
    curve: 0.05, maskT: 0, conv: 0.25, crtSag: 0.1,
  },
  '1970s UHF Distant Station (Snow + Ghosts)': {
    ycSep: 0, tape: 0, gen: 0, rfOn: 1, rfVsb: 0.52, rfTune: -0.38, rfNoise: 0.62, rfImp: 0.34,
    comp: 0.92, comb: 0.05, crossColor: 0.58, lsmear: 0.24, clp: 5, chromaSub: 0, cbleed: 0.16, cdx: 2,
    ghost: 0.58, ghost2: -0.36, gdel: 16, gblur: 4, rfint: 0.38, hum: 0.24, agcPump: 0.35, sig: 0.58,
    lnoise: 0.22, cnoise: 0.28, fmNoise: 0, fmSparkle: 0, hs: 0, tnh: 0,
    curve: 0.2, conv: 1.15, crtSag: 0.62, bloom: 0.52, glow: 0.46, bezel: 0.55, warm: 0.22,
    awow: 0.06, ahiss: 0.25, ahum: 0.2,
  },
  '1980s Home Camcorder (VHS-C / EP)': {
    ycSep: 0, tape: 3, gen: 0.8, rfOn: 0, comp: 0.42, comb: 0.25, crossColor: 0.28,
    lsmear: 0.38, fmNoise: 0.42, fmSparkle: 0.24, clp: 7, chromaSub: 0.45, cbleed: 0.54, csat: 1.18,
    cdx: 3, cphn: 0.24, lnoise: 0.22, cnoise: 0.28, agcPump: 0.4, tsat: 0.42, bstreak: 0.48,
    hs: 8, tnh: 12, tni: 0.35, jit: 0.16, jitV: 0.12,
    osdOn: 1, osd: 5, osdMode: 2, osdCol: 0, interlace: 2, awow: 0.2, ahiss: 0.18,
  },
  '1990s VHS HQ (SP 4-Head Clean)': {
    ycSep: 0, tape: 1, gen: 0.2, rfOn: 0, comp: 0.36, comb: 0.62, crossColor: 0.18,
    lsmear: 0.14, fmNoise: 0.18, fmSparkle: 0.08, clp: 4, chromaSub: 0.22, cbleed: 0.22, csat: 1.08,
    cdx: 2, cphn: 0.08, lnoise: 0.09, cnoise: 0.11, sharp: 0.44, ring: 0.22, edge: 0.08,
    hs: 5, tnh: 5, tni: 0.15, curve: 0.05, maskT: 0, conv: 0.22, crtSag: 0.08, bezel: 0.12,
  },
  '1990s S-Video Console (SNES / PS1)': {
    dh: 240, interlace: 0, ycSep: 1, tape: 0, gen: 0, rfOn: 0, comp: 0, comb: 1, crossColor: 0,
    lsmear: 0.02, fmNoise: 0, fmSparkle: 0, clp: 2, chromaSub: 0, cbleed: 0.06, csat: 1.12, cdx: 0,
    cphn: 0, lnoise: 0.02, cnoise: 0.02, snow: 0, fleck: 0, oxideDrop: 0, sharp: 0.28, ring: 0.14,
    edge: 0, hs: 0, tnh: 0, closs: 0, bstreak: 0,
    scan: 0.72, mask: 0.45, maskT: 0, curve: 0.03, glow: 0.24, bloom: 0.28, conv: 0.15, crtSag: 0.05, bezel: 0.1,
  },
  'Clean S-Video': {
    ycSep: 1, tape: 0, rfOn: 0, comp: 0, crossColor: 0, lsmear: 0.05, clp: 2, chromaSub: 0, cbleed: 0.05, cdx: 0,
    fmNoise: 0, fmSparkle: 0, lnoise: 0.03, cnoise: 0.03, snow: 0, fleck: 0, oxideDrop: 0, ring: 0.1, edge: 0,
    hs: 0, tnh: 0, closs: 0, bstreak: 0, gen: 0,
  },
  'Composite RCA (Dot Crawl)': {
    ycSep: 0, tape: 0, rfOn: 0, comp: 0.85, comb: 0.35, crossColor: 0.55, lsmear: 0.08, clp: 3, chromaSub: 0.1,
    cbleed: 0.1, cdx: 1, fmNoise: 0, fmSparkle: 0, lnoise: 0.04, cnoise: 0.04, snow: 0, fleck: 0, oxideDrop: 0,
    ring: 0.3, sharp: 0.35, edge: 0, hs: 0, tnh: 0, closs: 0,
  },
  'RF Channel 3 (TV Antenna)': {
    ycSep: 0, tape: 0, rfOn: 1, rfVsb: 0.35, rfTune: 0.22, rfNoise: 0.34, rfImp: 0.28,
    comp: 0.95, comb: 0.1, crossColor: 0.45, rfint: 0.45, ghost: 0.42, ghost2: -0.18, gdel: 14, gblur: 3,
    sig: 0.55, hum: 0.18, lnoise: 0.18, cnoise: 0.22, fmNoise: 0, fmSparkle: 0, hs: 0, tnh: 0, osdOn: 1, osd: 8, osdCol: 1,
  },
  '1988 Betamax Home Tape': {
    ycSep: 0, tape: 1, gen: 0.4, rfOn: 0, comp: 0.3, comb: 0.5, crossColor: 0.18, lsmear: 0.22, fmNoise: 0.26, fmSparkle: 0.14, clp: 5,
    chromaSub: 0.3, cbleed: 0.32, csat: 1.12, cdx: 2, cphn: 0.18, lnoise: 0.16, cnoise: 0.18,
    oxideDrop: 0.18, agcPump: 0.35, ring: 0.32, sharp: 0.25, bstreak: 0.2, edge: 0.2,
    hs: 7, tnh: 8, awow: 0.14, ahiss: 0.16, asat: 0.3,
  },
  'Worn Rental VHS (EP)': {
    ycSep: 0, tape: 3, gen: 1.2, rfOn: 0, comp: 0.45, crossColor: 0.3, lsmear: 0.5, fmNoise: 0.54, fmSparkle: 0.34, clp: 8, chromaSub: 0.55,
    cbleed: 0.6, csat: 1.2, cdx: 4, cphn: 0.4, lnoise: 0.35, cnoise: 0.4, snow: 0.018,
    fleck: 0.5, oxideDrop: 0.35, drop: 0.2, dcomp: 1, agcPump: 0.25, edge: 0.5, closs: 0.05, bstreak: 0.3,
    hs: 10, tnh: 18, tni: 0.5, jit: 0.2, jitV: 0.15, ghost: -0.25, awow: 0.28, ahiss: 0.22,
  },
  'Damaged Attic VHS': {
    ycSep: 0, tape: 3, gen: 2.8, rfOn: 0, comp: 0.65, comb: 0.15, crossColor: 0.4, lsmear: 0.7, fmNoise: 0.72, fmSparkle: 0.55, clp: 10,
    chromaSub: 0.75, cbleed: 0.8, csat: 1.25, cdx: 5, cphn: 0.65, lnoise: 0.48, cnoise: 0.52,
    snow: 0.024, fleck: 0.7, oxideDrop: 0.75, agcPump: 0.5, edge: 0.75, closs: 0.08,
    bstreak: 0.45, hs: 14, tnh: 28, tni: 0.68, tns: 0.45, jit: 0.38, jitV: 0.35,
    crk: 0.3, drop: 0.4, dcomp: 1, awow: 0.5, amuf: 0.65, ahiss: 0.4, asat: 0.55,
  },
  '3rd Gen Dub (Bootleg)': {
    ycSep: 0, tape: 3, gen: 3.2, rfOn: 0, comp: 0.6, comb: 0.15, crossColor: 0.45, lsmear: 0.65, fmNoise: 0.68, fmSparkle: 0.46, clp: 10,
    chromaSub: 0.65, cbleed: 0.75, csat: 1.4, cdx: 5, cph: 18, cphn: 0.55, lnoise: 0.42,
    cnoise: 0.5, fleck: 0.65, oxideDrop: 0.4, ring: 0.45, sharp: 0.5, bstreak: 0.45,
    edge: 0.65, closs: 0.08, hs: 14, tnh: 24, tni: 0.6, jit: 0.25, awow: 0.45, amuf: 0.6, asat: 0.5,
  },
  'Late-Night Cable Broadcast': {
    ycSep: 0, tape: 0, rfOn: 1, rfVsb: 0.22, rfTune: 0.1, rfNoise: 0.16, rfImp: 0.08,
    comp: 0.75, comb: 0.25, crossColor: 0.8, rfint: 0.22, ghost: 0.28, ghost2: 0.12, gdel: 11,
    gblur: 4, lsmear: 0.12, clp: 3, cbleed: 0.2, csat: 1.15, lnoise: 0.09, cnoise: 0.12,
    ring: 0.35, sharp: 0.45, hum: 0.08, agcPump: 0.15, hs: 0, tnh: 0,
  },
  'Analog Security CCTV': {
    crop: 1, dh: 210, interlace: 1, ycSep: 0, tape: 2, gen: 1.0, comp: 0.35, crossColor: 0.1,
    lsmear: 0.35, fmNoise: 0.36, csat: 0.18, lnoise: 0.32, cnoise: 0.08, snow: 0.012, oxideDrop: 0.25,
    agcPump: 0.6, sharp: 0.6, ring: 0.45, hum: 0.25, jit: 0.18, jitV: 0.2,
    osdOn: 1, osd: 8, osdMode: 3, osdCol: 0, hs: 4, tnh: 6,
  },
  '1994 Camcorder + Date': {
    ycSep: 0, tape: 1, comp: 0.4, crossColor: 0.2, lsmear: 0.2, fmNoise: 0.2, clp: 4, chromaSub: 0.2,
    cbleed: 0.25, csat: 1.15, tsat: 0.45, bstreak: 0.55, agcPump: 0.3, lnoise: 0.14,
    cnoise: 0.16, osdOn: 1, osd: 5, osdMode: 2, osdCol: 0, interlace: 2, awow: 0.15,
  },
  'VCR Pause / Tracking': {
    ycSep: 0, tape: 3, pause: 0.85, jit: 0.25, jitV: 0.2, hs: 12, tnh: 28, tni: 0.7, tns: 0.4,
    osdOn: 1, osd: 1, osdMode: 1, osdCol: 1,
  },
  'NTSC-RT style glitch': {
    over: 0.5, tear: 0.35, jit: 0.3, jitV: 0.2, sig: 0.85, hueLink: 0.9, hs: 12, bars: 0.04, comp: 0.6,
  },
  'Blue no-signal + PLAY': {
    blue: 1, osdOn: 1, osd: 0, osdCol: 0, sig: 0.7, jit: 0.15, bars: 0.03,
  },
  'Weak signal / snow': {
    rfOn: 1, rfNoise: 0.45, rfImp: 0.35, rfTune: -0.25,
    sig: 0.3, rfint: 0.35, ghost: 0.5, ghost2: -0.28, gdel: 14, hum: 0.2, agcPump: 0.4, ahiss: 0.35, ahum: 0.25,
  },
  'Dark ghost (negative)': {
    rfOn: 1, ghost: -0.6, gdel: 10, ring: 0.4, bstreak: 0.4,
  },
  '1940s Early TV (Monochrome)': {
    ntscOn: 0, bwOn: 1, interlace: 1, bwEra: 0, bwTint: 1, bwGrain: 0.56, bwCoarseGrain: 0.46, bwBigSpots: 0.18,
    bwScratch: 0.2, bwOrtho: 0.25, bwVidiconLag: 0.22, bwShading: 0.68, bwHalation: 0.55,
    bwIfBw: 0.62, bwRing: 0.22, bwGhost: 0.28, bwImpulse: 0.38, bwMonoCrawl: 0, bwRfBeat: 0.24,
    bwHumBar: 0.34, bwHvSag: 0.48, bwCornerBlur: 0.6, bwFlicker: 0.26, bwWeave: 0.28,
    bwContrast: 1.24, bwFade: 0.1, bwVig: 0.52, bwPureCrt: 1,
    curve: 0.24, scan: 0.62, glow: 0.58, bloom: 0.55, persist: 0.38, bezel: 0.62, glare: 0.25,
  },
  '1940s Nitrate Reel (Extreme Grain)': {
    ntscOn: 0, bwOn: 1, bwEra: 0, bwTint: 2, bwGrain: 0.78, bwCoarseGrain: 0.86, bwBigSpots: 0.72,
    bwScratch: 0.76, bwOrtho: 0.18, bwVidiconLag: 0.12, bwShading: 0.42, bwHalation: 0.48,
    bwIfBw: 0.32, bwRing: 0.1, bwGhost: 0, bwImpulse: 0.15, bwMonoCrawl: 0, bwRfBeat: 0,
    bwHumBar: 0.08, bwHvSag: 0.12, bwCornerBlur: 0.28, bwFlicker: 0.44, bwWeave: 0.42,
    bwContrast: 1.32, bwFade: 0.15, bwVig: 0.56, bwPureCrt: 1,
    scan: 0.25, glow: 0.25, bloom: 0.3, persist: 0.2, curve: 0.08,
  },
  '1950s Kinescope Archive': {
    ntscOn: 0, bwOn: 1, interlace: 1, bwEra: 1, bwTint: 0, bwGrain: 0.48, bwCoarseGrain: 0.4, bwBigSpots: 0.26,
    bwScratch: 0.42, bwOrtho: 0.68, bwVidiconLag: 0.28, bwShading: 0.22, bwHalation: 0.45,
    bwIfBw: 0.44, bwRing: 0.34, bwGhost: 0.18, bwImpulse: 0.3, bwMonoCrawl: 0.18, bwRfBeat: 0.16,
    bwHumBar: 0.24, bwHvSag: 0.36, bwCornerBlur: 0.45, bwFlicker: 0.22, bwWeave: 0.22,
    bwContrast: 1.15, bwFade: 0.11, bwVig: 0.34, bwPureCrt: 1,
    scan: 0.55, glow: 0.36, bloom: 0.34, persist: 0.26, curve: 0.14, bezel: 0.38,
  },
  '1960s B&W Broadcast TV (Vidicon)': {
    ntscOn: 0, bwOn: 1, interlace: 2, bwEra: 2, bwTint: 1, bwGrain: 0.38, bwCoarseGrain: 0.28, bwBigSpots: 0.12,
    bwScratch: 0.12, bwOrtho: 0.32, bwVidiconLag: 0.62, bwShading: 0.1, bwHalation: 0.32,
    bwIfBw: 0.28, bwRing: 0.42, bwGhost: 0.24, bwImpulse: 0.34, bwMonoCrawl: 0.48, bwRfBeat: 0.22,
    bwHumBar: 0.2, bwHvSag: 0.3, bwCornerBlur: 0.34, bwFlicker: 0.12, bwWeave: 0.15,
    bwContrast: 1.14, bwFade: 0.08, bwVig: 0.24, bwPureCrt: 1,
    scan: 0.6, glow: 0.3, bloom: 0.32, persist: 0.28, curve: 0.1, bezel: 0.22,
  },
};

export const CRTS: Record<string, ParamMap> = {
  'Consumer TV (Slot Mask)': {
    scan: 0.6, mask: 0.45, maskT: 1, curve: 0.09, glow: 0.3, bloom: 0.35, crtSag: 0.22, persist: 0.18,
    conv: 0.5, bezel: 0.25, glare: 0.15, warm: 0.08, vig: 0.3, cbri: 1.15,
  },
  '1950s P4 Monochrome TV': {
    bwOn: 1, bwPureCrt: 1, bwTint: 1, scan: 0.58, mask: 0, maskT: 0, curve: 0.22,
    glow: 0.52, bloom: 0.55, bwHvSag: 0.48, persist: 0.36, conv: 0, bezel: 0.52, glare: 0.25, warm: -0.2, vig: 0.42, cbri: 1.15,
  },
  'Sony Trinitron (Aperture)': {
    scan: 0.65, mask: 0.4, maskT: 0, curve: 0.04, glow: 0.25, bloom: 0.3, crtSag: 0.1, persist: 0.14,
    conv: 0.2, bezel: 0.1, glare: 0.1, warm: -0.05, vig: 0.2, cbri: 1.2,
  },
  'PVM Studio Monitor (BVM)': {
    scan: 0.75, mask: 0.48, maskT: 0, curve: 0.02, glow: 0.22, bloom: 0.28, crtSag: 0.04, persist: 0.24,
    conv: 0.1, bezel: 0.08, glare: 0.06, warm: -0.02, vig: 0.15, cbri: 1.25,
  },
  '70s Woodgrain Curved TV': {
    scan: 0.55, mask: 0.55, maskT: 1, curve: 0.18, glow: 0.45, bloom: 0.5, crtSag: 0.52, persist: 0.38,
    conv: 1.1, bezel: 0.55, glare: 0.28, warm: 0.22, vig: 0.45, cbri: 1.12,
  },
  'Arcade 15kHz RGB': {
    scan: 0.72, mask: 0.5, maskT: 3, curve: 0.08, glow: 0.35, bloom: 0.42, crtSag: 0.16, persist: 0.16,
    conv: 0.25, bezel: 0.2, glare: 0.14, warm: 0.04, vig: 0.25, cbri: 1.25,
  },
  '90s Monitor (Shadow Mask)': {
    scan: 0.45, mask: 0.55, maskT: 2, curve: 0.06, glow: 0.2, bloom: 0.25, persist: 0.12,
    conv: 0.3, bezel: 0.15, glare: 0.12, warm: 0, vig: 0.25, cbri: 1.2, crtSag: 0.08,
  },
  '1990s Flat Trinitron (WEGA)': {
    scan: 0.68, mask: 0.42, maskT: 0, curve: 0.01, glow: 0.2, bloom: 0.22, persist: 0.14,
    conv: 0.12, bezel: 0.08, glare: 0.08, warm: -0.04, vig: 0.15, cbri: 1.24, crtSag: 0.04,
  },
  'crt-royale': {
    scan: 0.65, mask: 0.5, maskT: 1, curve: 0.1, glow: 0.5, bloom: 0.55, crtSag: 0.2, persist: 0.22,
    conv: 0.6, bezel: 0.3, glare: 0.15, warm: 0.05, vig: 0.4, cbri: 1.2,
  },
  'crt-hyllian': {
    scan: 0.5, mask: 0.3, maskT: 0, curve: 0.06, glow: 0.3, bloom: 0.25, crtSag: 0.1, persist: 0.12,
    conv: 0.2, bezel: 0.15, glare: 0.08, warm: 0, vig: 0.2, cbri: 1.1,
  },
  crtglow: {
    scan: 0.45, mask: 0.35, maskT: 1, curve: 0.08, glow: 0.9, bloom: 0.8, crtSag: 0.28, persist: 0.32,
    conv: 0.5, bezel: 0.25, glare: 0.2, warm: 0.1, vig: 0.3, cbri: 1.15,
  },
  crtsim: {
    scan: 0.6, mask: 0.4, maskT: 2, curve: 0.14, glow: 0.4, bloom: 0.45, crtSag: 0.38, persist: 0.28,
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
  const p: ParamMap = { ntscOn: 1, bwOn: 0, txtOn: 0, glitchOn: 1, crtOn: 1, audioOn: 1 };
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

export const CUSTOM_TEXT_COLORS = [
  '#f8f8fc',
  '#6bff7c',
  '#ffc14d',
  '#5eeeff',
  '#ff62b0',
  '#ff4949',
];

export const CUSTOM_TEXT_FONTS = [
  'bold {S}px "JetBrains Mono", "Courier New", monospace',
  '700 {S}px "Space Grotesk", system-ui, sans-serif',
  'bold {S}px Georgia, "Times New Roman", serif',
  'bold {S}px "Lucida Console", Monaco, monospace',
];
