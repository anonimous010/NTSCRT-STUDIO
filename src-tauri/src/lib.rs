use ntscrt_core::{render_crt_rgba, CrtBuffers, NtscrtParams, SignalProcessor, TimelineEvent};
use std::sync::Mutex;
use tauri::State;

struct NativeEngineState {
    dsp: Mutex<SignalProcessor>,
    crt: Mutex<CrtBuffers>,
}

#[tauri::command]
fn process_frame_native(
    state: State<'_, NativeEngineState>,
    src_rgba: Vec<u8>,
    dw: usize,
    dh: usize,
    scale: usize,
    t: f32,
    frame_idx: u32,
    seed: i32,
    params_json: String,
    events_json: String,
    ntsc_on: bool,
    glitch_on: bool,
    crt_on: bool,
) -> Result<Vec<u8>, String> {
    let params: NtscrtParams = serde_json::from_str(&params_json).map_err(|e| e.to_string())?;
    let events: Vec<TimelineEvent> = serde_json::from_str(&events_json).map_err(|e| e.to_string())?;

    let mut dsp = state.dsp.lock().map_err(|e| e.to_string())?;
    dsp.resize(dw, dh);
    let signal_out = if ntsc_on || glitch_on || !events.is_empty() || params.interlace.round() > 0.0 {
        dsp.process_frame(&src_rgba, t, frame_idx, seed, &params, &events, ntsc_on, glitch_on)
            .to_vec()
    } else {
        src_rgba
    };
    drop(dsp);

    if crt_on {
        let mut crt = state.crt.lock().map_err(|e| e.to_string())?;
        render_crt_rgba(&signal_out, dw, dh, scale.max(1), &params, &mut crt);
        Ok(crt.out.clone())
    } else {
        Ok(signal_out)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(NativeEngineState {
            dsp: Mutex::new(SignalProcessor::new(320, 240)),
            crt: Mutex::new(CrtBuffers::new(640, 480)),
        })
        .invoke_handler(tauri::generate_handler![process_frame_native])
        .run(tauri::generate_context!())
        .expect("error while running NTSCRT desktop application");
}
