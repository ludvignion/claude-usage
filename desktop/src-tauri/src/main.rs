// The tray app's native side: it reads Claude Code's transcripts and sign-in
// for the popup, asks Anthropic for the limits, and owns the tray icon. The
// sign-in token stays here; the popup never sees it.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_positioner::{Position, WindowExt};

const USAGE_ENDPOINT: &str = "https://api.anthropic.com/api/oauth/usage";
const MAX_FILES: usize = 20_000;
const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_RESPONSE_BYTES: u64 = 256 * 1024;

#[derive(Serialize)]
struct FileInfo {
    path: String,
    size: u64,
    mtime: u64,
}

fn claude_dir() -> PathBuf {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => dirs::home_dir().unwrap_or_default().join(".claude"),
    }
}

fn projects_dir() -> PathBuf {
    claude_dir().join("projects")
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<FileInfo>) {
    if depth > 6 || out.len() >= MAX_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            walk(&path, depth + 1, out);
        } else if kind.is_file() && path.extension().is_some_and(|e| e == "jsonl") {
            let Ok(meta) = entry.metadata() else { continue };
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis() as u64);
            out.push(FileInfo { path: path.to_string_lossy().into_owned(), size: meta.len(), mtime });
        }
    }
}

#[tauri::command(async)]
fn list_transcripts() -> Vec<FileInfo> {
    let mut out = Vec::new();
    walk(&projects_dir(), 0, &mut out);
    out
}

// Only a transcript under the projects folder is ever read for the popup.
#[tauri::command(async)]
fn read_transcript(path: String) -> Result<String, String> {
    let root = fs::canonicalize(projects_dir()).map_err(|e| e.to_string())?;
    let file = fs::canonicalize(&path).map_err(|e| e.to_string())?;
    if !file.starts_with(&root) || file.extension().map_or(true, |e| e != "jsonl") {
        return Err("not a transcript".into());
    }
    if fs::metadata(&file).map_err(|e| e.to_string())?.len() > MAX_FILE_BYTES {
        return Err("too large".into());
    }
    let bytes = fs::read(&file).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

// macOS keeps Claude Code's sign-in in the login keychain rather than a file.
#[cfg(target_os = "macos")]
fn keychain_login() -> Option<String> {
    let output = std::process::Command::new("/usr/bin/security")
        .args(["find-generic-password", "-s", "Claude Code-credentials", "-w"])
        .output()
        .ok()?;
    output.status.success().then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

#[cfg(not(target_os = "macos"))]
fn keychain_login() -> Option<String> {
    None
}

fn login() -> Option<Value> {
    let raw = fs::read_to_string(claude_dir().join(".credentials.json")).ok().or_else(keychain_login)?;
    let data: Value = serde_json::from_str(&raw).ok()?;
    let oauth = data.get("claudeAiOauth")?;
    oauth.get("accessToken")?.as_str().filter(|t| !t.is_empty())?;
    Some(oauth.clone())
}

// What the popup may know about the sign-in: that there is one, when it
// lapses, and the plan. Never the token.
#[tauri::command(async)]
fn read_credentials() -> Option<Value> {
    let oauth = login()?;
    Some(json!({
        "accessToken": "held-by-the-app",
        "expiresAt": oauth.get("expiresAt").and_then(Value::as_f64).unwrap_or(0.0),
        "subscriptionType": oauth.get("subscriptionType").and_then(Value::as_str).unwrap_or(""),
        "rateLimitTier": oauth.get("rateLimitTier").and_then(Value::as_str).unwrap_or(""),
    }))
}

#[tauri::command(async)]
fn fetch_usage() -> Result<Value, String> {
    let oauth = login().ok_or("not signed in")?;
    let token = oauth.get("accessToken").and_then(Value::as_str).unwrap_or("");
    let answer = ureq::get(USAGE_ENDPOINT)
        .timeout(Duration::from_secs(10))
        .set("Authorization", &format!("Bearer {token}"))
        .set("anthropic-beta", "oauth-2025-04-20")
        .set("Accept", "application/json")
        .call();
    match answer {
        Ok(response) => {
            use std::io::Read;
            let mut raw = String::new();
            response
                .into_reader()
                .take(MAX_RESPONSE_BYTES)
                .read_to_string(&mut raw)
                .map_err(|e| e.to_string())?;
            let body: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
            Ok(json!({ "status": 200, "body": body }))
        }
        Err(ureq::Error::Status(status, _)) => Ok(json!({ "status": status, "body": null })),
        Err(error) => Err(error.to_string()),
    }
}

// The menu bar shows the title beside the icon on macOS; Windows has only
// the tooltip.
#[tauri::command]
fn set_tray(app: AppHandle, title: String, tooltip: String) {
    if let Some(tray) = app.tray_by_id("main") {
        let title: String = title.chars().take(16).collect();
        let tooltip: String = tooltip.chars().take(120).collect();
        let _ = tray.set_title(Some(title));
        let _ = tray.set_tooltip(Some(tooltip));
    }
}

#[tauri::command]
fn resize_popup(app: AppHandle, height: f64) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_size(tauri::LogicalSize::new(340.0, height.clamp(160.0, 900.0)));
    }
}

fn toggle_popup(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
    } else {
        let _ = window.move_window(Position::TrayCenter);
        let _ = window.show();
        let _ = window.set_focus();
        let _ = app.emit("tick", ());
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_positioner::init())
        .invoke_handler(tauri::generate_handler![
            list_transcripts,
            read_transcript,
            read_credentials,
            fetch_usage,
            set_tray,
            resize_popup
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let refresh = MenuItem::with_id(app, "refresh", "Refresh", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Claude Usage", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&refresh, &quit])?;
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;

            TrayIconBuilder::with_id("main")
                .icon_templated(icon)
                .tooltip("Claude usage")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "refresh" => {
                        let _ = app.emit("tick", ());
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    tauri_plugin_positioner::on_tray_event(tray.app_handle(), &event);
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        toggle_popup(tray.app_handle());
                    }
                })
                .build(app)?;

            // A hidden webview's own timers can be throttled, so the clock
            // lives here and wakes the popup to collect.
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(60));
                let _ = handle.emit("tick", ());
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            // The popup goes away like a menu when something else is clicked.
            if let WindowEvent::Focused(false) = event {
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Claude Usage");
}
