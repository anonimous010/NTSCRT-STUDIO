# NTSCRT Web & Desktop (Rust + WebGL2 + Tauri)

High-speed NTSC, VHS, Glitch, and CRT video/image studio preserving the exact interface and signal pipeline of **NTSCRT Web**, upgraded for maximum speed and minimal memory usage:

- **WebGL2 GPU CRT & Halation Shader (`src/engine/webglCrt.ts`)**: Curvature, RGB subpixel convergence, scanline beam spread, phosphor masks (Aperture grille, Slot mask, Shadow mask, Wide grille), 2-pass additive halation bloom, glass glare, rounded bezel, and compare split run directly on the GPU—eliminating ~54 MB of CPU lookup maps and 1.2M-pixel CPU loops.
- **Zero-Allocation Pooled Signal DSP (`crates/ntscrt-core` + `src/engine/signalDsp.ts`)**: Pre-allocated scanline buffers with zero per-frame GC churn, direct source downscaling without intermediate 1080p canvases, and `requestVideoFrameCallback`-synchronized video playback + zero-copy WebCodecs `VideoFrame` export.
- **Rust Core (`crates/ntscrt-core`)**: Compiles both to **SIMD WebAssembly** (`--features wasm`) for the browser and to native multi-threaded (`rayon`) desktop binaries via **Tauri v2 (`src-tauri`)**.

---

## Automated GitHub Builds (`.exe` & `.AppImage`)

This repository includes `.github/workflows/build-release.yml`, which automatically tests the Rust crate, compiles the WASM accelerator, and builds:
- **Windows**: `NTSCRT-portable.exe` and NSIS installer `.exe`
- **Linux**: `.AppImage` and `.deb`

### Push to GitHub to Build Automatically
```bash
git add .
git commit -m "feat: Rust + WebGL2 accelerated NTSCRT with Tauri desktop builds"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git push -u origin main
```
Once pushed, open **Actions → Build Rust Core, Windows .exe & Linux .AppImage** in your GitHub repository to download the `.exe` and `.AppImage` artifacts (or push a tag like `git tag v0.1.0 && git push origin v0.1.0` to publish a GitHub Release automatically).

---

## Compiling Locally

### Prerequisites
- [Rust & Cargo](https://rustup.rs/) (`rustup target add wasm32-unknown-unknown`)
- [Node.js 22+](https://nodejs.org/)
- [wasm-pack](https://rustwasm.github.io/wasm-pack/installer/) (`cargo install wasm-pack`)
- Tauri CLI (`cargo install tauri-cli --version "^2"`)

### 1. Build the Rust WASM Module (Optional for Web, Auto-loaded if Present)
```bash
RUSTFLAGS="-C target-feature=+simd128" wasm-pack build crates/ntscrt-core --target web --release --out-dir ../../public/wasm -- --features wasm
```

### 2. Compile Windows `.exe` (on Windows)
Install Visual Studio Build Tools (C++ workload) and WebView2, then run:
```bash
npm install
cargo tauri build
```
Outputs:
- Portable executable: `src-tauri/target/release/ntscrt-desktop.exe`
- Installer: `src-tauri/target/release/bundle/nsis/NTSCRT_0.1.0_x64-setup.exe`

### 3. Compile Linux `.AppImage` (on Ubuntu/Debian Linux)
Install system WebKit/AppImage dependencies:
```bash
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libssl-dev libgtk-3-dev
npm install
NO_STRIP=true cargo tauri build --bundles appimage
```
Output:
- AppImage: `src-tauri/target/release/bundle/appimage/NTSCRT_0.1.0_amd64.AppImage`
