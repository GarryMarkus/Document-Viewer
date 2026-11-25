use std::fs;
use std::path::Path;
use tauri::{Manager, WindowEvent};

pub mod process_utils;
pub mod converter;
pub mod job_queue;
pub mod window_manager;

#[tauri::command]
fn check_startup_file() -> Option<String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    window_manager::extract_supported_file_from_args(&args)
}

#[tauri::command]
fn read_file_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn show_in_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        process_utils::spawn_process("explorer", ["/select,", &path])
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Ok(())
    }
}

#[tauri::command]
fn check_office_cache(app: tauri::AppHandle, path: Option<String>, filename: String) -> Option<String> {
    converter::check_cache(&app, path, filename)
}

#[tauri::command]
async fn convert_document_job(
    app: tauri::AppHandle,
    tab_id: String,
    path: Option<String>,
    filename: String,
    bytes: Option<Vec<u8>>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        job_queue::submit_job(app, tab_id, path, filename, bytes)
    }).await.unwrap_or_else(|e| Err(e.to_string()))
}

#[tauri::command]
fn cancel_conversion_job(tab_id: String) {
    job_queue::cancel_job(&tab_id);
}

#[tauri::command]
async fn convert_office_to_pdf(app: tauri::AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        converter::convert_office_to_pdf_task(app, path)
    }).await.unwrap_or_else(|e| Err(e.to_string()))
}

#[tauri::command]
async fn convert_office_bytes_to_pdf(app: tauri::AppHandle, bytes: Vec<u8>, filename: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        converter::convert_office_bytes_to_pdf_task(app, bytes, filename)
    }).await.unwrap_or_else(|e| Err(e.to_string()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(window_manager::WindowRegistry::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(file_path) = window_manager::extract_supported_file_from_args(&args.into_iter().skip(1).collect::<Vec<_>>()) {
                let name = Path::new(&file_path)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "Document".to_string());
                let _ = window_manager::open_minimal_window_internal(app, Some(file_path), name, None, None, None);
            } else if let Some(win) = app.get_webview_window("workspace").or_else(|| app.get_webview_window("main")) {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                window_manager::remove_window_from_registry(window.app_handle(), window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            check_startup_file,
            read_file_bytes,
            show_in_folder,
            check_office_cache,
            convert_document_job,
            cancel_conversion_job,
            convert_office_to_pdf,
            convert_office_bytes_to_pdf,
            window_manager::open_minimal_window,
            window_manager::register_minimal_window,
            window_manager::update_window_doc_state,
            window_manager::get_window_doc_state,
            window_manager::take_temp_file_bytes,
            window_manager::merge_windows_to_max_view,
            window_manager::take_pending_merge
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
