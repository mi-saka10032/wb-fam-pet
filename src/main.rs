// wb-fam-pet —— WorkBuddy 桌宠主进程（菜单栏看板形态）
//
// 交互约定（用户要求，写死）：
//   · 左键点托盘图标 → 在图标正下方弹出看板，【常开】：失焦不收起
//   · 再次左键点托盘图标 → 收起。这是唯一的关闭入口（外加右键菜单/面板按钮）
//   原因：动画是持续性的，失焦自动收起会让她频繁消失又重新开场。
//
// Rust 只负责：托盘、窗口定位、SQLite 轮询、把快照推给前端。

// Windows 发布版不带控制台窗口；否则双击 exe 会先弹一个黑框
#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

mod cursor;
mod workbuddy;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Rect, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const LABEL: &str = "pet";
const TRAY_ID: &str = "wb-fam-pet";
const WIN_W: f64 = 360.0;
const GAP: f64 = 6.0; // 窗口顶边离菜单栏的距离（逻辑像素）

struct Shared(Arc<Mutex<workbuddy::Snapshot>>);
/// 当前跟随的宿主。设置面板可切，选择写在应用配置目录里，重启还在。
#[derive(Clone, Copy, PartialEq, Eq)]
enum Host {
    WorkBuddy,
    Cursor,
}
struct HostSource(Mutex<Host>);
/// 最近一次托盘图标的位置；窗口高度变化后用它重新对齐
struct Anchor(Mutex<Option<Rect>>);
/// 用户拖拽后锁定的「角色中心」屏幕坐标（物理像素）。
/// None = 跟着托盘图标自动定位；Some = 用户自己摆过位置，
/// 之后窗口尺寸变化（卡片显隐）时保持角色留在这里。
struct DragAnchor(Mutex<Option<(f64, f64)>>);
/// 看板是否展开。注意不能用 window.is_visible()：我们从不真正 hide 窗口（见 set_visible）
struct Open(std::sync::atomic::AtomicBool);

fn publish(app: &AppHandle, mut snap: workbuddy::Snapshot) {
    // 镜像 auto：窗口中心在所在屏幕右半边就翻面（上游按 cx > vp.w/2 判断）
    if let Some(win) = app.get_webview_window(LABEL) {
        if let (Ok(pos), Ok(size), Ok(Some(mon))) = (win.outer_position(), win.outer_size(), win.current_monitor()) {
            let cx = pos.x as f64 + size.width as f64 / 2.0;
            let mx = mon.position().x as f64;
            let mw = mon.size().width as f64;
            snap.on_right = cx - mx > mw / 2.0;
        }
    }
    if let Ok(mut g) = app.state::<Shared>().0.lock() {
        *g = snap.clone();
    }
    let _ = app.emit("pet://state", &snap);
}

/// 托盘图标所在的屏幕。用它而不是窗口的 current_monitor：
/// 多显示器 DPI 不同时，窗口可能还停在上一块屏上，取错缩放会让间距和平移都算歪。
fn monitor_at(win: &WebviewWindow, px: f64, py: f64) -> Option<tauri::Monitor> {
    let mons = win.available_monitors().ok()?;
    mons.into_iter().find(|m| {
        let (mp, ms) = (m.position(), m.size());
        px >= mp.x as f64 && px < (mp.x + ms.width as i32) as f64
            && py >= mp.y as f64 && py < (mp.y + ms.height as i32) as f64
    })
}

/// 图标矩形的物理像素坐标 + 图标所在屏幕的缩放。
/// rect 在 Windows 上来自 Shell_NotifyIconGetRect，macOS 上来自 NSStatusItem，
/// 两边都是物理像素，所以 to_physical 是幂等的；scale 只用于把逻辑尺寸（GAP、外扩）换算过去。
fn resolve(win: &WebviewWindow, rect: &Rect) -> (f64, f64, f64, f64, f64) {
    let win_scale = win.scale_factor().unwrap_or(2.0);
    let p = rect.position.to_physical::<f64>(win_scale);
    let s = rect.size.to_physical::<f64>(win_scale);
    let cx = p.x + s.width / 2.0;
    let cy = p.y + s.height / 2.0;
    let scale = monitor_at(win, cx, cy).map(|m| m.scale_factor()).unwrap_or(win_scale);
    (p.x, p.y, s.width, s.height, scale)
}

