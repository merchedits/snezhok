# Windows Desktop Client in Rust (Tauri v2 + Native Rust Core)

- Status: Accepted
- Date: 2026-12-10
- Owner: Snezhok engineering
- Supersedes: none

## Context and outcome

Snezhok requires a high-performance Windows desktop client that delivers Discord-grade
voice, video, and 60 fps screen sharing alongside Telegram-grade responsiveness, instant
offline launch, native full-text search, global Push-to-Talk hotkeys (working inside
fullscreen games and creative tools), system tray persistence, OS-protected credentials,
and multi-gigabyte streaming file transfers without Electron's ~180 MB Chromium + Node.js
runtime overhead.

## Evidence

- Existing implementation: `apps/web` already implements the approved Lilac design system,
  virtualized transcripts (`@tanstack/react-virtual`), Zustand state isolation, Socket.IO
  durable cursor reconciliation, and LiveKit WebRTC (`livekit-client`).
- Toolchain and target environment: Windows 10/11 ships Evergreen Edge WebView2
  system-wide; the build host provides `rustc 1.100`, `tauri-cli 2.13`, `cargo-xwin 0.24`,
  `x86_64-pc-windows-msvc` SDK/CRT, and `makensis` for reproducible NSIS installers.
- License compatibility: Tauri v2 (Apache-2.0/MIT), `rusqlite` (MIT), `reqwest`
  (Apache-2.0/MIT), `tokio` (MIT), and `windows-sys` (Apache-2.0/MIT) are fully compatible
  with Snezhok's `GPL-3.0-or-later` license.

## Options

| Option | Correctness & UX | Performance & Footprint | Maintenance & Risk |
| --- | --- | --- | --- |
| **Tauri v2 + Native Rust Core (`apps/desktop`)** | Full Lilac UI parity, native Windows IME/emoji/Cyrillic shaping, hardware AV1/VP9/H.264 WebRTC + WASAPI screen-share audio, plus compiled Rust SQLite FTS5, DPAPI vault, streaming transfers, tray, and global hotkeys | Tiny binary (~8–15 MB installer), zero Node.js runtime, shared OS WebView2, compiled native Rust DB/crypto/I/O | Single shared UI codebase with `apps/web`, cleanly cross-compiles to `x86_64-pc-windows-msvc` with NSIS installer |
| Pure Rust GUI (`egui` / `iced`) + `webrtc-sys` | Requires rebuilding full chat UI, rich text, video/audio codecs (FFmpeg), and Windows screen-share audio mixer from scratch | Smallest theoretical RAM floor, but links large prebuilt C++ `libwebrtc` + FFmpeg binaries | Highest maintenance cost (4th divergent UI), high `webrtc-sys` cross-compile risk |
| Electron | Full Chromium parity | ~180+ MB installer, duplicate Chromium + Node.js process per app, high idle RAM | Explicitly rejected for Snezhok's performance standard |

## Decision

Implement `apps/desktop` using **Tauri v2** with a **compiled Rust core engine** owning:

1. **Local Persistence & Search (`db.rs`)**: Bundled SQLite (WAL mode) with **FTS5**
   full-text offline message search, bootstrap/conversation caching, durable outbox,
   window state, desktop preferences, and atomic account wipe on sign-out.
2. **Credential Vault (`vault.rs`)**: Windows **DPAPI** (`CryptProtectData` /
   `CryptUnprotectData`) protection for auth tokens on Windows, with AES-256-GCM
   encrypted storage on non-Windows hosts/tests.
3. **Resumable Streaming Transfers (`transfer.rs`)**: Native `tokio` + `reqwest`
   (rustls) chunked uploader (`HEAD`/`PATCH`/`409` offset recovery + SHA-256) and
   resumable HTTP `Range` downloader streaming directly to/from disk.
4. **OS Integration (`tray.rs`, `hotkey.rs`, `autostart.rs`, `lib.rs`)**: System tray
   with close-to-tray and mute/deafen controls, global Push-to-Talk & audio hotkeys,
   single-instance enforcement, Windows Registry autostart, and native Toast notifications.
5. **WebView2 Media & Call Runtime**: Shares the optimized `apps/web` bundle via a typed
   `desktopBridge` adapter, enabling hardware WebRTC codecs, 60 fps screen sharing with
   system audio, per-user audio mixer, and local AI noise suppression.

## Validation & Rollback

- Automated: `cargo test`, `cargo clippy -- -D warnings`, and Windows cross-compilation
  (`cargo tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc`) producing a
  verified `Snezhok.exe` and NSIS setup installer.
- Physical Windows verification (required before stable promotion): install NSIS package
  on Windows 10/11, verify DPAPI session persistence across reboot, global PTT inside a
  fullscreen app, 1080p60 screen share with audio, and tray notifications.
- Rollback: Desktop is an additive client (`apps/desktop`) with zero breaking changes
  to `apps/web` or mobile; backend adds additive `"windows"` session platform support.
