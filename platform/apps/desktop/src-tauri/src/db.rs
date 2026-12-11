use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedMessageRecord {
    pub stream_id: String,
    pub message_id: String,
    pub client_id: Option<String>,
    pub sequence: i64,
    pub created_at: i64,
    pub sender_name: String,
    pub text: String,
    pub payload: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FtsSearchHit {
    pub stream_id: String,
    pub message_id: String,
    pub sequence: i64,
    pub created_at: i64,
    pub sender_name: String,
    pub snippet: String,
    pub payload: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxRecord {
    pub client_id: String,
    pub stream_id: String,
    pub payload: Value,
    pub created_at: i64,
    pub attempts: i64,
    pub next_retry_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPreferences {
    pub server_origin: String,
    pub close_to_tray: bool,
    pub start_on_login: bool,
    pub push_to_talk_shortcut: String,
    pub mute_shortcut: String,
    pub deafen_shortcut: String,
    pub hardware_acceleration: bool,
}

impl Default for DesktopPreferences {
    fn default() -> Self {
        Self {
            server_origin: crate::origin::DEFAULT_SERVER_ORIGIN.into(),
            close_to_tray: true,
            start_on_login: false,
            push_to_talk_shortcut: "Alt+V".into(),
            mute_shortcut: "Ctrl+Shift+M".into(),
            deafen_shortcut: "Ctrl+Shift+D".into(),
            hardware_acceleration: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseStats {
    pub db_bytes: u64,
    pub cached_messages: i64,
    pub outbox_count: i64,
    pub draft_count: i64,
}

const MAX_MESSAGES_PER_STREAM: i64 = 1500;
const GLOBAL_ACCOUNT: &str = "__global__";

pub struct LocalDatabase {
    path: PathBuf,
    conn: Mutex<Connection>,
}

impl LocalDatabase {
    pub fn open(path: PathBuf) -> Result<Self, AppError> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(&path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "temp_store", "MEMORY")?;
        conn.pragma_update(None, "cache_size", -16_384i64)?; // ~16 MiB page cache
        conn.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;

        init_schema(&conn)?;
        Ok(Self {
            path,
            conn: Mutex::new(conn),
        })
    }

    pub fn save_kv(&self, account_id: &str, key: &str, value: &Value) -> Result<(), AppError> {
        let encoded = serde_json::to_string(value)?;
        let now = now_ms();
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO kv_store(account_id, key, value, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(account_id, key)
             DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![account_id, key, encoded, now],
        )?;
        Ok(())
    }

    pub fn load_kv(&self, account_id: &str, key: &str) -> Result<Option<Value>, AppError> {
        let conn = self.conn.lock();
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM kv_store WHERE account_id = ?1 AND key = ?2",
                params![account_id, key],
                |row| row.get(0),
            )
            .optional()?;
        match raw {
            Some(text) => Ok(Some(serde_json::from_str(&text)?)),
            None => Ok(None),
        }
    }

    pub fn load_preferences(&self) -> Result<DesktopPreferences, AppError> {
        match self.load_kv(GLOBAL_ACCOUNT, "preferences")? {
            Some(val) => Ok(serde_json::from_value(val).unwrap_or_default()),
            None => Ok(DesktopPreferences::default()),
        }
    }

    pub fn save_preferences(&self, prefs: &DesktopPreferences) -> Result<(), AppError> {
        let val = serde_json::to_value(prefs)?;
        self.save_kv(GLOBAL_ACCOUNT, "preferences", &val)
    }

    pub fn load_window_geometry(&self) -> Result<Option<WindowGeometry>, AppError> {
        match self.load_kv(GLOBAL_ACCOUNT, "window_geometry")? {
            Some(val) => Ok(serde_json::from_value(val).ok()),
            None => Ok(None),
        }
    }

    pub fn save_window_geometry(&self, geom: &WindowGeometry) -> Result<(), AppError> {
        let val = serde_json::to_value(geom)?;
        self.save_kv(GLOBAL_ACCOUNT, "window_geometry", &val)
    }

    /// Atomically persists messages and updates the FTS5 full-text index in one transaction.
    pub fn upsert_messages(
        &self,
        account_id: &str,
        stream_id: &str,
        records: &[CachedMessageRecord],
    ) -> Result<usize, AppError> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;

        {
            let mut upsert_msg = tx.prepare_cached(
                "INSERT INTO messages(account_id, stream_id, message_id, client_id, sequence, created_at, sender_name, text, payload)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(account_id, stream_id, message_id) DO UPDATE SET
                   client_id = COALESCE(excluded.client_id, messages.client_id),
                   sequence = excluded.sequence,
                   created_at = excluded.created_at,
                   sender_name = excluded.sender_name,
                   text = excluded.text,
                   payload = excluded.payload",
            )?;
            let mut delete_fts = tx.prepare_cached(
                "DELETE FROM messages_fts WHERE account_id = ?1 AND stream_id = ?2 AND message_id = ?3",
            )?;
            let mut insert_fts = tx.prepare_cached(
                "INSERT INTO messages_fts(account_id, stream_id, message_id, sender_name, text)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;

            for record in records {
                let encoded = serde_json::to_string(&record.payload)?;
                upsert_msg.execute(params![
                    account_id,
                    stream_id,
                    record.message_id,
                    record.client_id,
                    record.sequence,
                    record.created_at,
                    record.sender_name,
                    record.text,
                    encoded,
                ])?;
                delete_fts.execute(params![account_id, stream_id, record.message_id])?;
                if !record.text.trim().is_empty() {
                    insert_fts.execute(params![
                        account_id,
                        stream_id,
                        record.message_id,
                        record.sender_name,
                        record.text,
                    ])?;
                }
            }
        }

        // Keep cache bounded per stream while preserving newest history.
        tx.execute(
            "DELETE FROM messages_fts
             WHERE account_id = ?1 AND stream_id = ?2
               AND message_id IN (
                 SELECT message_id FROM messages
                 WHERE account_id = ?1 AND stream_id = ?2
                 ORDER BY sequence DESC, created_at DESC
                 LIMIT -1 OFFSET ?3
               )",
            params![account_id, stream_id, MAX_MESSAGES_PER_STREAM],
        )?;
        tx.execute(
            "DELETE FROM messages
             WHERE account_id = ?1 AND stream_id = ?2
               AND message_id IN (
                 SELECT message_id FROM messages
                 WHERE account_id = ?1 AND stream_id = ?2
                 ORDER BY sequence DESC, created_at DESC
                 LIMIT -1 OFFSET ?3
               )",
            params![account_id, stream_id, MAX_MESSAGES_PER_STREAM],
        )?;

        tx.commit()?;
        Ok(records.len())
    }

    pub fn load_messages(
        &self,
        account_id: &str,
        stream_id: &str,
        limit: i64,
    ) -> Result<Vec<Value>, AppError> {
        let bounded = limit.clamp(1, MAX_MESSAGES_PER_STREAM);
        let conn = self.conn.lock();
        let mut stmt = conn.prepare_cached(
            "SELECT payload FROM (
               SELECT payload, sequence, created_at FROM messages
               WHERE account_id = ?1 AND stream_id = ?2
               ORDER BY sequence DESC, created_at DESC
               LIMIT ?3
             ) ORDER BY sequence ASC, created_at ASC",
        )?;
        let rows = stmt.query_map(params![account_id, stream_id, bounded], |row| {
            row.get::<_, String>(0)
        })?;
        let mut result = Vec::new();
        for raw in rows.flatten() {
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                result.push(parsed);
            }
        }
        Ok(result)
    }

    /// Instant offline full-text search across cached messages using SQLite FTS5 + BM25.
    pub fn search_messages_fts(
        &self,
        account_id: &str,
        query: &str,
        stream_id: Option<&str>,
        limit: i64,
    ) -> Result<Vec<FtsSearchHit>, AppError> {
        let Some(fts_query) = sanitize_fts_query(query) else {
            return Ok(Vec::new());
        };
        let bounded = limit.clamp(1, 100);
        let conn = self.conn.lock();
        let mut stmt = conn.prepare_cached(
            "SELECT m.stream_id, m.message_id, m.sequence, m.created_at, m.sender_name,
                    snippet(messages_fts, 4, '[', ']', '…', 12) AS snip,
                    m.payload
             FROM messages_fts
             JOIN messages m
               ON m.account_id = messages_fts.account_id
              AND m.stream_id = messages_fts.stream_id
              AND m.message_id = messages_fts.message_id
             WHERE messages_fts.account_id = ?1
               AND (?2 IS NULL OR messages_fts.stream_id = ?2)
               AND messages_fts MATCH ?3
             ORDER BY bm25(messages_fts), m.created_at DESC
             LIMIT ?4",
        )?;
        let rows = stmt.query_map(params![account_id, stream_id, fts_query, bounded], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
            ))
        })?;

        let mut hits = Vec::new();
        for entry in rows {
            let (s_id, m_id, seq, created_at, sender_name, snippet, payload_raw) = entry?;
            if let Ok(payload) = serde_json::from_str::<Value>(&payload_raw) {
                hits.push(FtsSearchHit {
                    stream_id: s_id,
                    message_id: m_id,
                    sequence: seq,
                    created_at,
                    sender_name,
                    snippet,
                    payload,
                });
            }
        }
        Ok(hits)
    }

    pub fn upsert_outbox(&self, account_id: &str, record: &OutboxRecord) -> Result<(), AppError> {
        let encoded = serde_json::to_string(&record.payload)?;
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO outbox(account_id, client_id, stream_id, payload, created_at, attempts, next_retry_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(account_id, client_id) DO UPDATE SET
               payload = excluded.payload,
               attempts = excluded.attempts,
               next_retry_at = excluded.next_retry_at",
            params![
                account_id,
                record.client_id,
                record.stream_id,
                encoded,
                record.created_at,
                record.attempts,
                record.next_retry_at,
            ],
        )?;
        Ok(())
    }

    pub fn remove_outbox(&self, account_id: &str, client_id: &str) -> Result<(), AppError> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM outbox WHERE account_id = ?1 AND client_id = ?2",
            params![account_id, client_id],
        )?;
        Ok(())
    }

    pub fn list_outbox(&self, account_id: &str) -> Result<Vec<OutboxRecord>, AppError> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare_cached(
            "SELECT client_id, stream_id, payload, created_at, attempts, next_retry_at
             FROM outbox
             WHERE account_id = ?1
             ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![account_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })?;
        let mut items = Vec::new();
        for entry in rows {
            let (client_id, stream_id, raw, created_at, attempts, next_retry_at) = entry?;
            if let Ok(payload) = serde_json::from_str(&raw) {
                items.push(OutboxRecord {
                    client_id,
                    stream_id,
                    payload,
                    created_at,
                    attempts,
                    next_retry_at,
                });
            }
        }
        Ok(items)
    }

    pub fn save_draft(&self, account_id: &str, stream_id: &str, text: &str) -> Result<(), AppError> {
        let conn = self.conn.lock();
        if text.is_empty() {
            conn.execute(
                "DELETE FROM drafts WHERE account_id = ?1 AND stream_id = ?2",
                params![account_id, stream_id],
            )?;
        } else {
            conn.execute(
                "INSERT INTO drafts(account_id, stream_id, text, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(account_id, stream_id) DO UPDATE SET
                   text = excluded.text, updated_at = excluded.updated_at",
                params![account_id, stream_id, text, now_ms()],
            )?;
        }
        Ok(())
    }

    pub fn load_draft(&self, account_id: &str, stream_id: &str) -> Result<String, AppError> {
        let conn = self.conn.lock();
        let val: Option<String> = conn
            .query_row(
                "SELECT text FROM drafts WHERE account_id = ?1 AND stream_id = ?2",
                params![account_id, stream_id],
                |row| row.get(0),
            )
            .optional()?;
        Ok(val.unwrap_or_default())
    }

    /// Atomically removes all cached data belonging to an account on sign-out/switch.
    pub fn wipe_account(&self, account_id: &str) -> Result<(), AppError> {
        if account_id == GLOBAL_ACCOUNT {
            return Err(AppError::Validation("Cannot wipe global preferences".into()));
        }
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM kv_store WHERE account_id = ?1", params![account_id])?;
        tx.execute("DELETE FROM messages_fts WHERE account_id = ?1", params![account_id])?;
        tx.execute("DELETE FROM messages WHERE account_id = ?1", params![account_id])?;
        tx.execute("DELETE FROM outbox WHERE account_id = ?1", params![account_id])?;
        tx.execute("DELETE FROM drafts WHERE account_id = ?1", params![account_id])?;
        tx.commit()?;
        let _ = conn.execute_batch("PRAGMA incremental_vacuum; PRAGMA wal_checkpoint(TRUNCATE);");
        Ok(())
    }

    pub fn stats(&self, account_id: &str) -> Result<DatabaseStats, AppError> {
        let conn = self.conn.lock();
        let cached_messages: i64 = conn.query_row(
            "SELECT count(*) FROM messages WHERE account_id = ?1",
            params![account_id],
            |row| row.get(0),
        )?;
        let outbox_count: i64 = conn.query_row(
            "SELECT count(*) FROM outbox WHERE account_id = ?1",
            params![account_id],
            |row| row.get(0),
        )?;
        let draft_count: i64 = conn.query_row(
            "SELECT count(*) FROM drafts WHERE account_id = ?1",
            params![account_id],
            |row| row.get(0),
        )?;
        let db_bytes = fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0);
        Ok(DatabaseStats {
            db_bytes,
            cached_messages,
            outbox_count,
            draft_count,
        })
    }
}