/// 托盘图标在屏幕的哪条边。决定「角色贴着图标、内容跟在后面」的朝向：
/// 顶部菜单栏 → 图标在上，角色在上、卡片在下；
/// 底部任务栏 → 图标在下，卡片在上、角色在下；
/// 左右竖排栏 → 角色在左右的图标一侧，卡片跟在后面。
fn edge_of(win: &WebviewWindow, rect: &Rect) -> &'static str {
    // 调试用：强制指定朝向（top/bottom/left/right），验证布局，不影响正常判断
    if let Ok(v) = std::env::var("WBPET_EDGE") {
        if ["top", "bottom", "left", "right"].contains(&v.as_str()) { return Box::leak(v.into_boxed_str()) }
    }
    let (px, py, sw, sh, _) = resolve(win, rect);
    let cx = px + sw / 2.0;
    let cy = py + sh / 2.0;

    let Some(m) = monitor_at(win, cx, cy) else { return "top" };
    // 用工作区（排除任务栏/菜单栏/Dock），否则「贴着边」的图标会被判成整屏边缘
    let wa = m.work_area();
    let (mx, my) = (wa.position.x as f64, wa.position.y as f64);
    let (mw, mh) = (wa.size.width as f64, wa.size.height as f64);

    let dx_l = cx - mx;
    let dx_r = mx + mw - cx;
    let dy_t = cy - my;
    let dy_b = my + mh - cy;
    let min = dx_l.min(dx_r).min(dy_t).min(dy_b);
    if min == dy_t { "top" }
    else if min == dy_b { "bottom" }
    else if min == dx_l { "left" }
    else { "right" }
}

/// 按边把窗口贴到图标外侧。w/h 是逻辑像素（前端量出来的内容尺寸）。
fn place(win: &WebviewWindow, rect: &Rect, edge: &str, w: f64, h: f64) {
    let (px, py, sw, sh, scale) = resolve(win, rect);
    let (pw, ph) = (w * scale, h * scale);
    let gap = GAP * scale;
    let cx = px + sw / 2.0;
    let cy = py + sh / 2.0;

    let (mut x, mut y) = match edge {
        "bottom" => (cx - pw / 2.0, py - ph - gap),
        "left" => (px + sw + gap, cy - ph / 2.0),
        "right" => (px - pw - gap, cy - ph / 2.0),
        _ => (cx - pw / 2.0, py + sh + gap),
    };

    if let Some(m) = monitor_at(win, cx, cy) {
        // 工作区边界：窗口不该压到任务栏/菜单栏/Dock 上
        let wa = m.work_area();
        let pad = 8.0 * scale;
        let left = wa.position.x as f64 + pad;
        let right = (wa.position.x + wa.size.width as i32) as f64 - pw - pad;
        let top = wa.position.y as f64 + pad;
        let bottom = (wa.position.y + wa.size.height as i32) as f64 - ph - pad;
        x = x.clamp(left, right.max(left));
        y = y.clamp(top, bottom.max(top));
    }
    let _ = win.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
}

/// 把窗口夹到（角色所在）屏幕的工作区内，避免拖到任务栏/菜单栏底下。
fn clamp_to_work_area(win: &WebviewWindow, x: f64, y: f64, pw: f64, ph: f64, scale: f64) -> (f64, f64) {
    let m = monitor_at(win, x + pw / 2.0, y + ph / 2.0)
        .or_else(|| win.current_monitor().ok().flatten());
    let Some(m) = m else { return (x, y) };
    let wa = m.work_area();
    let pad = 4.0 * scale;
    let left = wa.position.x as f64 + pad;
    let top = wa.position.y as f64 + pad;
    let right = (wa.position.x + wa.size.width as i32) as f64 - pw - pad;
    let bottom = (wa.position.y + wa.size.height as i32) as f64 - ph - pad;
    (x.clamp(left, right.max(left)), y.clamp(top, bottom.max(top)))
}

