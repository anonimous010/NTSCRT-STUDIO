pub mod crt;
pub mod dsp;
pub mod params;

#[cfg(feature = "wasm")]
pub mod wasm;

pub use crt::{render_crt_rgba, CrtBuffers, CRT_WGSL};
pub use dsp::SignalProcessor;
pub use params::{EventType, NtscrtParams, TimelineEvent};
