import type { ParamMap } from './presets';

const VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  float x = float((gl_VertexID & 1) << 2) - 1.0;
  float y = float((gl_VertexID & 2) << 1) - 1.0;
  vUv = vec2(x * 0.5 + 0.5, 0.5 - y * 0.5);
  gl_Position = vec4(x, y, 0.0, 1.0);
}`;

const VS_FB = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  float x = float((gl_VertexID & 1) << 2) - 1.0;
  float y = float((gl_VertexID & 2) << 1) - 1.0;
  vUv = vec2(x * 0.5 + 0.5, y * 0.5 + 0.5);
  gl_Position = vec4(x, y, 0.0, 1.0);
}`;

// CRT aperture/slot/shadow mask + curvature + convergence + phosphor glow
const FS_CRT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uInSize;
uniform vec2 uOutSize;
uniform float uScale;
uniform float uCurve;
uniform float uVig;
uniform float uConv;
uniform float uScan;
uniform float uMask;
uniform int uMaskT;
uniform float uGlow;
uniform float uWarm;
uniform float uCbri;
uniform int uMono;
uniform float uHvSag;
uniform float uCornerBlur;

vec3 sampleHoriz(float fx, float yrNorm) {
  float fl = floor(fx);
  float x0 = clamp(fl, 0.0, uInSize.x - 1.0);
  float x1 = min(x0 + 1.0, uInSize.x - 1.0);
  float ax = (fx < 0.0 || fx >= uInSize.x - 1.0) ? 0.0 : (fx - fl);
  vec3 c0 = texelFetch(uTex, ivec2(int(x0), int(yrNorm)), 0).rgb;
  vec3 c1 = texelFetch(uTex, ivec2(int(x1), int(yrNorm)), 0).rgb;
  return mix(c0, c1, ax);
}

void main() {
  float ox = floor(gl_FragCoord.x);
  float oy = uOutSize.y - 1.0 - floor(gl_FragCoord.y);
  float u = (ox + 0.5) / uOutSize.x * 2.0 - 1.0;
  float v = (oy + 0.5) / uOutSize.y * 2.0 - 1.0;

  float sagScale = (uHvSag > 0.0) ? (1.0 / (1.0 + uHvSag)) : 1.0;
  float uu = (uCurve > 0.0 ? u * (1.0 + v * v * uCurve) : u) * sagScale;
  float vv = (uCurve > 0.0 ? v * (1.0 + u * u * uCurve) : v) * sagScale;

  if (uu < -1.0 || uu > 1.0 || vv < -1.0 || vv > 1.0) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float fx = (uu + 1.0) * 0.5 * uInSize.x - 0.5;
  float fyRaw = (vv + 1.0) * 0.5 * uInSize.y;
  float yr = clamp(floor(fyRaw), 0.0, uInSize.y - 1.0);
  float sPos = fyRaw - 0.5 / uScale;
  float dy = sPos - floor(sPos + 0.5);
  float r2 = u * u + v * v;
  float vig = 1.0 - uVig * r2 * 0.35;

  float defocus = (uMono == 1)
    ? (clamp(r2 * 0.65, 0.0, 1.0) * uCornerBlur * 1.65 + uHvSag * 7.5)
    : (uHvSag * 2.2);

  vec3 col;
  if (uMono == 0 && uConv > 0.0) {
    float edge = 0.35 + 0.65 * min(1.0, length(vec2(u, v)));
    float sh = uConv * edge;
    col.r = sampleHoriz(fx - sh, yr).r;
    col.g = sampleHoriz(fx, yr).g;
    col.b = sampleHoriz(fx + sh, yr).b;
  } else if (defocus > 0.08) {
    // Peripheral spot defocusing (electron beam widens toward tube corners / during HV sag)
    col = sampleHoriz(fx, yr) * 0.52
      + sampleHoriz(fx - defocus, yr) * 0.24
      + sampleHoriz(fx + defocus, yr) * 0.24;
  } else {
    col = sampleHoriz(fx, yr);
  }

  if (uMono == 0) {
    col.r *= (1.0 + uWarm * 0.14);
    col.b *= (1.0 - uWarm * 0.16);
  }

  float lum = clamp(dot(col, vec3(0.3, 0.59, 0.11)), 0.0, 1.0);
  float kk = (6.0 / (1.0 + (uGlow * 2.5 + uHvSag * 3.0) * lum)) / (1.0 + defocus * 0.55);
  float scanW = 1.0 - uScan + uScan * exp(-(dy * dy) * kk);

  int oyI = int(oy);
  int xI = int(ox);
  float effMask = (uMono == 1) ? 0.0 : uMask;
  int rowOff = (uMaskT == 1) ? (((oyI & 3) >= 2) ? 1 : 0) : ((uMaskT == 2) ? (oyI & 1) : 0);
  float slotRow = (uMaskT == 1 && (oyI & 3) == 3) ? (1.0 - effMask * 0.32) : 1.0;

  float hvBoost = (uMono == 1) ? (1.0 + uHvSag * 0.65) : (1.0 + uHvSag * 0.35);
  float br = uCbri * hvBoost * (1.0 + uScan * 0.38) / max(0.05, 1.0 - effMask * 0.48);
  float w = scanW * vig * br * slotRow;

  int mx = (uMaskT == 3) ? ((xI >> 1) % 3) : ((xI + rowOff) % 3);
  float m1 = 1.0 - effMask;
  vec3 maskMul = (uMono == 1)
    ? vec3(1.0)
    : vec3(mx == 0 ? 1.0 : m1, mx == 1 ? 1.0 : m1, mx == 2 ? 1.0 : m1);

  fragColor = vec4(clamp(col * w * maskMul, 0.0, 1.0), 1.0);
}`;

const FS_BLOOM_MUL = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex;
void main() {
  vec3 c = texture(uTex, vUv).rgb;
  fragColor = vec4(c * c, 1.0);
}`;