/// 前端量好内容尺寸后调用：定窗口大小并定位。
/// pet_ox/pet_oy：角色中心相对窗口左上角的逻辑偏移，用于「用户拖过之后保持角色不动」。
#[tauri::command]
fn layout(app: AppHandle, window: WebviewWindow, edge: String, w: f64, h: f64, pet_ox: f64, pet_oy: f64) {
    let w = w.clamp(200.0, 1200.0).ceil();
    let h = h.clamp(120.0, 1200.0).ceil();
    let _ = window.set_size(LogicalSize::new(w, h));
    let scale = window.scale_factor().unwrap_or(2.0);

    // 用户拖过：让角色中心留在记住的屏幕位置，窗口其余部分（卡片）随尺寸变化伸缩
    if let Some((ax, ay)) = app.state::<DragAnchor>().0.lock().ok().and_then(|g| *g) {
        let x = ax - pet_ox * scale;
        let y = ay - pet_oy * scale;
        let (x, y) = clamp_to_work_area(&window, x, y, w * scale, h * scale, scale);
        let _ = window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
        return;
    }

    // 没拖过：仍按托盘图标自动贴
    if let Some(r) = app.state::<Anchor>().0.lock().ok().and_then(|g| *g) {
        place(&window, &r, &edge, w, h);
    }
}

/// 原生拖拽（data-tauri-drag-region）结束后调用：按窗口当前位置重设角色锚点。
/// 窗口已由系统移到新位置，直接读回来即可，不需要 delta。
#[tauri::command]
fn sync_anchor(app: AppHandle, window: WebviewWindow, pet_ox: f64, pet_oy: f64) {
    if let Ok(pos) = window.outer_position() {
        let scale = window.scale_factor().unwrap_or(2.0);
        let anchor = (pos.x as f64 + pet_ox * scale, pos.y as f64 + pet_oy * scale);
        if let Ok(mut g) = app.state::<DragAnchor>().0.lock() { *g = Some(anchor); }
    }
}

/// 恢复自动跟随托盘（设置里若以后加「归位」按钮可用；现在也供双击托盘时归位）
#[tauri::command]
fn reset_position(app: AppHandle) {
    if let Ok(mut g) = app.state::<DragAnchor>().0.lock() { *g = None; }
}

/// 展开/收起看板。
///
/// 不调用 window.hide()/show()：「收起」= 内容淡出到全透明 + 鼠标穿透 + 前端暂停解码。
/// 窗口始终在屏上，避免依赖 hide/show 之后系统重新下发遮挡状态。
fn set_visible(app: &AppHandle, show: bool) {
    let Some(win) = app.get_webview_window(LABEL) else { return };
    app.state::<Open>().0.store(show, std::sync::atomic::Ordering::SeqCst);
    if show {
        if let Some(r) = app.state::<Anchor>().0.lock().ok().and_then(|g| *g) {
            let edge = edge_of(&win, &r);
            let _ = app.emit("pet://edge", edge);
        }
    }
    let _ = win.set_ignore_cursor_events(!show);
    let _ = app.emit("pet://visibility", show);
}

fn toggle(app: &AppHandle, rect: Option<Rect>) {
    if let Some(r) = rect {
        if let Ok(mut g) = app.state::<Anchor>().0.lock() { *g = Some(r); }
    }
    let open = app.state::<Open>().0.load(std::sync::atomic::Ordering::SeqCst);
    set_visible(app, !open);
}

#[tauri::command]
fn is_open(state: tauri::State<'_, Open>) -> bool {
    state.0.load(std::sync::atomic::Ordering::SeqCst)
}

#[tauri::command]
fn current_edge(app: AppHandle, window: WebviewWindow) -> String {
    if let Some(r) = app.state::<Anchor>().0.lock().ok().and_then(|g| *g) {
        return edge_of(&window, &r).to_string();
    }
    "top".into()
}

fn host_name(host: Host) -> &'static str {
    match host {
        Host::WorkBuddy => "workbuddy",
        Host::Cursor => "cursor",
    }
}

fn parse_host(s: &str) -> Host {
    if s.trim().eq_ignore_ascii_case("cursor") { Host::Cursor } else { Host::WorkBuddy }
}