fn init_schema(conn: &Connection) -> Result<(), AppError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS kv_store (
           account_id TEXT NOT NULL,
           key TEXT NOT NULL,
           value TEXT NOT NULL,
           updated_at INTEGER NOT NULL,
           PRIMARY KEY (account_id, key)
         );
         CREATE TABLE IF NOT EXISTS messages (
           account_id TEXT NOT NULL,
           stream_id TEXT NOT NULL,
           message_id TEXT NOT NULL,
           client_id TEXT,
           sequence INTEGER NOT NULL,
           created_at INTEGER NOT NULL,
           sender_name TEXT NOT NULL DEFAULT '',
           text TEXT NOT NULL DEFAULT '',
           payload TEXT NOT NULL,
           PRIMARY KEY (account_id, stream_id, message_id)
         );
         CREATE INDEX IF NOT EXISTS idx_messages_stream_seq
           ON messages(account_id, stream_id, sequence DESC, created_at DESC);
         CREATE INDEX IF NOT EXISTS idx_messages_client_id
           ON messages(account_id, client_id)
           WHERE client_id IS NOT NULL;
         CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
           account_id UNINDEXED,
           stream_id UNINDEXED,
           message_id UNINDEXED,
           sender_name,
           text,
           tokenize='unicode61 remove_diacritics 2'
         );
         CREATE TABLE IF NOT EXISTS outbox (
           account_id TEXT NOT NULL,
           client_id TEXT NOT NULL,
           stream_id TEXT NOT NULL,
           payload TEXT NOT NULL,
           created_at INTEGER NOT NULL,
           attempts INTEGER NOT NULL DEFAULT 0,
           next_retry_at INTEGER NOT NULL DEFAULT 0,
           PRIMARY KEY (account_id, client_id)
         );
         CREATE TABLE IF NOT EXISTS drafts (
           account_id TEXT NOT NULL,
           stream_id TEXT NOT NULL,
           text TEXT NOT NULL,
           updated_at INTEGER NOT NULL,
           PRIMARY KEY (account_id, stream_id)
         );",
    )?;
    Ok(())
}