const FS_COPY = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex;
void main() {
  fragColor = texture(uTex, vUv);
}`;

const FS_PERSIST = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uCurr;
uniform sampler2D uPrev;
uniform float uPersist;
void main() {
  vec3 curr = texture(uCurr, vUv).rgb;
  vec3 prev = texture(uPrev, vUv).rgb;
  // Asymmetric phosphor decay: bright trails persist longer than dark areas
  vec3 trail = prev * (uPersist * vec3(0.92, 0.96, 0.88));
  fragColor = vec4(max(curr, trail * 0.92 + curr * 0.14), 1.0);
}`;

// Final composite: CRT FBO + phosphor persistence + 2 additive bloom textures + glass reflection + bezel + split
const FS_COMPOSITE = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uCrt;
uniform sampler2D uBl1;
uniform sampler2D uBl2;
uniform sampler2D uRaw;
uniform vec2 uOutSize;
uniform float uBloom;
uniform float uGlare;
uniform float uBezel;
uniform float uCmp;
uniform int uCrtOn;

void main() {
  vec2 uvTop = vec2(vUv.x, 1.0 - vUv.y);
  vec3 col;

  if (uCrtOn == 1) {
    col = texture(uCrt, vUv).rgb;
    if (uBloom > 0.0) {
      vec3 b1 = texture(uBl1, vUv).rgb;
      vec3 b2 = texture(uBl2, vUv).rgb;
      col += b1 * (uBloom * 0.5) + b2 * (uBloom * 0.45);
    }
    if (uGlare > 0.0) {
      vec2 p = vec2(uvTop.x * uOutSize.x, uvTop.y * uOutSize.y);
      vec2 c0 = vec2(uOutSize.x * 0.26, uOutSize.y * 0.22);
      vec2 c1 = vec2(uOutSize.x * 0.34, uOutSize.y * 0.30);
      float rad = max(uOutSize.x, uOutSize.y) * 0.65;
      float d = length(p - mix(c0, c1, 0.5)) / rad;
      float g = d < 0.5
        ? mix(uGlare * 0.15, uGlare * 0.03, d * 2.0)
        : mix(uGlare * 0.03, 0.0, clamp((d - 0.5) * 2.0, 0.0, 1.0));
      // Subtle diagonal glass tube sheen
      float sheen = exp(-pow((uvTop.x * 0.8 + uvTop.y * 0.5 - 0.42) * 5.2, 2.0)) * uGlare * 0.045;
      col = mix(col, vec3(0.96, 0.98, 1.0), clamp(g + sheen, 0.0, 1.0));
    }
    if (uBezel > 0.0) {
      float m = min(uOutSize.x, uOutSize.y);
      float pad = uBezel * m * 0.015;
      float rad = uBezel * m * 0.14;
      vec2 p = vec2(uvTop.x * uOutSize.x, uvTop.y * uOutSize.y);
      vec2 center = uOutSize * 0.5;
      vec2 halfBox = uOutSize * 0.5 - vec2(pad + rad);
      vec2 q = abs(p - center) - max(halfBox, vec2(0.0));
      float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rad;
      float inside = 1.0 - smoothstep(-1.0, 0.5, dist);
      // Faint inner tube bevel reflection right along bezel edge
      float rim = smoothstep(-2.5, -0.5, dist) * inside * uBezel * 0.12;
      col = col * inside + vec3(rim * 0.85, rim * 0.9, rim);
    }
  } else {
    col = texture(uCrt, uvTop).rgb;
  }

  if (uCmp > 0.0) {
    float splitX = uOutSize.x * uCmp;
    float px = uvTop.x * uOutSize.x;
    if (px < splitX) {
      col = texture(uRaw, uvTop).rgb;
    }
    if (abs(px - splitX) <= 1.0) {
      col = vec3(1.0);
    }
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// Single-pass zero-FBO CRT shader for Pentium 4 / low-VRAM integrated GPUs
const FS_CRT_LITE = `#version 300 es
precision mediump float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform sampler2D uRaw;
uniform vec2 uInSize;
uniform vec2 uOutSize;
uniform float uScale;
uniform float uCurve;
uniform float uVig;
uniform float uConv;
uniform float uScan;
uniform float uMask;
uniform int uMaskT;
uniform float uGlow;
uniform float uWarm;
uniform float uCbri;
uniform int uMono;
uniform float uHvSag;
uniform float uBezel;
uniform float uCmp;
uniform int uCrtOn;

vec3 sampleHorizLite(float fx, float yrNorm) {
  float fl = floor(fx);
  float x0 = clamp(fl, 0.0, uInSize.x - 1.0);
  float x1 = min(x0 + 1.0, uInSize.x - 1.0);
  float ax = (fx < 0.0 || fx >= uInSize.x - 1.0) ? 0.0 : (fx - fl);
  vec3 c0 = texelFetch(uTex, ivec2(int(x0), int(yrNorm)), 0).rgb;
  vec3 c1 = texelFetch(uTex, ivec2(int(x1), int(yrNorm)), 0).rgb;
  return mix(c0, c1, ax);
}

void main() {
  float ox = floor(gl_FragCoord.x);
  float oy = uOutSize.y - 1.0 - floor(gl_FragCoord.y);
  vec2 uvTop = vec2((ox + 0.5) / uOutSize.x, (oy + 0.5) / uOutSize.y);

  vec3 col;
  if (uCrtOn == 1) {
    float u = uvTop.x * 2.0 - 1.0;
    float v = uvTop.y * 2.0 - 1.0;
    float sagScale = (uHvSag > 0.0) ? (1.0 / (1.0 + uHvSag)) : 1.0;
    float uu = (uCurve > 0.0 ? u * (1.0 + v * v * uCurve) : u) * sagScale;
    float vv = (uCurve > 0.0 ? v * (1.0 + u * u * uCurve) : v) * sagScale;

    if (uu < -1.0 || uu > 1.0 || vv < -1.0 || vv > 1.0) {
      col = vec3(0.0);
    } else {
      float fx = (uu + 1.0) * 0.5 * uInSize.x - 0.5;
      float fyRaw = (vv + 1.0) * 0.5 * uInSize.y;
      float yr = clamp(floor(fyRaw), 0.0, uInSize.y - 1.0);
      float sPos = fyRaw - 0.5 / uScale;
      float dy = sPos - floor(sPos + 0.5);
      float vig = 1.0 - uVig * (u * u + v * v) * 0.35;

      if (uMono == 0 && uConv > 0.0) {
        float sh = uConv * (0.35 + 0.65 * min(1.0, length(vec2(u, v))));
        col.r = sampleHorizLite(fx - sh, yr).r;
        col.g = sampleHorizLite(fx, yr).g;
        col.b = sampleHorizLite(fx + sh, yr).b;
      } else {
        col = sampleHorizLite(fx, yr);
      }

      if (uMono == 0) {
        col.r *= (1.0 + uWarm * 0.14);
        col.b *= (1.0 - uWarm * 0.16);
      }

      float lum = clamp(dot(col, vec3(0.3, 0.59, 0.11)), 0.0, 1.0);
      float kk = 6.0 / (1.0 + (uGlow * 2.5 + uHvSag * 3.0) * lum);
      float scanW = 1.0 - uScan + uScan * exp(-(dy * dy) * kk);

      int oyI = int(oy);
      int xI = int(ox);
      float effMask = (uMono == 1) ? 0.0 : uMask;
      int rowOff = (uMaskT == 1) ? (((oyI & 3) >= 2) ? 1 : 0) : ((uMaskT == 2) ? (oyI & 1) : 0);
      float br = uCbri * (1.0 + uHvSag * 0.35) * (1.0 + uScan * 0.38) / max(0.05, 1.0 - effMask * 0.48);
      int mx = (uMaskT == 3) ? ((xI >> 1) % 3) : ((xI + rowOff) % 3);
      float m1 = 1.0 - effMask;
      vec3 maskMul = (uMono == 1)
        ? vec3(1.0)
        : vec3(mx == 0 ? 1.0 : m1, mx == 1 ? 1.0 : m1, mx == 2 ? 1.0 : m1);

      col = col * (scanW * vig * br) * maskMul;

      if (uBezel > 0.0) {
        float m = min(uOutSize.x, uOutSize.y);
        float pad = uBezel * m * 0.015;
        float rad = uBezel * m * 0.14;
        vec2 p = vec2(uvTop.x * uOutSize.x, uvTop.y * uOutSize.y);
        vec2 halfBox = uOutSize * 0.5 - vec2(pad + rad);
        vec2 q = abs(p - uOutSize * 0.5) - max(halfBox, vec2(0.0));
        float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rad;
        col *= 1.0 - smoothstep(-1.0, 0.5, dist);
      }
    }
  } else {
    col = texture(uTex, uvTop).rgb;
  }

  if (uCmp > 0.0) {
    float splitX = uOutSize.x * uCmp;
    float px = uvTop.x * uOutSize.x;
    if (px < splitX) col = texture(uRaw, uvTop).rgb;
    if (abs(px - splitX) <= 1.0) col = vec3(1.0);
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Shader error: ${info}`);
  }
  return s;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const p = gl.createProgram()!;
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error(`Program link error: ${info}`);
  }
  return p;
}

