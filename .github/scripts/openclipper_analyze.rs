use std::env;
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use tauri_app_lib::video::smart_crop::pipeline::{analyze, VisionAblationConfig};
use tauri_app_lib::video::smart_crop::vision::NativeVisionError;

fn main() {
    if let Err(error) = run() {
        eprintln!("[OpenClipper native analysis] {error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.len() != 4 {
        return Err("usage: openclipper-analyze.exe <video-path> <start-seconds> <end-seconds> <output-json>".into());
    }
    let video = &args[0];
    let start: f64 = args[1].parse()?;
    let end: f64 = args[2].parse()?;
    let output = &args[3];
    if !Path::new(video).is_file() || end <= start {
        return Err("input video or analysis range is invalid".into());
    }

    let resource_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let cancelled = Arc::new(AtomicBool::new(false));
    let mut face_samples = Vec::new();
    let mut subject_samples = Vec::new();

    eprintln!("[OpenClipper] Native detection and ByteTrack analysis: {start:.2}s–{end:.2}s");
    let summary = analyze(
        video.to_string(),
        start,
        end,
        resource_dir,
        cancelled,
        true,
        false,
        VisionAblationConfig::default(),
        |update| {
            let value = serde_json::to_value(update)
                .map_err(|e| NativeVisionError::new("serialize_failed", e.to_string(), true))?;
            if let Some(items) = value.get("faceSamples").and_then(|v| v.as_array()) {
                face_samples.extend(items.iter().cloned());
            }
            if let Some(items) = value.get("subjectSamples").and_then(|v| v.as_array()) {
                subject_samples.extend(items.iter().cloned());
            }
            if let Some(percent) = value.get("percent").and_then(|v| v.as_u64()) {
                eprintln!("[OpenClipper] {percent}%");
            }
            Ok(())
        },
    )?;

    let payload = serde_json::json!({
        "engine": "OpenClipper native WinML/DirectML pipeline",
        "summary": summary,
        "faceSamples": face_samples,
        "subjectSamples": subject_samples
    });
    let output_path = Path::new(output);
    if let Some(parent) = output_path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(output_path, serde_json::to_vec_pretty(&payload)?)?;
    eprintln!(
        "[OpenClipper] Wrote {} face samples and {} subject samples to {}",
        payload["faceSamples"].as_array().map_or(0, Vec::len),
        payload["subjectSamples"].as_array().map_or(0, Vec::len),
        output_path.display()
    );
    Ok(())
}
