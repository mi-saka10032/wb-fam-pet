// Cursor 状态读取：只读打开 state.vscdb。
//
// 实测（macOS，Cursor 本地库）：
//   composerHeaders：会话列表，value 是 JSON，含 name / contextUsagePercent / lastUpdatedAt
//   cursorDiskKV 键 composerData:<id>：contextTokensUsed / contextTokenLimit /
//     contextUsagePercent / status / generatingBubbleIds / modelConfig.modelName
//
// 额度（请求次数、美元消耗）不在本地库里。usageData 实测为空对象，
// serverConfig 也没有用量缓存。那笔账在 Cursor 云端，这里对不上。

use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::path::PathBuf;

use crate::workbuddy::{self, SessionRow, Snapshot};

/// 候选数据库路径，按优先级。环境变量命中时不再猜默认目录。
pub fn db_candidates() -> Vec<PathBuf> {
    if let Ok(p) = std::env::var("CURSOR_STATE_DB") {
        if !p.is_empty() {
            return vec![PathBuf::from(p)];
        }
    }
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(d) = std::env::var("CURSOR_DATA_DIR") {
        if !d.is_empty() {
            roots.push(PathBuf::from(d));
        }
    }
    if cfg!(target_os = "windows") {
        let roaming = std::env::var("APPDATA")
            .ok()
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                workbuddy::home_dir().map(|h| h.join("AppData").join("Roaming"))
            });
        if let Some(roaming) = roaming {
            roots.push(roaming.join("Cursor"));
            roots.push(roaming.join("Cursor - Insiders"));
        }
    } else if cfg!(target_os = "macos") {
        if let Some(home) = workbuddy::home_dir() {
            let base = home.join("Library").join("Application Support");
            roots.push(base.join("Cursor"));
            roots.push(base.join("Cursor - Insiders"));
        }
    } else if let Some(cfg) = std::env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| workbuddy::home_dir().map(|h| h.join(".config")))
    {
        roots.push(cfg.join("Cursor"));
        roots.push(cfg.join("Cursor - Insiders"));
    }
    if roots.is_empty() {
        return vec![PathBuf::from("state.vscdb")];
    }
    roots
        .into_iter()
        .map(|r| r.join("User").join("globalStorage").join("state.vscdb"))
        .collect()
}

