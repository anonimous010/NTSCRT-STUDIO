# NTSCRT Studio — Real-Time NTSC, VHS & Vintage CRT Analog Signal Simulator

[![GitHub Actions Build Status](https://github.com/anonimous010/NTSCRT-STUDIO/actions/workflows/build-release.yml/badge.svg)](https://github.com/anonimous010/NTSCRT-STUDIO/actions/workflows/build-release.yml)
[![GitHub Release](https://img.shields.io/github/v/release/anonimous010/NTSCRT-STUDIO?style=flat)](https://github.com/anonimous010/NTSCRT-STUDIO/releases)
[![Rust + WASM SIMD](https://img.shields.io/badge/Rust-WASM%20SIMD-orange?logo=rust&logoColor=white)](https://github.com/PabloEmir/ntscrt)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://github.com/PabloEmir/ntscrt)
[![HTML5](https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white)](https://github.com/PabloEmir/ntscrt)
[![CSS3](https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white)](https://github.com/PabloEmir/ntscrt)
[![Tauri](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)](https://github.com/PabloEmir/ntscrt)
![NTSCRT STUDIO](https://img.shields.io/badge/NTSCRT%20STUDIO-black?style=flat)

**NTSCRT Studio** is a real-time **NTSC simulator**, **VHS effect** processor, **CRT shader** studio, and **analog TV filter** for video and images. It recreates composite artifacts, VHS tape distortion, RF noise, scanlines, phosphor glow, halation, CRT curvature, and sync instability in Rust and WebGL2.

The app is written in **Rust**, **TypeScript**, and **Tauri**. Its browser build can use **WebAssembly (WASM SIMD)**, and the desktop build uses Tauri v2. It also includes an independent vintage **black-and-white television** mode with 1940s–1960s eras, P4 phosphor, tube lag, grain, multipath ghosts, hum bars, and other monochrome CRT effects. Timeline keyframes, live transport triggers, and MP4/WebM export are included.

## Key Features

- NTSC composite (CVBS) and clean S-Video / S-VHS (Y/C) signal paths with dot crawl, 2D comb filter, and cross-color rainbowing
- VHS (SP, LP, EP/SLP) and S-VHS Hi-Band controls for FM $f^2$ high-frequency noise, overmodulation sparklies, 4:1:1 color-under chroma bleed/delay, 1H azimuth comb, tracking, and 1H DOC dropouts
- RF VHF/UHF antenna simulation: VSB/IF Nyquist roll-off, fine-tuning detune hue/920 kHz audio beat, thermal AWGN snow, negative AM impulse bursts, dual multipath ghosts, and AGC flutter
- Decade-calibrated presets for 1970s RF/early VHS, 1980s cable/EP rentals/camcorders, and 1990s VHS HQ/S-VHS/S-Video consoles
- 1940s–1960s B&W film and television mode with P4 phosphor tone
- CRT curvature, phosphor masks, RGB convergence, HV beam blooming sag, scanlines, bloom, persistence, glare, and bezel
- Aperture grille, slot mask, shadow mask, and wide grille CRT masks
- Keyframe editing at the playback position
- Live timeline triggers for track, scan, vertical hold, horizontal hold, and audio events
- Custom text overlays and VCR-style OSD presets
- PNG still capture and MP4/WebM video export
- WebAssembly acceleration in the browser and native Tauri desktop builds

## Screenshots

## Screenshots

![NTSCRT Studio example](EXAMPLE1.PNG)

![NTSCRT Studio example](EXAMPLE2.PNG)

## Download

Download the desktop builds and web bundle from [GitHub Releases](https://github.com/anonimous010/NTSCRT-STUDIO/releases):

- Windows x64 portable executable: `NTSCRT-portable_x64.exe`
- Windows x64 installer: `NTSCRT_0.3.1_x64-setup.exe`
- Linux x64 AppImage: `NTSCRT_0.3.1_amd64.AppImage`
- Linux x64 Debian package: `NTSCRT_0.3.1_amd64.deb`
- macOS Apple Silicon (arm64): `NTSCRT_0.3.1_aarch64.dmg`
- macOS Intel (x64): `NTSCRT_0.3.1_x64.dmg`
- Web bundle: `NTSCRT-web-dist.zip` (and GitHub Pages when enabled)

## Quick Start

### Web App

Requirements: Node.js 22 or later.

```bash
npm install
npm run dev
```

The development server uses Vite on port `3000`.

Build the web app:

```bash
npm run build
npm run preview
```

### Rust/WASM Core

Requirements: Rust and `wasm-pack`.

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
RUSTFLAGS="-C target-feature=+simd128" wasm-pack build crates/ntscrt-core --target web --release --out-dir ../../src/wasm -- --features wasm
```

The SIMD build uses the `wasm32-unknown-unknown` target.

### Tauri Desktop

Requirements: Rust, Node.js 22, Tauri v2 platform dependencies, and the native WebView/GTK toolchain.

```bash
npm install
npx --yes @tauri-apps/cli@2 build
```

The GitHub Actions workflow builds Windows NSIS/portable `.exe`, Linux `.AppImage`/`.deb`, and macOS Apple Silicon (`arm64`) / Intel (`x64`) `.dmg` & `.app` bundles.

## Tech Stack

- **Rust** — signal processing core
- **WebAssembly SIMD** — optional browser accelerator
- **TypeScript + React** — application interface and timeline
- **WebGL2** — CRT rendering, phosphor masks, bloom, and persistence
- **WebCodecs** — MP4 and WebM video encoding
- **Tauri v2** — Windows, Linux, and macOS desktop packaging
- **Vite** — web development and builds
- **GitHub Actions** — automated testing and release builds

## Roadmap

- Additional period-specific VHS tape and B&W television presets
- Broader export format and codec selection
- More custom preset sharing and project export options

Planned items are not included in the current release unless explicitly listed in the Features section.

## Español

NTSCRT Studio recrea NTSC, VHS y televisores CRT en tiempo real. Incluye efectos monocromáticos inspirados en televisores de las décadas de 1940, 1950 y 1960, procesamiento Rust/WASM SIMD y exportación MP4/WebM.

## Links

- [GitHub Releases](https://github.com/anonimous010/NTSCRT-STUDIO/releases)
- [Build workflow](https://github.com/anonimous010/NTSCRT-STUDIO/actions/workflows/build-release.yml)
- [Repository](https://github.com/anonimous010/NTSCRT-STUDIO)

Created with ai Gemini Hydrogen 4
