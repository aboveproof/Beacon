use crate::models::{AppSettings, MonitorInfo};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize};
use url::Url;

pub fn list_monitors(app: &AppHandle) -> Vec<MonitorInfo> {
    let Some(win) = app.get_webview_window("main") else {
        return Vec::new();
    };
    let primary_name = win
        .primary_monitor()
        .ok()
        .flatten()
        .and_then(|m| m.name().cloned());

    let Ok(monitors) = win.available_monitors() else {
        return Vec::new();
    };

    monitors
        .into_iter()
        .enumerate()
        .map(|(idx, m)| {
            let name = m
                .name()
                .cloned()
                .unwrap_or_else(|| format!("Display {}", idx + 1));
            let is_primary = match primary_name.as_deref() {
                Some(pname) => pname == name.as_str(),
                None => idx == 0,
            };
            let pos = m.position();
            let size = m.size();
            MonitorInfo {
                id: (idx + 1).to_string(),
                name,
                primary: is_primary,
                width: size.width,
                height: size.height,
                x: pos.x,
                y: pos.y,
                scale_factor: m.scale_factor(),
            }
        })
        .collect()
}

pub fn position_overlay_window(
    app: &AppHandle,
    settings: &AppSettings,
    vps_side: Option<&str>,
    logical_height: Option<f64>,
) {
    let Some(win) = app.get_webview_window("toast-overlay") else {
        return;
    };

    let target_monitor = if settings.appearance.monitor == "primary" {
        win.primary_monitor().ok().flatten()
    } else if let Ok(idx) = settings.appearance.monitor.parse::<usize>() {
        win.available_monitors()
            .ok()
            .and_then(|mut list| {
                if idx >= 1 && idx <= list.len() {
                    Some(list.remove(idx - 1))
                } else {
                    None
                }
            })
            .or_else(|| win.primary_monitor().ok().flatten())
    } else {
        win.primary_monitor().ok().flatten()
    };

    let Some(monitor) = target_monitor else {
        return;
    };

    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let area_x = area.position.x as f64;
    let area_y = area.position.y as f64;
    let area_w = area.size.width as f64;
    let area_h = area.size.height as f64;

    let toast_w = (settings.appearance.width.clamp(340, 660) as f64) + 28.0;
    let w = toast_w * scale;
    let desired_h = logical_height.unwrap_or(180.0).clamp(110.0, 760.0);
    let h = (desired_h * scale).min(area_h - 16.0 * scale);
    let mx = (settings.appearance.margin_x.clamp(0, 200) as f64) * scale;
    let my = (settings.appearance.margin_y.clamp(0, 200) as f64) * scale;

    let mut is_left = settings.appearance.position.ends_with("left");
    let is_bottom = settings.appearance.position.starts_with("bottom");
    if settings.behavior.follow_vps {
        if let Some(side) = vps_side {
            match side.to_lowercase().as_str() {
                "left" => is_left = true,
                "right" => is_left = false,
                _ => {}
            }
        }
    }

    let x = if is_left {
        area_x + mx
    } else {
        area_x + area_w - w - mx
    };
    let y = if is_bottom {
        area_y + area_h - h - my
    } else {
        area_y + my
    };

    let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
    let _ = win.set_position(PhysicalPosition::new(x as i32, y as i32));
}

pub fn open_discord_url(raw_url: &str, open_in_app: bool) -> Result<String, String> {
    let mut parsed = Url::parse(raw_url.trim()).map_err(|_| "Invalid URL".to_string())?;
    let scheme = parsed.scheme().to_ascii_lowercase();
    if scheme != "http" && scheme != "https" && scheme != "discord" {
        return Err(format!("Blocked unsupported URL scheme: {}", scheme));
    }

    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let is_discord_host = matches!(
        host.as_str(),
        "discord.com" | "canary.discord.com" | "ptb.discord.com" | "discordapp.com"
    );

    if open_in_app && (scheme == "https" || scheme == "http") && is_discord_host {
        let _ = parsed.set_host(Some("discord.com"));
        let _ = parsed.set_scheme("discord");
    } else if !open_in_app && scheme == "discord" && is_discord_host {
        let _ = parsed.set_scheme("https");
    }

    let canonical = parsed.as_str().to_string();
    open::that(&canonical).map_err(|e| format!("Failed to open link: {}", e))?;
    Ok(canonical)
}

#[cfg(windows)]
pub fn is_foreground_fullscreen() -> bool {
    use windows_sys::Win32::{
        Foundation::RECT,
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST},
        UI::WindowsAndMessaging::{
            GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowRect,
        },
    };

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() || hwnd == GetShellWindow() || hwnd == GetDesktopWindow() {
            return false;
        }

        // Ignore Windows desktop shell hosts (WorkerW / Progman)
        let mut class_buf = [0u16; 64];
        let len = GetClassNameW(hwnd, class_buf.as_mut_ptr(), class_buf.len() as i32);
        if len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
            if class_name == "WorkerW" || class_name == "Progman" {
                return false;
            }
        }

        let mut w_rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(hwnd, &mut w_rect) == 0 {
            return false;
        }
        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if hmon.is_null() {
            return false;
        }
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            rcMonitor: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            rcWork: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            dwFlags: 0,
        };
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return false;
        }
        let m = mi.rcMonitor;
        w_rect.left <= m.left
            && w_rect.top <= m.top
            && w_rect.right >= m.right
            && w_rect.bottom >= m.bottom
    }
}

#[cfg(not(windows))]
pub fn is_foreground_fullscreen() -> bool {
    false
}

#[cfg(windows)]
pub fn set_autostart(enable: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use std::process::Command;

    const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
    let reg_exe = PathBuf::from(system_root).join("System32").join("reg.exe");

    if enable {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe_str = exe.to_string_lossy();
        let value = format!("\"{}\" --boot", exe_str);
        let status = Command::new(&reg_exe)
            .args(["add", RUN_KEY, "/v", "Beacon", "/t", "REG_SZ", "/d", &value, "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Failed to add Windows startup entry".to_string());
        }
    } else {
        let _ = Command::new(&reg_exe)
            .args(["delete", RUN_KEY, "/v", "Beacon", "/f"])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
    Ok(())
}

#[cfg(target_os = "linux")]
pub fn set_autostart(enable: bool) -> Result<(), String> {
    let autostart_dir = dirs::config_dir()
        .ok_or_else(|| "Could not resolve XDG config directory".to_string())?
        .join("autostart");
    let desktop_file = autostart_dir.join("beacon.desktop");

    if enable {
        std::fs::create_dir_all(&autostart_dir).map_err(|e| e.to_string())?;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe_str = exe.to_string_lossy();
        let entry = format!(
            "[Desktop Entry]\nType=Application\nName=Beacon\nComment=Nighty Remote Toast desktop client\nExec=\"{}\" --boot\nTerminal=false\nX-GNOME-Autostart-enabled=true\n",
            exe_str
        );
        std::fs::write(&desktop_file, entry).map_err(|e| e.to_string())?;
    } else if desktop_file.exists() {
        let _ = std::fs::remove_file(&desktop_file);
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn set_autostart(_enable: bool) -> Result<(), String> {
    Ok(())
}
