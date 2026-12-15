// WorkBuddy 状态读取：只读打开 ~/.workbuddy/workbuddy.db。
//
// 实测字段：
//   session_usage(session_id, used, size, updated_at, credit_json)
//     · used/size = 上下文占用 → 醉度
//     · credit_json = { turnId: credits }。新 turnId 是 UUIDv7（前 12 位 hex 为毫秒时间戳），
//       可精确按天/月归属；旧 turnId 是随机 UUID，退回用该会话 usage.updated_at 归属。
//   sessions.status 取值：working / active / completed / Completed / archived / Failed
//     · working = 正在跑

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Default)]
pub struct SessionRow {
    pub id: String,
    pub title: String,
    pub percent: f64,
    pub used: i64,
    pub size: i64,
    pub credit: f64,
    pub running: bool,
    pub current: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Snapshot {
    pub ok: bool,
    pub error: Option<String>,
    pub user: String,
    pub fetched_at: i64,
    pub session_id: Option<String>,
    pub title: Option<String>,
    pub model: Option<String>,
    pub context_percent: Option<f64>,
    pub used_tokens: Option<i64>,
    pub window_tokens: Option<i64>,
    pub level: i32,
    pub session_credit: f64,
    pub today_credit: f64,
    pub month_credit: f64,
    pub session_count: i64,
    pub running: bool,
    pub idle_ms: i64,
    /// 窗口是否在屏幕右半边（镜像 auto 用）
    pub on_right: bool,
    /// "workbuddy" 或 "cursor"。前端用它避免切换数据源时把两边的差值当成压缩。
    pub source: String,
    /// 今日/本月额度是否来自本地账本。Cursor 的额度在云端，本地库没有这笔数。
    pub credits_known: bool,
    pub sessions: Vec<SessionRow>,
}

/// WorkBuddy 的配置目录。
///
/// 优先读 WORKBUDDY_CONFIG_DIR（WorkBuddy 自己启动子进程时会注入，跨平台一致）；
/// 没有就按平台惯例拼：Windows 用 %USERPROFILE%\.workbuddy，
/// macOS / Linux 用 $HOME/.workbuddy。
pub fn config_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("WORKBUDDY_CONFIG_DIR") {
        if !dir.is_empty() { return PathBuf::from(dir) }
    }
    let home = home_dir().unwrap_or_else(|| PathBuf::from("."));
    home.join(".workbuddy")
}

pub(crate) fn home_dir() -> Option<PathBuf> {
    // Windows 上 HOME 通常不存在（除非在 Git Bash 里），要退回 USERPROFILE
    for key in ["HOME", "USERPROFILE"] {
        if let Ok(v) = std::env::var(key) {
            if !v.is_empty() { return Some(PathBuf::from(v)) }
        }
    }
    // 最后兜底：HOMEDRIVE + HOMEPATH（老式 Windows 环境变量）
    if let (Ok(d), Ok(p)) = (std::env::var("HOMEDRIVE"), std::env::var("HOMEPATH")) {
        return Some(PathBuf::from(format!("{}{}", d, p)))
    }
    None
}

/// 当前用户名，只用于看板左上角的展示。
pub fn user_name() -> String {
    for key in ["USER", "USERNAME", "LOGNAME"] {
        if let Ok(v) = std::env::var(key) {
            if !v.is_empty() { return v }
        }
    }
    String::new()
}