pub fn db_path() -> PathBuf {
    let candidates = db_candidates();
    candidates
        .iter()
        .find(|p| p.exists())
        .cloned()
        .or_else(|| candidates.into_iter().next())
        .unwrap_or_else(|| PathBuf::from("state.vscdb"))
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn num(v: &Value, key: &str) -> Option<f64> {
    match v.get(key)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn int_at(v: &Value, key: &str) -> Option<i64> {
    match v.get(key)? {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn is_running(data: &Value) -> bool {
    let status = data.get("status").and_then(|v| v.as_str()).unwrap_or("");
    if matches!(
        status.to_ascii_lowercase().as_str(),
        "generating" | "running" | "working" | "in_progress" | "applying"
    ) {
        return true;
    }
    data.get("generatingBubbleIds")
        .and_then(|v| v.as_array())
        .map(|a| !a.is_empty())
        .unwrap_or(false)
}

struct Head {
    id: String,
    title: String,
    percent: Option<f64>,
    updated_at: i64,
}

fn table_exists(conn: &Connection, name: &str) -> bool {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
        [name],
        |_| Ok(()),
    )
    .is_ok()
}

pub fn read_snapshot() -> Snapshot {
    let mut snap = Snapshot {
        user: workbuddy::user_name(),
        fetched_at: now_ms(),
        source: "cursor".into(),
        credits_known: false,
        ..Default::default()
    };
    let path = db_path();
    if !path.exists() {
        snap.error = Some(format!("找不到 Cursor 数据库: {}", path.display()));
        return snap;
    }
    let conn = match Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(c) => c,
        Err(e) => {
            snap.error = Some(format!("打开 Cursor 数据库失败: {e}"));
            return snap;
        }
    };
    let _ = conn.busy_timeout(std::time::Duration::from_millis(1500));
    if !table_exists(&conn, "composerHeaders") || !table_exists(&conn, "cursorDiskKV") {
        snap.error = Some("Cursor 数据库里没有 composerHeaders / cursorDiskKV（版本可能太旧）".into());
        return snap;
    }

    let sql = "SELECT composerId, value, COALESCE(lastUpdatedAt, recency, createdAt, 0)
               FROM composerHeaders
               WHERE COALESCE(isArchived, 0) = 0 AND COALESCE(isSubagent, 0) = 0
               ORDER BY COALESCE(recency, lastUpdatedAt, createdAt, 0) DESC
               LIMIT 20";
    let mut heads: Vec<Head> = Vec::new();
    match conn.prepare(sql) {
        Ok(mut st) => {
            let it = st.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            });
            if let Ok(it) = it {
                for (id, raw, at_col) in it.flatten() {
                    let parsed = raw.as_deref().and_then(|s| serde_json::from_str::<Value>(s).ok());
                    let name = parsed
                        .as_ref()
                        .and_then(|v| v.get("name"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let percent = parsed.as_ref().and_then(|v| num(v, "contextUsagePercent"));
                    let updated_at = parsed
                        .as_ref()
                        .and_then(|v| int_at(v, "lastUpdatedAt"))
                        .filter(|n| *n > 0)
                        .unwrap_or(at_col);
                    heads.push(Head {
                        id,
                        title: name,
                        percent,
                        updated_at,
                    });
                }
            }
        }
        Err(e) => {
            snap.error = Some(format!("查询 Cursor 会话失败: {e}"));
            return snap;
        }
    }

    let pick = heads
        .iter()
        .position(|h| h.percent.is_some())
        .or_else(|| heads.iter().position(|h| !h.title.is_empty()));
    let Some(i) = pick else {
        snap.error = Some("没有可跟随的 Cursor 会话".into());
        return snap;
    };

    let mut percent = heads[i].percent;
    let mut used = None;
    let mut window = None;
    let mut model = None;
    let mut running = false;
    let mut updated_at = heads[i].updated_at;
    let key = format!("composerData:{}", heads[i].id);
    if let Some(raw) = kv_string(&conn, &key) {
        if let Ok(data) = serde_json::from_str::<Value>(&raw) {
            if let Some(p) = num(&data, "contextUsagePercent") {
                percent = Some(p);
            }
            used = int_at(&data, "contextTokensUsed").or_else(|| {
                data.get("promptTokenBreakdown")
                    .and_then(|b| int_at(b, "totalUsedTokens"))
            });
            window = int_at(&data, "contextTokenLimit").or_else(|| {
                data.get("promptTokenBreakdown")
                    .and_then(|b| int_at(b, "maxTokens"))
            });
            model = data
                .get("modelConfig")
                .and_then(|m| m.get("modelName"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            running = is_running(&data);
            if let Some(at) = int_at(&data, "lastUpdatedAt").filter(|n| *n > 0) {
                updated_at = at;
            }
            if heads[i].title.is_empty() {
                if let Some(name) = data.get("name").and_then(|v| v.as_str()).map(str::trim) {
                    if !name.is_empty() {
                        heads[i].title = name.to_string();
                    }
                }
            }
        }
    }

    let title = if heads[i].title.is_empty() {
        "未命名会话".to_string()
    } else {
        heads[i].title.clone()
    };
    snap.session_id = Some(heads[i].id.clone());
    snap.title = Some(title.clone());
    snap.model = model;
    snap.context_percent = percent;
    snap.used_tokens = used;
    snap.window_tokens = window;
    snap.running = running;
    snap.idle_ms = (snap.fetched_at - updated_at).max(0);
    snap.ok = true;
    snap.level = workbuddy::level_for(percent.unwrap_or(0.0));
    snap.session_count = heads.len() as i64;

    let mut order = vec![i];
    order.extend((0..heads.len()).filter(|n| *n != i));
    snap.sessions = order
        .into_iter()
        .take(5)
        .map(|n| {
            let h = &heads[n];
            let current = n == i;
            SessionRow {
                id: h.id.clone(),
                title: if h.title.is_empty() {
                    "未命名会话".into()
                } else {
                    h.title.clone()
                },
                percent: if current { percent.unwrap_or(0.0) } else { h.percent.unwrap_or(0.0) },
                used: if current { used.unwrap_or(0) } else { 0 },
                size: if current { window.unwrap_or(0) } else { 0 },
                credit: 0.0,
                running: current && running,
                current,
                updated_at: if current { updated_at } else { h.updated_at },
            }
        })
        .collect();
    snap
}

/// composerData 在库里是 TEXT，不是 BLOB。按字节去读会直接失败，
/// 百分比还能从 composerHeaders 拿到，token 数就空了。
fn kv_string(conn: &Connection, key: &str) -> Option<String> {
    if let Ok(text) = conn.query_row(
        "SELECT value FROM cursorDiskKV WHERE key = ?1",
        [key],
        |r| r.get::<_, String>(0),
    ) {
        return Some(text);
    }
    let bytes: Vec<u8> = conn
        .query_row(
            "SELECT value FROM cursorDiskKV WHERE key = ?1",
            [key],
            |r| r.get(0),
        )
        .ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_local_cursor_db_when_present() {
        let path = super::db_path();
        if !path.exists() {
            return;
        }
        let snap = super::read_snapshot();
        assert!(snap.ok, "{:?} ({})", snap.error, path.display());
        assert_eq!(snap.source, "cursor");
        assert!(!snap.credits_known);
        assert!(snap.session_id.is_some());
        assert!(snap.context_percent.unwrap_or(0.0) >= 0.0);
        assert!(snap.context_percent.is_some(), "当前会话应带上下文占比");
        assert!(snap.used_tokens.unwrap_or(0) > 0, "上下文已用 token 不该是空的");
        assert!(snap.window_tokens.unwrap_or(0) > 0, "上下文窗口不该是空的");
    }
}
