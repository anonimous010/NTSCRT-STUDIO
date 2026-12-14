use ntscrt_core::{render_crt_rgba, CrtBuffers, NtscrtParams, SignalProcessor, TimelineEvent};
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::sync::Mutex;
use tauri::State;

struct NativeEngineState {
    dsp: Mutex<SignalProcessor>,
    crt: Mutex<CrtBuffers>,
}

#[tauri::command]
async fn pick_save_path(default_name: String, ext: String) -> Result<Option<String>, String> {
    let filter_label = match ext.as_str() {
        "mp4" => "MP4 Video",
        "webm" => "WebM Video",
        "png" => "PNG Image",
        _ => "Media File",
    };
    let file = rfd::AsyncFileDialog::new()
        .set_file_name(&default_name)
        .add_filter(filter_label, &[ext.as_str()])
        .save_file()
        .await;
    Ok(file.map(|f| f.path().to_string_lossy().into_owned()))
}

#[tauri::command]
fn write_file_chunk(path: String, data: Vec<u8>, append: bool) -> Result<(), String> {
    let mut file = if append {
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .map_err(|e| e.to_string())?
    } else {
        File::create(&path).map_err(|e| e.to_string())?
    };
    file.write_all(&data).map_err(|e| e.to_string())?;
    Ok(())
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
        .invoke_handler(tauri::generate_handler![
            pick_save_path,
            write_file_chunk,
            process_frame_native
        ])
        .run(tauri::generate_context!())
        .expect("error while running NTSCRT desktop application");
}