pub fn db_path() -> PathBuf {
    config_dir().join("workbuddy.db")
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 0-14 清醒 / 15-29 微醺 / 30-60 上头 / 61-79 烂醉 / 80-100 狂醉（与上游一致）
pub fn level_for(p: f64) -> i32 {
    if p < 15.0 { 0 } else if p < 30.0 { 1 } else if p <= 60.0 { 2 } else if p < 80.0 { 3 } else { 4 }
}

/// UUIDv7（第 13 位是 '7'）前 12 位 hex 即毫秒时间戳；不是 v7 或时间离谱就返回 None
fn uuid7_ms(key: &str) -> Option<i64> {
    let k = key.replace('-', "");
    if k.len() != 32 || k.as_bytes()[12] != b'7' { return None; }
    let ms = i64::from_str_radix(&k[..12], 16).ok()?;
    if (1_600_000_000_000..2_200_000_000_000).contains(&ms) { Some(ms) } else { None }
}

fn parse_credits(json: &Option<String>) -> Vec<(String, f64)> {
    let Some(s) = json else { return vec![] };
    match serde_json::from_str::<serde_json::Value>(s) {
        Ok(serde_json::Value::Object(m)) => m.into_iter().map(|(k, v)| (k, v.as_f64().unwrap_or(0.0))).collect(),
        _ => vec![],
    }
}

/// 表结构核对。Windows 版 WorkBuddy 若用了不同的库结构，
/// 这里会明确指出缺哪张表/哪一列，而不是让界面显示一堆 0。
fn check_schema(conn: &Connection) -> Option<String> {
    fn columns(conn: &Connection, table: &str) -> Vec<String> {
        let mut out = Vec::new();
        if let Ok(mut st) = conn.prepare(&format!("PRAGMA table_info({})", table)) {
            if let Ok(rows) = st.query_map([], |r| r.get::<_, String>(1)) {
                for c in rows.flatten() { out.push(c) }
            }
        }
        out
    }
    let required: [(&str, &[&str]); 2] = [
        ("session_usage", &["session_id", "used", "size", "updated_at"]),
        ("sessions", &["id", "title", "status", "updated_at"]),
    ];
    for (table, cols) in required {
        let have = columns(conn, table);
        if have.is_empty() {
            return Some(format!("数据库里没有 {} 表", table));
        }
        let missing: Vec<&str> = cols.iter().copied().filter(|c| !have.iter().any(|h| h == c)).collect();
        if !missing.is_empty() {
            return Some(format!("{} 表缺少字段：{}（实际字段：{}）",
                table, missing.join(", "), have.join(", ")));
        }
    }
    None
}

pub fn read_snapshot() -> Snapshot {
    let mut snap = Snapshot {
        user: user_name(),
        fetched_at: now_ms(),
        source: "workbuddy".into(),
        ..Default::default()
    };
    let conn = match Connection::open_with_flags(db_path(), OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(c) => c,
        Err(e) => { snap.error = Some(format!("打开数据库失败: {e}")); return snap; }
    };
    let _ = conn.busy_timeout(std::time::Duration::from_millis(1500));
    if let Some(msg) = check_schema(&conn) {
        snap.error = Some(msg);
        return snap;
    }
    snap.credits_known = true;

    // 本地时区的今天/本月起点（毫秒），交给 SQLite 算，省得自己处理时区
    let (day0, month0): (i64, i64) = conn
        .query_row(
            "SELECT CAST(strftime('%s','now','localtime','start of day','utc') AS INTEGER)*1000,
                    CAST(strftime('%s','now','localtime','start of month','utc') AS INTEGER)*1000",
            [], |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap_or((0, 0));

    // 1) 全部 usage 的消耗：按天/月汇总
    if let Ok(mut st) = conn.prepare("SELECT updated_at, credit_json FROM session_usage") {
        if let Ok(rows) = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<String>>(1)?))) {
            for (upd, cj) in rows.flatten() {
                for (k, v) in parse_credits(&cj) {
                    let at = uuid7_ms(&k).unwrap_or(upd);
                    if at >= month0 { snap.month_credit += v; }
                    if at >= day0 { snap.today_credit += v; }
                }
            }
        }
    }

    // 2) 有 usage 的会话，按最近活动倒序
    let sql = "SELECT s.id, COALESCE(NULLIF(s.custom_title,''), NULLIF(s.title,''), '未命名会话'),
                      s.model, COALESCE(s.last_activity_at, s.updated_at), s.status,
                      u.used, u.size, u.credit_json
               FROM sessions s JOIN session_usage u ON u.session_id = s.id
               WHERE (s.deleted_at IS NULL OR s.deleted_at = -1) AND lower(s.status) <> 'archived'
               ORDER BY 4 DESC LIMIT 30";
    let mut rows_out: Vec<(SessionRow, Option<String>)> = Vec::new();
    match conn.prepare(sql) {
        Ok(mut st) => {
            let it = st.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?,
                    r.get::<_, i64>(3)?, r.get::<_, String>(4)?, r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?, r.get::<_, Option<String>>(7)?,
                ))
            });
            if let Ok(it) = it {
                for (id, title, model, at, status, used, size, cj) in it.flatten() {
                    let credit: f64 = parse_credits(&cj).iter().map(|(_, v)| v).sum();
                    let percent = if size > 0 { used as f64 * 100.0 / size as f64 } else { 0.0 };
                    rows_out.push((SessionRow {
                        id, title, percent, used, size, credit,
                        running: status.eq_ignore_ascii_case("working"),
                        current: false, updated_at: at,
                    }, model));
                }
            }
        }
        Err(e) => snap.error = Some(format!("查询失败: {e}")),
    }
    snap.session_count = rows_out.len() as i64;

    // 3) 当前会话：有在跑的取最近在跑的，否则取最近活动的（与上游 pickActiveSessionId 同规则）
    let pick = rows_out.iter().position(|(r, _)| r.running).or(if rows_out.is_empty() { None } else { Some(0) });
    if let Some(i) = pick {
        rows_out[i].0.current = true;
        let (r, model) = &rows_out[i];
        snap.session_id = Some(r.id.clone());
        snap.title = Some(r.title.clone());
        snap.model = model.clone();
        snap.context_percent = Some(r.percent);
        snap.used_tokens = Some(r.used);
        snap.window_tokens = Some(r.size);
        snap.session_credit = r.credit;
        snap.running = r.running;
        snap.idle_ms = (snap.fetched_at - r.updated_at).max(0);
        snap.ok = true;
    } else if snap.error.is_none() {
        snap.error = Some("没有可跟随的会话".into());
    }
    snap.level = level_for(snap.context_percent.unwrap_or(0.0));
    snap.sessions = rows_out.into_iter().take(5).map(|(r, _)| r).collect();
    snap
}