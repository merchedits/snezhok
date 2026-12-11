# Snezhok for Windows (Rust Desktop Client)

Native Rust desktop application built with **Tauri v2**, **SQLite + FTS5** (`rusqlite`),
**Windows DPAPI** encrypted session storage, async **streaming chunked file transfers**
(`reqwest` + `tokio`), **global Push-to-Talk & Mute/Deafen shortcuts**, **Windows system tray**,
**single-instance enforcement**, **Windows Registry autostart**, and **native Toast notifications**.

## Architecture

- `src-tauri/src/db.rs` — Bundled SQLite 3 (WAL mode + FTS5 full-text search across Cyrillic and Latin history, offline outbox, drafts, preferences, window bounds, atomic account wipe).
- `src-tauri/src/vault.rs` — OS-protected token vault (Windows DPAPI `CryptProtectData` on Windows; AES-256-GCM on Linux/tests).
- `src-tauri/src/transfer.rs` — Streaming chunked uploader (`HEAD`/`PATCH`/`409` offset resume + SHA-256) and resumable HTTP `Range` downloader.
- `src-tauri/src/hotkey.rs` — Global Push-to-Talk, Toggle Mute, and Toggle Deafen hotkeys working inside fullscreen apps and games.
- `src-tauri/src/tray.rs` — System tray with unread/call tooltips, quick audio controls, and minimize-to-tray.
- `src-tauri/src/autostart.rs` — Native Windows `HKCU\...\Run` startup registration.

## Commands

```bash
# Run Rust unit & integration tests (FTS5 search, DPAPI/AES vault, Range resume, origin validation)
npm run test --workspace=@snezhok/desktop

# Strict Clippy lint
npm run clippy --workspace=@snezhok/desktop

# Cross-compile check for Windows x86_64 MSVC from Linux
npm run check:windows --workspace=@snezhok/desktop

# Build release Windows .exe + NSIS installer from Linux (cargo-xwin + makensis)
npm run build:windows --workspace=@snezhok/desktop
```