/// 数据源选择。不走 tauri 的 app_config_dir，避免还没建窗口时路径接口没就绪。
fn host_file() -> PathBuf {
    let base = if cfg!(target_os = "windows") {
        std::env::var("APPDATA").ok().filter(|s| !s.is_empty()).map(PathBuf::from).unwrap_or_else(|| {
            workbuddy::home_dir().unwrap_or_else(|| PathBuf::from(".")).join("AppData").join("Roaming")
        })
    } else if cfg!(target_os = "macos") {
        workbuddy::home_dir().unwrap_or_else(|| PathBuf::from(".")).join("Library").join("Application Support")
    } else {
        std::env::var("XDG_CONFIG_HOME").ok().filter(|s| !s.is_empty()).map(PathBuf::from).unwrap_or_else(|| {
            workbuddy::home_dir().unwrap_or_else(|| PathBuf::from(".")).join(".config")
        })
    };
    base.join("com.misakayu.wbpet").join("source")
}

fn load_host() -> Host {
    parse_host(&std::fs::read_to_string(host_file()).unwrap_or_default())
}

fn save_host(host: Host) {
    let path = host_file();
    if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
    let _ = std::fs::write(path, host_name(host));
}

fn current_host(app: &AppHandle) -> Host {
    app.state::<HostSource>().0.lock().map(|g| *g).unwrap_or(Host::WorkBuddy)
}

fn read_host(host: Host) -> workbuddy::Snapshot {
    match host {
        Host::WorkBuddy => workbuddy::read_snapshot(),
        Host::Cursor => cursor::read_snapshot(),
    }
}

#[tauri::command]
fn snapshot(state: tauri::State<'_, Shared>) -> workbuddy::Snapshot {
    state.0.lock().map(|s| s.clone()).unwrap_or_default()
}

#[tauri::command]
fn refresh(app: AppHandle) -> workbuddy::Snapshot {
    let s = read_host(current_host(&app));
    publish(&app, s.clone());
    s
}

#[tauri::command]
fn get_source(app: AppHandle) -> String {
    host_name(current_host(&app)).to_string()
}

#[tauri::command]
fn set_source(app: AppHandle, source: String) -> workbuddy::Snapshot {
    let host = parse_host(&source);
    if let Ok(mut g) = app.state::<HostSource>().0.lock() { *g = host; }
    save_host(host);
    let s = read_host(host);
    publish(&app, s.clone());
    s
}

