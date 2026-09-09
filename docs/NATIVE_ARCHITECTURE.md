# Native architecture

Snezhok retains Telegram's proven Android presentation and media machinery while
replacing the Telegram protocol, persistence and account model behind explicit
Snezhok boundaries.

```text
Telegram-derived views and animation state machines
                    |
Snezhok presentation models and typed UI commands
                    |
Repositories / use cases / durable outbox
                    |
Snezhok SQLite projections and transfer queue
                    |
REST, Socket.IO, authenticated media and audited call transport
```

## Retained presentation systems

- `ChatAttachAlert` and its gallery/document layouts.
- `ChatActivityEnterView` recording gestures and animations.
- `InstantCameraView` video-note capture and presentation.
- Opus recording and waveform JNI routines in `jni/audio.c`.
- `SeekBarWaveform` rendering and interaction.
- `PhotoViewer` zoom, pan, transitions and media controls.
- `ChatActivity` selection/action-mode presentation.
- Telegram reaction picker, bubble rendering and optimistic animation.
- Telegram video transcoding primitives.

## Forbidden transport shortcuts

Snezhok repositories must not persist or transmit `TLRPC` objects and must not
use `ConnectionsManager`, `SendMessagesHelper`, `MessagesStorage` or Telegram's
`FileLoader` as Snezhok protocol abstractions. Those classes encode MTProto IDs,
requests, reconciliation and storage semantics that do not match the Snezhok API.

A temporary presentation bridge may translate a Snezhok model for an isolated
view during migration, but no server, database, outbox or business rule may
depend on that bridge.

## First vertical slice

1. Secure, update-stable login/register/refresh session.
2. Cached `/bootstrap` inbox projection.
3. Cursor-paged direct-message history and idempotent text outbox.
4. Socket resume, stream join/leave and message/read/presence events.
5. Authenticated attachment upload/download with progress.
6. Retained Telegram interaction surfaces wired to Snezhok commands.

`SnezhokCore` now implements the first transport and session foundation without
adding another HTTP/JSON dependency. `SnezhokPreviewApp` gives it an isolated
debug-only application identity while the retained UI is migrated.

## Session execution and recovery

`SessionManager` owns one background executor. Its store factory creates Android
preferences on that worker, and initialization, authentication, refresh, bootstrap,
and logout all return `Future` outcomes. UI code reads `current()`, `state()`, and
`failure()` without waiting; it must observe Futures from a background task and
post the result to its lifecycle-aware presentation owner. Never call `Future.get`
on the UI thread. `LOADING`, signed-out `READY`, and `FAILED` are distinct states.

The worker serializes refresh rotation. Account changes invalidate the generation
immediately; an older response cannot update credentials or return another
account's bootstrap. Switching accounts clears the previous durable session
before authentication. Every replacement waits for an acknowledged disk commit.
A failed rotated-token write enters `FAILED` with no accepted session; sign in
again to recover. Failed logout stays failed until a subsequent clear succeeds.
A storage migration failure preserves the readable source record and surfaces the
error. `close()` invalidates results and cancels queued work.

This keeps the existing HTTP client, Keystore encryption, and SharedPreferences
storage. A new authentication framework or database would not remove the need
for these ordering and durability guarantees.

Run the bounded JVM checks with Java 17+ and an Android 23+ platform jar:

```sh
ANDROID_JAR=/path/to/android.jar JSON_JAR=/path/to/org-json.jar bash scripts/test-session-core.sh
```

The checks cover worker loading, refresh serialization, stale logout responses,
write/clear failures and recovery, plus Android's clear commit result. They do
not establish Keystore behavior, cold-start timing, or a working native UI on a
phone. The native branch remains an undistributed foundation.
