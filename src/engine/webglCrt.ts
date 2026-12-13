import type { ParamMap } from './presets';

const VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  // Fullscreen triangle without vertex buffer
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

// Exact WebGL2 translation of crt() + crtMaps() with zero CPU lookup arrays
const FS_CRT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uInSize;   // DW, DH
uniform vec2 uOutSize;  // OW, OH
uniform float uScale;   // S
uniform float uCurve;
uniform float uVig;
uniform float uConv;
uniform float uScan;
uniform float uMask;
uniform int uMaskT;
uniform float uGlow;
uniform float uWarm;
uniform float uCbri;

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

  float uu = uCurve > 0.0 ? u * (1.0 + v * v * uCurve) : u;
  float vv = uCurve > 0.0 ? v * (1.0 + u * u * uCurve) : v;

  if (uu < -1.0 || uu > 1.0 || vv < -1.0 || vv > 1.0) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float fx = (uu + 1.0) * 0.5 * uInSize.x - 0.5;
  float fyRaw = (vv + 1.0) * 0.5 * uInSize.y;
  float yr = clamp(floor(fyRaw), 0.0, uInSize.y - 1.0);
  float sPos = fyRaw - 0.5 / uScale;
  float dy = sPos - floor(sPos + 0.5);
  float vig = 1.0 - uVig * (u * u + v * v) * 0.35;

  vec3 col;
  if (uConv > 0.0) {
    float edge = 0.35 + 0.65 * min(1.0, length(vec2(u, v)));
    float sh = uConv * edge;
    col.r = sampleHoriz(fx - sh, yr).r;
    col.g = sampleHoriz(fx, yr).g;
    col.b = sampleHoriz(fx + sh, yr).b;
  } else {
    col = sampleHoriz(fx, yr);
  }

  col.r *= (1.0 + uWarm * 0.14);
  col.b *= (1.0 - uWarm * 0.16);

  float lum = clamp(dot(col, vec3(0.3, 0.59, 0.11)), 0.0, 1.0);
  float kk = 6.0 / (1.0 + uGlow * 2.5 * lum);
  float scanW = 1.0 - uScan + uScan * exp(-(dy * dy) * kk);

  int oyI = int(oy);
  int xI = int(ox);
  int rowOff = (uMaskT == 1) ? (((oyI & 3) >= 2) ? 1 : 0) : ((uMaskT == 2) ? (oyI & 1) : 0);
  float slotRow = (uMaskT == 1 && (oyI & 3) == 3) ? (1.0 - uMask * 0.32) : 1.0;

  float br = uCbri * (1.0 + uScan * 0.38) / max(0.05, 1.0 - uMask * 0.48);
  float w = scanW * vig * br * slotRow;

  int mx = (uMaskT == 3) ? ((xI >> 1) % 3) : ((xI + rowOff) % 3);
  float m1 = 1.0 - uMask;
  vec3 maskMul = vec3(mx == 0 ? 1.0 : m1, mx == 1 ? 1.0 : m1, mx == 2 ? 1.0 : m1);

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