interface TargetFbo {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

export class WebGLCrtRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private fallback2d: CanvasRenderingContext2D | null = null;
  private vao: WebGLVertexArrayObject | null = null;

  private progCrt!: WebGLProgram;
  private progCrtLite!: WebGLProgram;
  private progMul!: WebGLProgram;
  private progCopy!: WebGLProgram;
  private progPersist!: WebGLProgram;
  private progComp!: WebGLProgram;

  private texProc!: WebGLTexture;
  private texRaw!: WebGLTexture;
  private texW = 0;
  private texH = 0;

  private fboCrt: TargetFbo | null = null;
  private fboPersistA: TargetFbo | null = null;
  private fboPersistB: TargetFbo | null = null;
  private persistIdx = 0;
  private hasPersistFrame = false;

  private fboBl1: TargetFbo | null = null;
  private fboBl2: TargetFbo | null = null;

  // Persistent reusable 2D fallback surface (zero per-frame canvas/ImageData allocations)
  private tmp2dCanvas: HTMLCanvasElement | null = null;
  private tmp2dCtx: CanvasRenderingContext2D | null = null;
  private tmp2dImg: ImageData | null = null;

  private uCrt: Record<string, WebGLUniformLocation | null> = {};
  private uCrtLite: Record<string, WebGLUniformLocation | null> = {};
  private uMulTex: WebGLUniformLocation | null = null;
  private uCopyTex: WebGLUniformLocation | null = null;
  private uPersist: Record<string, WebGLUniformLocation | null> = {};
  private uComp: Record<string, WebGLUniformLocation | null> = {};

