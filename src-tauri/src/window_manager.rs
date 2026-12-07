use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct WindowDocState {
    pub label: String,
    pub path: Option<String>,
    pub name: String,
    pub current_page: u32,
    pub scale: f64,
    pub scroll_top: f64,
    pub temp_id: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct PendingMerge {
    pub docs: Vec<WindowDocState>,
    pub active_label: String,
}

pub struct WindowRegistry {
    pub windows: Mutex<HashMap<String, WindowDocState>>,
    pub order: Mutex<Vec<String>>,
    pub temp_bytes: Mutex<HashMap<String, Vec<u8>>>,
    pub pending_merge: Mutex<Option<PendingMerge>>,
    pub next_id: AtomicU64,
}

impl Default for WindowRegistry {
    fn default() -> Self {
        Self {
            windows: Mutex::new(HashMap::new()),
            order: Mutex::new(Vec::new()),
            temp_bytes: Mutex::new(HashMap::new()),
            pending_merge: Mutex::new(None),
            next_id: AtomicU64::new(1),
        }
    }
}

pub fn extract_supported_file_from_args(args: &[String]) -> Option<String> {
    let supported = ["pdf", "docx", "doc", "xlsx", "xls", "csv", "pptx", "ppt", "epub"];
    for arg in args {
        if arg.starts_with("--") {
            continue;
        }
        let path = Path::new(arg);
        if path.exists() && path.is_file() {
            if let Some(ext) = path.extension() {
                let ext_lower = ext.to_string_lossy().to_lowercase();
                if supported.contains(&ext_lower.as_str()) {
                    return Some(arg.clone());
                }
            }
        }
    }
    None
}

pub fn open_minimal_window_internal(
    app: &AppHandle,
    path: Option<String>,
    name: String,
    bytes: Option<Vec<u8>>,
    last_page: Option<u32>,
    last_scroll_top: Option<f64>,
) -> Result<String, String> {
    let registry = app.state::<WindowRegistry>();

    // If a minimal window for this exact path is already open, focus it instead of duplicating
    if let Some(ref p) = path {
        let windows = registry.windows.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = windows.values().find(|w| w.path.as_deref() == Some(p.as_str())) {
            if let Some(win) = app.get_webview_window(&existing.label) {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
                return Ok(existing.label.clone());
            }
        }
    }

    let id = registry.next_id.fetch_add(1, Ordering::SeqCst);
    let label = format!("min-{}", id);

    let temp_id = if path.is_none() {
        if let Some(b) = bytes {
            let mut tb = registry.temp_bytes.lock().map_err(|e| e.to_string())?;
            tb.insert(label.clone(), b);
            Some(label.clone())
        } else {
            None
        }
    } else {
        None
    };

    let doc_state = WindowDocState {
        label: label.clone(),
        path,
        name: name.clone(),
        current_page: last_page.unwrap_or(1),
        scale: 1.2,
        scroll_top: last_scroll_top.unwrap_or(0.0),
        temp_id,
    };

    {
        let mut windows = registry.windows.lock().map_err(|e| e.to_string())?;
        windows.insert(label.clone(), doc_state);
    }
    {
        let mut order = registry.order.lock().map_err(|e| e.to_string())?;
        order.push(label.clone());
    }

    let url = WebviewUrl::App(format!("index.html?mode=minimal&win={}", label).into());
    WebviewWindowBuilder::new(app, &label, url)
        .title(&name)
        .decorations(false)
        .inner_size(960.0, 760.0)
        .resizable(true)
        .build()
        .map_err(|e| e.to_string())?;

    Ok(label)
}

pub fn remove_window_from_registry(app: &AppHandle, label: &str) {
    let registry = app.state::<WindowRegistry>();
    if let Ok(mut windows) = registry.windows.lock() {
        windows.remove(label);
    }
    if let Ok(mut order) = registry.order.lock() {
        order.retain(|l| l != label);
    }
    if let Ok(mut tb) = registry.temp_bytes.lock() {
        tb.remove(label);
    };
}

#[tauri::command]
pub fn open_minimal_window(
    app: AppHandle,
    path: Option<String>,
    name: String,
    bytes: Option<Vec<u8>>,
    last_page: Option<u32>,
    last_scroll_top: Option<f64>,
) -> Result<String, String> {
    open_minimal_window_internal(&app, path, name, bytes, last_page, last_scroll_top)
}

#[tauri::command]
pub fn register_minimal_window(
    app: AppHandle,
    doc: WindowDocState,
) -> Result<(), String> {
    let registry = app.state::<WindowRegistry>();
    let label = doc.label.clone();
    {
        let mut windows = registry.windows.lock().map_err(|e| e.to_string())?;
        windows.insert(label.clone(), doc);
    }
    {
        let mut order = registry.order.lock().map_err(|e| e.to_string())?;
        if !order.contains(&label) {
            order.push(label);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn update_window_doc_state(
    app: AppHandle,
    label: String,
    current_page: u32,
    scale: f64,
    scroll_top: f64,
) {
    let registry = app.state::<WindowRegistry>();
    if let Ok(mut windows) = registry.windows.lock() {
        if let Some(doc) = windows.get_mut(&label) {
            doc.current_page = current_page;
            doc.scale = scale;
            doc.scroll_top = scroll_top;
        }
    };
}

#[tauri::command]
pub fn get_window_doc_state(app: AppHandle, label: String) -> Option<WindowDocState> {
    let registry = app.state::<WindowRegistry>();
    let windows = registry.windows.lock().ok()?;
    windows.get(&label).cloned()
}

#[tauri::command]
pub fn take_temp_file_bytes(
    app: AppHandle,
    temp_id: String,
) -> Result<tauri::ipc::Response, String> {
    let registry = app.state::<WindowRegistry>();
    let mut tb = registry.temp_bytes.lock().map_err(|e| e.to_string())?;
    let bytes = tb
        .remove(&temp_id)
        .ok_or_else(|| "Temporary file bytes not found".to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn merge_windows_to_max_view(
    app: AppHandle,
    active_label: String,
    current_page: Option<u32>,
    scale: Option<f64>,
    scroll_top: Option<f64>,
) -> Result<(), String> {
    let registry = app.state::<WindowRegistry>();

    let docs: Vec<WindowDocState> = {
        let mut windows = registry.windows.lock().map_err(|e| e.to_string())?;
        if let Some(active_doc) = windows.get_mut(&active_label) {
            if let Some(p) = current_page {
                active_doc.current_page = p;
            }
            if let Some(s) = scale {
                active_doc.scale = s;
            }
            if let Some(st) = scroll_top {
                active_doc.scroll_top = st;
            }
        }
        let mut order = registry.order.lock().map_err(|e| e.to_string())?;
        let mut collected = Vec::new();
        for lbl in order.iter() {
            if let Some(doc) = windows.get(lbl) {
                collected.push(doc.clone());
            }
        }
        windows.clear();
        order.clear();
        collected
    };

    if docs.is_empty() {
        return Ok(());
    }

    let merge_payload = PendingMerge {
        docs: docs.clone(),
        active_label: active_label.clone(),
    };

    let main_is_minimal = docs.iter().any(|d| d.label == "main");

    // Reuse "main" if it is not a minimal window (i.e. it's the home/max window),
    // otherwise reuse or create "workspace".
    let existing_target = if !main_is_minimal {
        app.get_webview_window("main")
            .or_else(|| app.get_webview_window("workspace"))
    } else {
        app.get_webview_window("workspace")
    };

    if let Some(target_win) = existing_target {
        let _ = target_win.emit("merge-windows", &merge_payload);
        let _ = target_win.show();
        let _ = target_win.unminimize();
        let _ = target_win.maximize();
        let _ = target_win.set_focus();
    } else {
        {
            let mut pending = registry.pending_merge.lock().map_err(|e| e.to_string())?;
            *pending = Some(merge_payload);
        }
        let url = WebviewUrl::App("index.html?mode=max".into());
        WebviewWindowBuilder::new(&app, "workspace", url)
            .title("Docs Reader")
            .decorations(false)
            .inner_size(1200.0, 820.0)
            .maximized(true)
            .resizable(true)
            .build()
            .map_err(|e| e.to_string())?;
    }

    // Close all minimal windows that were merged
    for doc in docs {
        if let Some(win) = app.get_webview_window(&doc.label) {
            let _ = win.close();
        }
    }

    Ok(())
}

#[tauri::command]
pub fn take_pending_merge(app: AppHandle) -> Option<PendingMerge> {
    let registry = app.state::<WindowRegistry>();
    let mut pending = registry.pending_merge.lock().ok()?;
    pending.take()
}
