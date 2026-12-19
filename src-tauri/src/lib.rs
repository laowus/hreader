use std::collections::HashMap;
use std::sync::Mutex;

use tauri::ipc::Response;
use tauri::{Manager, State};

mod fonts;
mod tts;

struct OpenedFile(Mutex<HashMap<String, Vec<u8>>>);

#[tauri::command]
fn open_epub(path: String, token: String, state: State<'_, OpenedFile>) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let name = std::path::Path::new(&path)
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_string())
        .unwrap_or_else(|| {
            let ext = std::path::Path::new(&path)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("epub");
            format!("book.{}", ext)
        });
    state.0.lock().unwrap().insert(token, bytes);
    Ok(name)
}

#[tauri::command]
fn read_opened_file(token: String, state: State<'_, OpenedFile>) -> Result<Response, String> {
    let guard = state.0.lock().unwrap();
    let bytes = guard.get(&token).ok_or("No file opened")?;
    Ok(Response::new(bytes.clone()))
}

#[tauri::command]
fn release_opened_file(token: String, state: State<'_, OpenedFile>) {
    state.0.lock().unwrap().remove(&token);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(OpenedFile(Mutex::new(HashMap::new())))
        .manage(tts::init())
        .invoke_handler(tauri::generate_handler![
            open_epub,
            read_opened_file,
            release_opened_file,
            fonts::list_system_fonts,
            tts::tts_speak,
            tts::tts_cancel,
            tts::tts_available,
            tts::tts_system_voices,
            tts::tts_system_speak
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => {
                if let Some(state) = app.try_state::<tts::TtsState>() {
                    tts::shutdown(&state);
                }
            }
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Destroyed,
                ..
            } => {
                if label.starts_with("reader") {
                    let others = app.webview_windows().iter().any(|(other, win)| {
                        other != &label && win.is_visible().unwrap_or(false)
                    });
                    if !others {
                        if let Some(main) = app.get_webview_window("main") {
                            let _ = main.show();
                            let _ = main.unminimize();
                            let _ = main.set_focus();
                        }
                    }
                }
            }
            _ => {}
        });
}