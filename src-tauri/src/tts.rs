use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize, Clone)]
struct TtsEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    audio: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    done: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    skipped: Option<bool>,
}

pub struct TtsState(Mutex<Option<Child>>);

fn spawn_worker(app: &AppHandle) -> Result<Child, String> {
    let dev_script = std::path::Path::new("../scripts/tts-worker.mjs");
    let resource_dir = app.path().resource_dir().ok();
    let bundled_script = resource_dir
        .as_ref()
        .map(|dir| dir.join("scripts/tts-worker.mjs"));

    let (script, modules_dir) = if dev_script.exists() {
        (dev_script.to_path_buf(), None)
    } else if let Some(p) = bundled_script.filter(|p| p.exists()) {
        let modules = resource_dir.as_ref().map(|d| d.join("node_modules"));
        (p, modules.filter(|m| m.exists()))
    } else {
        return Err("找不到朗读引擎脚本".into());
    };

    let mut cmd = Command::new("node");
    cmd.arg(&script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(dir) = modules_dir {
        cmd.arg(dir);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.spawn().map_err(|e| format!("启动朗读引擎失败: {e}"))
}

fn worker_missing(state: &TtsState) -> bool {
    let mut guard = state.0.lock().unwrap();
    match guard.as_mut() {
        Some(child) => matches!(child.try_wait(), Ok(Some(_)) | Err(_)),
        None => true,
    }
}

fn ensure_worker(app: &AppHandle, state: &TtsState) -> Result<(), String> {
    let mut guard = state.0.lock().unwrap();
    let needs_spawn = match guard.as_mut() {
        Some(child) => matches!(child.try_wait(), Ok(Some(_)) | Err(_)),
        None => true,
    };
    if !needs_spawn {
        return Ok(());
    }
    let mut child = spawn_worker(app)?;
    let Some(stdout) = child.stdout.take() else {
        return Err("朗读引擎无输出".into());
    };
    let app_for_reader = app.clone();
    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(value) = serde_json::from_str::<serde_json::Value>(trimmed) else {
                continue;
            };
            let ev = TtsEvent {
                id: value.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()),
                audio: value.get("audio").and_then(|v| v.as_str()).map(|s| s.to_string()),
                error: value.get("error").and_then(|v| v.as_str()).map(|s| s.to_string()),
                done: value.get("done").and_then(|v| v.as_bool()),
                skipped: value.get("skip").and_then(|v| v.as_bool()),
            };
            let _ = app_for_reader.emit("tts://result", ev);
        }
    });
    *guard = Some(child);
    Ok(())
}

#[tauri::command]
pub fn tts_speak(
    app: AppHandle,
    state: State<'_, TtsState>,
    id: String,
    text: String,
    voice: String,
    rate: Option<String>,
    pitch: Option<String>,
) -> Result<(), String> {
    ensure_worker(&app, &state)?;
    let payload = serde_json::json!({
        "type": "speak",
        "id": id,
        "text": text,
        "voice": voice,
        "rate": rate.unwrap_or_else(|| "+0%".into()),
        "pitch": pitch.unwrap_or_else(|| "+0Hz".into()),
    });
    let mut guard = state.0.lock().unwrap();
    let child = guard.as_mut().ok_or("朗读引擎未启动")?;
    let stdin = child.stdin.as_mut().ok_or("朗读引擎输入不可用")?;
    writeln!(stdin, "{payload}").map_err(|e| e.to_string())?;
    stdin.flush().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn tts_cancel(state: State<'_, TtsState>) -> Result<(), String> {
    let mut guard = state.0.lock().unwrap();
    if let Some(child) = guard.as_mut() {
        if let Some(stdin) = child.stdin.as_mut() {
            let _ = writeln!(stdin, "{{\"type\":\"cancel\"}}");
            let _ = stdin.flush();
        }
    }
    Ok(())
}

#[tauri::command]
pub fn tts_available(app: AppHandle, state: State<'_, TtsState>) -> bool {
    !worker_missing(&state) || spawn_worker(&app).is_ok()
}

pub fn shutdown(state: &TtsState) {
    if let Some(mut child) = state.0.lock().unwrap().take() {
        if let Some(stdin) = child.stdin.as_mut() {
            let _ = writeln!(stdin, "{{\"type\":\"cancel\"}}");
        }
        let _ = child.kill();
    }
}

pub fn init() -> TtsState {
    TtsState(Mutex::new(None))
}