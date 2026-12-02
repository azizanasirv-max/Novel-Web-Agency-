use std::{env, fs, path::Path, sync::{atomic::AtomicBool, Arc}};
use tauri_app_lib::video::smart_crop::pipeline::{analyze, VisionAblationConfig};
use tauri_app_lib::video::smart_crop::vision::NativeVisionError;

fn main() {
    if let Err(e) = run() {
        eprintln!("[OpenClipper analyzer] {e}");
        std::process::exit(1);
    }
}
fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.len() != 4 {
        return Err("usage: openclipper-analyze.exe <video> <start-sec> <end-sec> <output-json>".into());
    }
    let (video, start, end, out) = (&args[0], args[1].parse::<f64>()?, args[2].parse::<f64>()?, &args[3]);
    if !Path::new(video).is_file() || !start.is_finite() || !end.is_finite() || end <= start {
        return Err("Invalid video path or analysis range.".into());
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    let mut faces = Vec::new();
    let mut subjects = Vec::new();
    eprintln!("[OpenClipper] Native WinML/DirectML analysis {start:.2}–{end:.2}s");
    let summary = analyze(
        video.clone(), start, end, Path::new(env!("CARGO_MANIFEST_DIR")),
        cancelled, true, false, VisionAblationConfig::default(),
        |update| {
            let value = serde_json::to_value(update)
                .map_err(|error| NativeVisionError::new("serialize_failed", error.to_string(), true))?;
            if let Some(items) = value.get("faceSamples").and_then(|v| v.as_array()) {
                faces.extend(items.iter().cloned());
            }
            if let Some(items) = value.get("subjectSamples").and_then(|v| v.as_array()) {
                subjects.extend(items.iter().cloned());
            }
            if let Some(percent) = value.get("percent").and_then(|v| v.as_u64()) {
                eprintln!("[OpenClipper] {percent}%");
            }
            Ok(())
        },
    )?;
    if subjects.is_empty() {
        return Err("Native analysis returned no tracked subject samples.".into());
    }
    let payload = serde_json::json!({
        "engine": "OpenClipper native WinML/DirectML + ByteTrack",
        "summary": summary,
        "faceSamples": faces,
        "subjectSamples": subjects
    });
    let output = Path::new(out);
    if let Some(parent) = output.parent() { fs::create_dir_all(parent)?; }
    fs::write(output, serde_json::to_vec_pretty(&payload)?)?;
    eprintln!("[OpenClipper] Exported {} tracked samples.", subjects.len());
    Ok(())
}