// Final composite: CRT FBO + 2 additive bloom textures + glare + rounded bezel + compare split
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
      col = mix(col, vec3(1.0), clamp(g, 0.0, 1.0));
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
      col *= inside;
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
  private progMul!: WebGLProgram;
  private progCopy!: WebGLProgram;
  private progComp!: WebGLProgram;

  private texProc!: WebGLTexture;
  private texRaw!: WebGLTexture;
  private texW = 0;
  private texH = 0;

  private fboCrt: TargetFbo | null = null;
  private fboBl1: TargetFbo | null = null;
  private fboBl2: TargetFbo | null = null;

  // Cached uniform locations
  private uCrt: Record<string, WebGLUniformLocation | null> = {};
  private uMulTex: WebGLUniformLocation | null = null;
  private uCopyTex: WebGLUniformLocation | null = null;
  private uComp: Record<string, WebGLUniformLocation | null> = {};

  public readonly isWebGL2: boolean;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    if (gl) {
      this.gl = gl;
      this.isWebGL2 = true;
      this.initGL(gl);
    } else {
      this.isWebGL2 = false;
      this.fallback2d = canvas.getContext('2d');
    }
  }

  private initGL(gl: WebGL2RenderingContext) {
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    this.progCrt = createProgram(gl, VS, FS_CRT);
    this.progMul = createProgram(gl, VS_FB, FS_BLOOM_MUL);
    this.progCopy = createProgram(gl, VS_FB, FS_COPY);
    this.progComp = createProgram(gl, VS_FB, FS_COMPOSITE);

    for (const name of [
      'uTex', 'uInSize', 'uOutSize', 'uScale', 'uCurve', 'uVig',
      'uConv', 'uScan', 'uMask', 'uMaskT', 'uGlow', 'uWarm', 'uCbri',
    ]) {
      this.uCrt[name] = gl.getUniformLocation(this.progCrt, name);
    }
    this.uMulTex = gl.getUniformLocation(this.progMul, 'uTex');
    this.uCopyTex = gl.getUniformLocation(this.progCopy, 'uTex');
    for (const name of [
      'uCrt', 'uBl1', 'uBl2', 'uRaw', 'uOutSize', 'uBloom', 'uGlare', 'uBezel', 'uCmp', 'uCrtOn',
    ]) {
      this.uComp[name] = gl.getUniformLocation(this.progComp, name);
    }

    this.texProc = this.makeTex(gl, gl.NEAREST);
    this.texRaw = this.makeTex(gl, gl.NEAREST);
    this.fboBl1 = this.makeFbo(gl, 128, 96, gl.LINEAR);
    this.fboBl2 = this.makeFbo(gl, 48, 36, gl.LINEAR);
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
    if (this.fboCrt) {
      gl.deleteFramebuffer(this.fboCrt.fbo);
      gl.deleteTexture(this.fboCrt.tex);
    }
    this.fboCrt = this.makeFbo(gl, ow, oh, gl.LINEAR);
  }

  public render(
    processedPixels: Uint8ClampedArray | HTMLCanvasElement,
    rawCanvas: HTMLCanvasElement | null,
    dw: number,
    dh: number,
    scale: number,
    A: ParamMap,
    crtOn: boolean,
    bypass: boolean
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

    // Upload processed frame (only DW x DH -> ~300KB instead of ~5MB!)
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texProc);
    if (processedPixels instanceof HTMLCanvasElement) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, processedPixels);
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, dw, dh, gl.RGBA, gl.UNSIGNED_BYTE, processedPixels);
    }

    // Upload raw frame only when compare split is active
    const cmp = !bypass && A.cmp > 0 ? A.cmp : 0;
    if (cmp > 0 && rawCanvas) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.texRaw);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, rawCanvas);
    }

    const useCrt = !bypass && crtOn;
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
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const bloom = A.bloom || 0;
      if (bloom > 0 && this.fboBl1 && this.fboBl2) {
        // Highlight multiply pass -> 128x96
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBl1.fbo);
        gl.viewport(0, 0, this.fboBl1.w, this.fboBl1.h);
        gl.useProgram(this.progMul);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.fboCrt!.tex);
        gl.uniform1i(this.uMulTex, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // Downsample -> 48x36
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBl2.fbo);
        gl.viewport(0, 0, this.fboBl2.w, this.fboBl2.h);
        gl.useProgram(this.progCopy);
        gl.bindTexture(gl.TEXTURE_2D, this.fboBl1.tex);
        gl.uniform1i(this.uCopyTex, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // Final screen composite
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, ow, oh);
      gl.useProgram(this.progComp);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboCrt!.tex);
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
      gl.uniform1f(this.uComp.uBloom, A.bloom || 0);
      gl.uniform1f(this.uComp.uGlare, A.glare || 0);
      gl.uniform1f(this.uComp.uBezel, A.bezel || 0);
      gl.uniform1f(this.uComp.uCmp, cmp);
      gl.uniform1i(this.uComp.uCrtOn, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      // Bypass or CRT Off: single-pass GPU blit + optional compare split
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
    _crtOn: boolean,
    bypass: boolean
  ) {
    const ctx = this.fallback2d;
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    if (processedPixels instanceof HTMLCanvasElement) {
      ctx.drawImage(processedPixels, 0, 0, ow, oh);
    } else {
      const tmp = document.createElement('canvas');
      tmp.width = dw;
      tmp.height = dh;
      const tctx = tmp.getContext('2d')!;
      tctx.putImageData(new ImageData(new Uint8ClampedArray(processedPixels), dw, dh), 0, 0);
      ctx.drawImage(tmp, 0, 0, ow, oh);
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
    const gl = this.gl;
    if (!gl) return;
    if (this.fboCrt) {
      gl.deleteFramebuffer(this.fboCrt.fbo);
      gl.deleteTexture(this.fboCrt.tex);
    }
    if (this.fboBl1) {
      gl.deleteFramebuffer(this.fboBl1.fbo);
      gl.deleteTexture(this.fboBl1.tex);
    }
    if (this.fboBl2) {
      gl.deleteFramebuffer(this.fboBl2.fbo);
      gl.deleteTexture(this.fboBl2.tex);
    }
    gl.deleteTexture(this.texProc);
    gl.deleteTexture(this.texRaw);
    gl.deleteProgram(this.progCrt);
    gl.deleteProgram(this.progMul);
    gl.deleteProgram(this.progCopy);
    gl.deleteProgram(this.progComp);
    if (this.vao) gl.deleteVertexArray(this.vao);
  }
}