/// 前端渲染完后告诉我内容高度，窗口按内容收紧，避免透明空白区挡住下面的点击
#[tauri::command]
fn hide_panel(app: AppHandle) {
    set_visible(&app, false);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn dump(json: String) {
    let _ = std::fs::write("/tmp/wbpet_hist.json", json);
}

#[tauri::command]
fn selftest(msg: String) {
    // 按调用顺序编号，避免后一次覆盖前一次（诊断时需要看多个时刻的快照）
    use std::sync::atomic::{AtomicUsize, Ordering};
    static N: AtomicUsize = AtomicUsize::new(0);
    let i = N.fetch_add(1, Ordering::SeqCst);
    let _ = std::fs::write(format!("/tmp/wbpet_selftest_{}.json", i), msg);
}

/// 启动诊断：WBPET_DIAG=1 时把平台、路径、托盘 rect、缩放写成一个文本文件，
/// 便于在看不到日志的环境（双击 exe）里定位问题。
fn diagnose(app: &AppHandle) {
    let mut out = String::new();
    out.push_str(&format!("os            = {}\n", std::env::consts::OS));
    out.push_str(&format!("arch          = {}\n", std::env::consts::ARCH));
    out.push_str(&format!("source        = {}\n", host_name(current_host(app))));
    out.push_str(&format!("config_dir    = {}\n", workbuddy::config_dir().display()));
    let db = workbuddy::db_path();
    out.push_str(&format!("db_path       = {} (exists={})\n", db.display(), db.exists()));
    out.push_str("cursor_db:\n");
    for p in cursor::db_candidates() {
        out.push_str(&format!("  {} (exists={})\n", p.display(), p.exists()));
    }
    out.push_str(&format!("user          = {}\n", workbuddy::user_name()));

    let snap = read_host(current_host(app));
    out.push_str(&format!("snapshot.ok   = {}\n", snap.ok));
    out.push_str(&format!("snapshot.err  = {:?}\n", snap.error));
    out.push_str(&format!("context_pct   = {:?}\n", snap.context_percent));
    out.push_str(&format!("sessions      = {}\n", snap.session_count));

    if let Some(w) = app.get_webview_window(LABEL) {
        out.push_str(&format!("win.scale     = {:?}\n", w.scale_factor()));
        out.push_str(&format!("win.pos       = {:?}\n", w.outer_position()));
        out.push_str(&format!("win.size      = {:?}\n", w.outer_size()));
        if let Ok(mons) = w.available_monitors() {
            out.push_str(&format!("monitors      = {}\n", mons.len()));
            for m in &mons {
                let wa = m.work_area();
                out.push_str(&format!(
                    "  {} pos={:?} size={:?} scale={:?} work_area={{pos={:?} size={:?}}}\n",
                    m.name().map(|s| s.to_string()).unwrap_or_default(),
                    m.position(), m.size(), m.scale_factor(),
                    wa.position, wa.size
                ));
            }
        }
    }

    let tray = app.tray_by_id(TRAY_ID).and_then(|t| t.rect().ok().flatten());
    match tray {
        Some(r) => out.push_str(&format!("tray.rect     = pos={:?} size={:?}\n", r.position, r.size)),
        None => out.push_str("tray.rect     = None（图标可能被收进任务栏溢出区，或该平台不支持）\n"),
    }
    if let Some(r) = tray {
        let w = app.get_webview_window(LABEL).unwrap();
        out.push_str(&format!("edge          = {}\n", edge_of(&w, &r)));
    }

    let path = std::env::temp_dir().join("wbpet-diag.txt");
    let _ = std::fs::write(&path, &out);
    println!("{}", out);
    println!("诊断已写入 {}", path.display());
}

fn main() {
    tauri::Builder::default()
        // 单实例插件必须【第一个】注册（插件按注册顺序执行）。
        // 重复启动时，新进程会带着 argv/cwd 走到这里，然后自己退出；
        // 回调在【已运行的那个实例】里执行：把看板展开一次，让用户看到她已经在了。
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            set_visible(app, true);
        }))
        .manage(Shared(Arc::new(Mutex::new(workbuddy::Snapshot::default()))))
        .manage(HostSource(Mutex::new(load_host())))
        .manage(Anchor(Mutex::new(None)))
        .manage(Open(std::sync::atomic::AtomicBool::new(false)))
        .manage(DragAnchor(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            snapshot, refresh, get_source, set_source, layout, sync_anchor, reset_position,
            current_edge, hide_panel, is_open, quit_app, dump, selftest
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let mut wb = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
                .title("梵·醺儿")
                .inner_size(WIN_W, 344.0)
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .resizable(false)
                .focused(false)
                .skip_taskbar(true)
                .visible(true);
            wb = wb
                .visible_on_all_workspaces(true)
                // 窗口不抢焦点，没有这个第一次点击会被系统吃掉，表现为「点她没反应」
                .accept_first_mouse(true)
                // 收起时前端自己暂停解码；这里关掉 WebKit 节流，避免展开后动画恢复慢
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
            wb.build()?.set_ignore_cursor_events(true)?;

            // —— 托盘 ——
            let toggle_item = MenuItem::with_id(app, "toggle", "显示 / 收起看板", true, None::<&str>)?;
            let home_item = MenuItem::with_id(app, "home", "回到菜单栏图标旁", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&toggle_item, &home_item, &sep, &quit_item])?;
            let tray = TrayIconBuilder::with_id(TRAY_ID)
                .icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
                .tooltip("梵·醺儿")
                .menu(&menu)
                .show_menu_on_left_click(false) // 左键切换看板，右键出菜单
                .on_tray_icon_event(|tray, event| {
                    // 左键「抬起」才算一次点击（按下就开会在拖图标时误触发）。
                    // 还要兼容双击：Windows 手快时系统发的是 DoubleClick 而不是两次 Click
                    // （macOS 上双击同样是两次独立的 Click，不受影响）。
                    let hit = match event {
                        TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } => Some(rect),
                        TrayIconEvent::DoubleClick { button: MouseButton::Left, rect, .. } => Some(rect),
                        _ => None,
                    };
                    if let Some(rect) = hit {
                        toggle(tray.app_handle(), Some(rect));
                    }
                })
                .on_menu_event(|app, e| match e.id().as_ref() {
                    "toggle" => toggle(app, None),
                    "home" => {
                        // 清掉拖拽锚点，让前端下一次 fit 把窗口贴回托盘图标
                        reset_position(app.clone());
                        if let Some(win) = app.get_webview_window(LABEL) { let _ = win.eval("window.__refit && window.__refit()"); }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;

            // 启动：窗口已以可见状态创建，这里拿到托盘图标位置后对齐到图标下方
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(900));
                    let h2 = handle.clone();
                    let _ = handle.run_on_main_thread(move || {
                        if let Some(Ok(Some(r))) = h2.tray_by_id(TRAY_ID).map(|t| t.rect()) {
                            if let Ok(mut g) = h2.state::<Anchor>().0.lock() { *g = Some(r); }
                        }
                        set_visible(&h2, true);
                    });
                });
            }
            let _ = tray;

            // —— 诊断 ——
            if std::env::var("WBPET_DIAG").is_ok() {
                let h = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(1500));
                    diagnose(&h);
                });
            }

            // —— 轮询 ——
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                publish(&handle, read_host(current_host(&handle)));
                std::thread::sleep(Duration::from_millis(1000));
            });

            // —— 把前端的差分判定历史定期落盘，便于事后核对压缩是否被识别 ——
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(Duration::from_secs(10));
                    if let Some(w) = handle.get_webview_window(LABEL) {
                        let _ = w.eval(
                            "window.__hist && window.__TAURI__.core.invoke('dump', { json: JSON.stringify(window.__hist) })"
                        );
                    }
                });
            }

            // —— 调试入口：创建 /tmp/wbpet_demo 即在界面上触发一次「上下文压缩」演示 ——
            // 走的是真实 apply() 差分路径，与客户端真的压缩会话时同一条逻辑。
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(Duration::from_millis(500));
                    if !std::path::Path::new("/tmp/wbpet_demo").exists() { continue; }
                    let _ = std::fs::remove_file("/tmp/wbpet_demo");
                    if let Some(w) = handle.get_webview_window(LABEL) {
                        let _ = w.eval("window.__demoCompact && window.__demoCompact()");
                    }
                });
            }

            // —— 调试自检：收起/展开各探一次，验证「收起」真的隐藏 ——
            if std::env::var("WBPET_SELFTEST").is_ok() {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let eval = |js: &str| {
                        if let Some(w) = handle.get_webview_window(LABEL) { let _ = w.eval(js); }
                    };
                    let report = |tag: &str| {
                        eval(&format!(
                            "window.__TAURI__.core.invoke('selftest',{{msg:{tag} + ' ' + JSON.stringify(window.__probe())}})"
                        ));
                    };
                    std::thread::sleep(Duration::from_secs(3));
                    report("\"OPEN\"");
                    eval("window.__TAURI__.core.invoke('selftest',{msg:'SNAP ' + JSON.stringify(window.__snapErr())})");
                    for n in [1u32, 2, 3] {
                        let js = format!("window.__testLong({}).then(function(r){{window.__TAURI__.core.invoke('selftest',{{msg:'LINE{}' + JSON.stringify(r)}})}})", n, n);
                        eval(&js);
                        std::thread::sleep(Duration::from_millis(1300));
                    }
                    std::thread::sleep(Duration::from_millis(700));
                    eval("window.__testClick().then(function(r){window.__TAURI__.core.invoke('selftest',{msg:'CLICK '+r})})");
                    std::thread::sleep(Duration::from_millis(2200));
                    eval("window.__testCompaction().then(function(r){window.__TAURI__.core.invoke('selftest',{msg:'COMPACT '+r})})");
                    std::thread::sleep(Duration::from_millis(1800));
                    eval("window.__setOpen(false)");
                    std::thread::sleep(Duration::from_millis(800));
                    report("\"CLOSED\"");
                    std::thread::sleep(Duration::from_millis(500));
                    eval("window.__setOpen(true)");
                    std::thread::sleep(Duration::from_millis(800));
                    report("\"REOPEN\"");
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("启动失败");
}