/// Converts arbitrary user input into a safe prefix-matching FTS5 query,
/// supporting Russian/Cyrillic and Latin tokens without FTS syntax errors.
fn sanitize_fts_query(raw: &str) -> Option<String> {
    let tokens: Vec<String> = raw
        .split(|ch: char| !ch.is_alphanumeric() && ch != '_')
        .filter(|tok| !tok.is_empty())
        .take(8)
        .map(|tok| format!("\"{}\"*", tok.replace('"', "")))
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" AND "))
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_db(name: &str) -> (LocalDatabase, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "snezhok-db-test-{}-{}",
            name,
            uuid::Uuid::new_v4()
        ));
        let path = dir.join("snezhok.sqlite");
        (LocalDatabase::open(path).unwrap(), dir)
    }

    #[test]
    fn indexes_cyrillic_and_latin_fts5_and_wipes_account_atomically() {
        let (db, dir) = temp_db("fts");
        let records = vec![
            CachedMessageRecord {
                stream_id: "conv-1".into(),
                message_id: "m-1".into(),
                client_id: Some("c-1".into()),
                sequence: 1,
                created_at: 1000,
                sender_name: "Мерч".into(),
                text: "Привет! Тестируем молниеносный поиск Снежка".into(),
                payload: json!({"id":"m-1","text":"Привет! Тестируем молниеносный поиск Снежка"}),
            },
            CachedMessageRecord {
                stream_id: "conv-1".into(),
                message_id: "m-2".into(),
                client_id: Some("c-2".into()),
                sequence: 2,
                created_at: 2000,
                sender_name: "Alex".into(),
                text: "Discord-grade LiveKit audio at 60fps!".into(),
                payload: json!({"id":"m-2","text":"Discord-grade LiveKit audio at 60fps!"}),
            },
        ];

        db.upsert_messages("acc-a", "conv-1", &records).unwrap();
        db.upsert_messages("acc-b", "conv-1", &records[..1]).unwrap();

        let ru_hits = db
            .search_messages_fts("acc-a", "молниенос", None, 20)
            .unwrap();
        assert_eq!(ru_hits.len(), 1);
        assert_eq!(ru_hits[0].message_id, "m-1");

        // Punctuation/special operators must never throw FTS5 syntax errors.
        let en_hits = db
            .search_messages_fts("acc-a", "LiveKit-audio (60fps) \"test\"", Some("conv-1"), 20)
            .unwrap();
        assert_eq!(en_hits.len(), 0); // "test" not in m-2
        let exact_hits = db
            .search_messages_fts("acc-a", "LiveKit 60fps", Some("conv-1"), 20)
            .unwrap();
        assert_eq!(exact_hits.len(), 1);
        assert_eq!(exact_hits[0].message_id, "m-2");

        // Wiping acc-a must not disturb acc-b or global preferences.
        db.save_preferences(&DesktopPreferences {
            close_to_tray: false,
            ..DesktopPreferences::default()
        })
        .unwrap();
        db.wipe_account("acc-a").unwrap();

        assert!(db.load_messages("acc-a", "conv-1", 50).unwrap().is_empty());
        assert!(db
            .search_messages_fts("acc-a", "LiveKit", None, 10)
            .unwrap()
            .is_empty());
        assert_eq!(db.load_messages("acc-b", "conv-1", 50).unwrap().len(), 1);
        assert!(!db.load_preferences().unwrap().close_to_tray);

        let _ = fs::remove_dir_all(dir);
    }
}
