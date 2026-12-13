use crate::dsp::SignalProcessor;
use crate::params::{NtscrtParams, TimelineEvent};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct NtscrtEngine {
    proc: SignalProcessor,
}

#[wasm_bindgen]
impl NtscrtEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(w: usize, h: usize) -> Self {
        Self {
            proc: SignalProcessor::new(w, h),
        }
    }

    pub fn resize(&mut self, w: usize, h: usize) {
        self.proc.resize(w, h);
    }

    pub fn process_frame(
        &mut self,
        src_rgba: &[u8],
        t: f32,
        frame_idx: u32,
        seed: i32,
        params_json: &str,
        events_json: &str,
        ntsc_on: bool,
        glitch_on: bool,
    ) -> Vec<u8> {
        let params: NtscrtParams = serde_json::from_str(params_json).unwrap_or_default();
        let events: Vec<TimelineEvent> = serde_json::from_str(events_json).unwrap_or_default();
        let out = self.proc.process_frame(
            src_rgba,
            t,
            frame_idx,
            seed,
            &params,
            &events,
            ntsc_on,
            glitch_on,
        );
        out.to_vec()
    }
}