  public readonly isWebGL2: boolean;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });

    if (gl) {
      this.gl = gl;
      this.isWebGL2 = true;
      this.initGL(gl);
    } else {
      this.isWebGL2 = false;
      this.fallback2d = canvas.getContext('2d', { alpha: false });
    }
  }

  private initGL(gl: WebGL2RenderingContext) {
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    this.progCrt = createProgram(gl, VS, FS_CRT);
    this.progCrtLite = createProgram(gl, VS_FB, FS_CRT_LITE);
    this.progMul = createProgram(gl, VS_FB, FS_BLOOM_MUL);
    this.progCopy = createProgram(gl, VS_FB, FS_COPY);
    this.progPersist = createProgram(gl, VS_FB, FS_PERSIST);
    this.progComp = createProgram(gl, VS_FB, FS_COMPOSITE);

    for (const name of [
      'uTex', 'uInSize', 'uOutSize', 'uScale', 'uCurve', 'uVig',
      'uConv', 'uScan', 'uMask', 'uMaskT', 'uGlow', 'uWarm', 'uCbri', 'uMono', 'uHvSag', 'uCornerBlur',
    ]) {
      this.uCrt[name] = gl.getUniformLocation(this.progCrt, name);
    }
    for (const name of [
      'uTex', 'uRaw', 'uInSize', 'uOutSize', 'uScale', 'uCurve', 'uVig',
      'uConv', 'uScan', 'uMask', 'uMaskT', 'uGlow', 'uWarm', 'uCbri', 'uMono', 'uHvSag',
      'uBezel', 'uCmp', 'uCrtOn',
    ]) {
      this.uCrtLite[name] = gl.getUniformLocation(this.progCrtLite, name);
    }
    this.uMulTex = gl.getUniformLocation(this.progMul, 'uTex');
    this.uCopyTex = gl.getUniformLocation(this.progCopy, 'uTex');
    for (const name of ['uCurr', 'uPrev', 'uPersist']) {
      this.uPersist[name] = gl.getUniformLocation(this.progPersist, name);
    }
    for (const name of [
      'uCrt', 'uBl1', 'uBl2', 'uRaw', 'uOutSize', 'uBloom', 'uGlare', 'uBezel', 'uCmp', 'uCrtOn',
    ]) {
      this.uComp[name] = gl.getUniformLocation(this.progComp, name);
    }

    this.texProc = this.makeTex(gl, gl.NEAREST);
    this.texRaw = this.makeTex(gl, gl.NEAREST);
  }

  private makeTex(gl: WebGL2RenderingContext, filter: number): WebGLTexture {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private makeFbo(gl: WebGL2RenderingContext, w: number, h: number, filter: number): TargetFbo {
    const tex = this.makeTex(gl, filter);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, w, h };
  }

  private deleteFbo(gl: WebGL2RenderingContext, t: TargetFbo | null): null {
    if (t) {
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.tex);
    }
    return null;
  }

  private ensureInputTextures(gl: WebGL2RenderingContext, dw: number, dh: number) {
    if (this.texW === dw && this.texH === dh) return;
    this.texW = dw;
    this.texH = dh;
    gl.bindTexture(gl.TEXTURE_2D, this.texProc);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, dw, dh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindTexture(gl.TEXTURE_2D, this.texRaw);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, dw, dh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  private ensureCrtFbo(gl: WebGL2RenderingContext, ow: number, oh: number) {
    if (this.fboCrt && this.fboCrt.w === ow && this.fboCrt.h === oh) return;
    this.fboCrt = this.deleteFbo(gl, this.fboCrt);
    this.fboCrt = this.makeFbo(gl, ow, oh, gl.LINEAR);
  }

  private ensurePersistFbos(gl: WebGL2RenderingContext, ow: number, oh: number, active: boolean) {
    if (!active) {
      if (this.fboPersistA || this.fboPersistB) {
        this.fboPersistA = this.deleteFbo(gl, this.fboPersistA);
        this.fboPersistB = this.deleteFbo(gl, this.fboPersistB);
        this.hasPersistFrame = false;
      }
      return;
    }
    if (
      this.fboPersistA &&
      this.fboPersistB &&
      this.fboPersistA.w === ow &&
      this.fboPersistA.h === oh
    ) {
      return;
    }
    this.fboPersistA = this.deleteFbo(gl, this.fboPersistA);
    this.fboPersistB = this.deleteFbo(gl, this.fboPersistB);
    this.fboPersistA = this.makeFbo(gl, ow, oh, gl.LINEAR);
    this.fboPersistB = this.makeFbo(gl, ow, oh, gl.LINEAR);
    this.hasPersistFrame = false;
  }

  public resetPersistence() {
    this.hasPersistFrame = false;
  }

  private releaseHeavyFbos(gl: WebGL2RenderingContext) {
    this.fboCrt = this.deleteFbo(gl, this.fboCrt);
    this.fboPersistA = this.deleteFbo(gl, this.fboPersistA);
    this.fboPersistB = this.deleteFbo(gl, this.fboPersistB);
    this.fboBl1 = this.deleteFbo(gl, this.fboBl1);
    this.fboBl2 = this.deleteFbo(gl, this.fboBl2);
    this.hasPersistFrame = false;
  }

  public render(
    processedPixels: Uint8ClampedArray | HTMLCanvasElement,
    rawCanvas: HTMLCanvasElement | null,
    dw: number,
    dh: number,
    scale: number,
    A: ParamMap,
    crtOn: boolean,
    bypass: boolean,
    hvSag = 0,
    liteMode = false
  ) {
    const ow = dw * scale;
    const oh = dh * scale;
    if (this.canvas.width !== ow || this.canvas.height !== oh) {
      this.canvas.width = ow;
      this.canvas.height = oh;
    }

    const gl = this.gl;
    if (!gl) {
      this.renderFallback2d(processedPixels, rawCanvas, dw, dh, ow, oh, A, crtOn, bypass);
      return;
    }

    gl.bindVertexArray(this.vao);
    this.ensureInputTextures(gl, dw, dh);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texProc);
    if (processedPixels instanceof HTMLCanvasElement) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, processedPixels);
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, dw, dh, gl.RGBA, gl.UNSIGNED_BYTE, processedPixels);
    }

    const cmp = !bypass && A.cmp > 0 ? A.cmp : 0;
    if (cmp > 0 && rawCanvas) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.texRaw);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, rawCanvas);
    }

    const useCrt = !bypass && crtOn;

    // Single-pass zero-FBO path for Pentium 4 / 2GB RAM / low-VRAM GPUs
    if (liteMode) {
      if (this.fboCrt || this.fboPersistA || this.fboBl1) {
        this.releaseHeavyFbos(gl);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progCrtLite);
      gl.uniform1i(this.uCrtLite.uTex, 0);
      gl.uniform1i(this.uCrtLite.uRaw, 3);
      gl.uniform2f(this.uCrtLite.uInSize, dw, dh);
      gl.uniform2f(this.uCrtLite.uOutSize, ow, oh);
      gl.uniform1f(this.uCrtLite.uScale, scale);
      gl.uniform1f(this.uCrtLite.uCurve, A.curve || 0);
      gl.uniform1f(this.uCrtLite.uVig, A.vig || 0);
      gl.uniform1f(this.uCrtLite.uConv, A.conv || 0);
      gl.uniform1f(this.uCrtLite.uScan, A.scan || 0);
      gl.uniform1f(this.uCrtLite.uMask, A.mask || 0);
      gl.uniform1i(this.uCrtLite.uMaskT, Math.round(A.maskT) || 0);
      gl.uniform1f(this.uCrtLite.uGlow, A.glow || 0);
      gl.uniform1f(this.uCrtLite.uWarm, A.warm || 0);
      gl.uniform1f(this.uCrtLite.uCbri, A.cbri ?? 1.1);
      gl.uniform1i(this.uCrtLite.uMono, A.bwOn > 0.5 && (A.bwPureCrt ?? 1) > 0.5 ? 1 : 0);
      gl.uniform1f(this.uCrtLite.uHvSag, hvSag);
      gl.uniform1f(this.uCrtLite.uBezel, A.bezel || 0);
      gl.uniform1f(this.uCrtLite.uCmp, cmp);
      gl.uniform1i(this.uCrtLite.uCrtOn, useCrt ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return;
    }

    if (useCrt) {
      this.ensureCrtFbo(gl, ow, oh);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboCrt!.fbo);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progCrt);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texProc);
      gl.uniform1i(this.uCrt.uTex, 0);
      gl.uniform2f(this.uCrt.uInSize, dw, dh);
      gl.uniform2f(this.uCrt.uOutSize, ow, oh);
      gl.uniform1f(this.uCrt.uScale, scale);
      gl.uniform1f(this.uCrt.uCurve, A.curve || 0);
      gl.uniform1f(this.uCrt.uVig, A.vig || 0);
      gl.uniform1f(this.uCrt.uConv, A.conv || 0);
      gl.uniform1f(this.uCrt.uScan, A.scan || 0);
      gl.uniform1f(this.uCrt.uMask, A.mask || 0);
      gl.uniform1i(this.uCrt.uMaskT, Math.round(A.maskT) || 0);
      gl.uniform1f(this.uCrt.uGlow, A.glow || 0);
      gl.uniform1f(this.uCrt.uWarm, A.warm || 0);
      gl.uniform1f(this.uCrt.uCbri, A.cbri ?? 1.1);
      gl.uniform1i(this.uCrt.uMono, A.bwOn > 0.5 && (A.bwPureCrt ?? 1) > 0.5 ? 1 : 0);
      gl.uniform1f(this.uCrt.uHvSag, hvSag);
      gl.uniform1f(this.uCrt.uCornerBlur, A.bwCornerBlur ?? 0.42);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // GPU Phosphor Persistence ping-pong FBO (allocated only when persist > 0)
      const persist = Math.max(0, Math.min(0.85, A.persist || 0));
      this.ensurePersistFbos(gl, ow, oh, persist > 0.01);
      let crtOutTex = this.fboCrt!.tex;
      if (persist > 0.01 && this.fboPersistA && this.fboPersistB) {
        const dst = this.persistIdx === 0 ? this.fboPersistA : this.fboPersistB;
        const prev = this.persistIdx === 0 ? this.fboPersistB : this.fboPersistA;
        if (!this.hasPersistFrame) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
          gl.viewport(0, 0, ow, oh);
          gl.useProgram(this.progCopy);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.fboCrt!.tex);
          gl.uniform1i(this.uCopyTex, 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          this.hasPersistFrame = true;
        } else {
          gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
          gl.viewport(0, 0, ow, oh);
          gl.useProgram(this.progPersist);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.fboCrt!.tex);
          gl.uniform1i(this.uPersist.uCurr, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, prev.tex);
          gl.uniform1i(this.uPersist.uPrev, 1);
          gl.uniform1f(this.uPersist.uPersist, persist);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        crtOutTex = dst.tex;
        this.persistIdx ^= 1;
      }

      const bloom = A.bloom || 0;
      if (bloom > 0) {
        if (!this.fboBl1) this.fboBl1 = this.makeFbo(gl, 128, 96, gl.LINEAR);
        if (!this.fboBl2) this.fboBl2 = this.makeFbo(gl, 48, 36, gl.LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBl1.fbo);
        gl.viewport(0, 0, this.fboBl1.w, this.fboBl1.h);
        gl.useProgram(this.progMul);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, crtOutTex);
        gl.uniform1i(this.uMulTex, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBl2.fbo);
        gl.viewport(0, 0, this.fboBl2.w, this.fboBl2.h);
        gl.useProgram(this.progCopy);
        gl.bindTexture(gl.TEXTURE_2D, this.fboBl1.tex);
        gl.uniform1i(this.uCopyTex, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progComp);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, crtOutTex);
      gl.uniform1i(this.uComp.uCrt, 0);
      if (this.fboBl1) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.fboBl1.tex);
        gl.uniform1i(this.uComp.uBl1, 1);
      }
      if (this.fboBl2) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.fboBl2.tex);
        gl.uniform1i(this.uComp.uBl2, 2);
      }
      gl.uniform1i(this.uComp.uRaw, 3);
      gl.uniform2f(this.uComp.uOutSize, ow, oh);
      gl.uniform1f(this.uComp.uBloom, bloom);
      gl.uniform1f(this.uComp.uGlare, A.glare || 0);
      gl.uniform1f(this.uComp.uBezel, A.bezel || 0);
      gl.uniform1f(this.uComp.uCmp, cmp);
      gl.uniform1i(this.uComp.uCrtOn, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progComp);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texProc);
      gl.uniform1i(this.uComp.uCrt, 0);
      gl.uniform1i(this.uComp.uRaw, 3);
      gl.uniform2f(this.uComp.uOutSize, ow, oh);
      gl.uniform1f(this.uComp.uBloom, 0);
      gl.uniform1f(this.uComp.uGlare, 0);
      gl.uniform1f(this.uComp.uBezel, 0);
      gl.uniform1f(this.uComp.uCmp, cmp);
      gl.uniform1i(this.uComp.uCrtOn, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  private renderFallback2d(
    processedPixels: Uint8ClampedArray | HTMLCanvasElement,
    rawCanvas: HTMLCanvasElement | null,
    dw: number,
    dh: number,
    ow: number,
    oh: number,
    A: ParamMap,
    crtOn: boolean,
    bypass: boolean
  ) {
    const ctx = this.fallback2d;
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    if (processedPixels instanceof HTMLCanvasElement) {
      ctx.drawImage(processedPixels, 0, 0, ow, oh);
    } else {
      if (!this.tmp2dCanvas) {
        this.tmp2dCanvas = document.createElement('canvas');
        this.tmp2dCtx = this.tmp2dCanvas.getContext('2d');
      }
      if (this.tmp2dCanvas.width !== dw || this.tmp2dCanvas.height !== dh) {
        this.tmp2dCanvas.width = dw;
        this.tmp2dCanvas.height = dh;
        this.tmp2dImg = null;
      }
      if (this.tmp2dCtx) {
        if (!this.tmp2dImg) this.tmp2dImg = this.tmp2dCtx.createImageData(dw, dh);
        this.tmp2dImg.data.set(processedPixels);
        this.tmp2dCtx.putImageData(this.tmp2dImg, 0, 0);
        ctx.drawImage(this.tmp2dCanvas, 0, 0, ow, oh);
      }
    }
    if (!bypass && crtOn && (A.scan || 0) > 0.12 && oh >= dh * 2) {
      // Lightweight 2D scanline pass for legacy non-WebGL2 GPUs
      ctx.fillStyle = `rgba(0,0,0,${Math.min(0.45, (A.scan || 0) * 0.42)})`;
      const stepY = Math.max(2, Math.round(oh / dh));
      for (let y = 1; y < oh; y += stepY) {
        ctx.fillRect(0, y, ow, 1);
      }
    }
    if (!bypass && A.cmp > 0 && rawCanvas) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, ow * A.cmp, oh);
      ctx.clip();
      ctx.drawImage(rawCanvas, 0, 0, ow, oh);
      ctx.restore();
      ctx.fillStyle = '#fff';
      ctx.fillRect(ow * A.cmp - 1, 0, 2, oh);
    }
  }

  public dispose() {
    this.tmp2dCanvas = null;
    this.tmp2dCtx = null;
    this.tmp2dImg = null;
    const gl = this.gl;
    if (!gl) return;
    this.releaseHeavyFbos(gl);
    gl.deleteTexture(this.texProc);
    gl.deleteTexture(this.texRaw);
    gl.deleteProgram(this.progCrt);
    gl.deleteProgram(this.progCrtLite);
    gl.deleteProgram(this.progMul);
    gl.deleteProgram(this.progCopy);
    gl.deleteProgram(this.progPersist);
    gl.deleteProgram(this.progComp);
    if (this.vao) gl.deleteVertexArray(this.vao);
  }
}
