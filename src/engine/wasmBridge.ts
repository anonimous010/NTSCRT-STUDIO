import type { ParamMap, TimelineEvent } from './presets';

export interface RustWasmModule {
  NtscrtEngine: new (w: number, h: number) => {
    resize(w: number, h: number): void;
    process_frame(
      srcRgba: Uint8Array,
      t: number,
      frameIdx: number,
      seed: number,
      paramsJson: string,
      eventsJson: string,
      ntscOn: boolean,
      glitchOn: boolean
    ): Uint8Array;
    free(): void;
  };
}

let loadedWasm: RustWasmModule | null = null;
let loadAttempted = false;

const wasmModules = import.meta.glob('/src/wasm/ntscrt_core.js');

/**
 * Loads the compiled Rust/WASM `ntscrt_core` module if present in `/src/wasm/ntscrt_core.js`.
 * Falls back transparently to the pooled TypeScript + WebGL2 engine when WASM hasn't been compiled locally.
 */
export async function tryLoadRustWasm(): Promise<RustWasmModule | null> {
  if (loadAttempted) return loadedWasm;
  loadAttempted = true;
  try {
    const loader = wasmModules['/src/wasm/ntscrt_core.js'];
    if (!loader) return null;
    const mod = (await loader()) as RustWasmModule & {
      default?: () => Promise<unknown>;
    };
    if (typeof mod.default === 'function') {
      await mod.default();
    }
    if (typeof mod.NtscrtEngine === 'function') {
      loadedWasm = mod;
      return loadedWasm;
    }
  } catch {
    // WASM artifact not present; pooled TS DSP + WebGL2 GPU shader runs seamlessly
  }
  return null;
}

export class RustWasmAccelerator {
  private instance: InstanceType<RustWasmModule['NtscrtEngine']> | null = null;
  private lastW = 0;
  private lastH = 0;

  public async init(): Promise<boolean> {
    const mod = await tryLoadRustWasm();
    if (!mod) return false;
    if (!this.instance) {
      this.instance = new mod.NtscrtEngine(320, 240);
      this.lastW = 320;
      this.lastH = 240;
    }
    return true;
  }

  public isReady(): boolean {
    return this.instance !== null;
  }

  public process(
    srcRgba: Uint8ClampedArray,
    w: number,
    h: number,
    t: number,
    frameIdx: number,
    seed: number,
    params: ParamMap,
    events: TimelineEvent[],
    ntscOn: boolean,
    glitchOn: boolean
  ): Uint8ClampedArray | null {
    if (!this.instance) return null;
    if (w !== this.lastW || h !== this.lastH) {
      this.instance.resize(w, h);
      this.lastW = w;
      this.lastH = h;
    }
    const input = new Uint8Array(srcRgba.buffer, srcRgba.byteOffset, srcRgba.byteLength);
    const evJson = events.length === 0 ? '[]' : JSON.stringify(events);
    const out = this.instance.process_frame(
      input,
      t,
      frameIdx,
      seed,
      JSON.stringify(params),
      evJson,
      ntscOn,
      glitchOn
    );
    return new Uint8ClampedArray(out.buffer, out.byteOffset, out.byteLength);
  }
}
