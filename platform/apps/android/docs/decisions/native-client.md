# Native Android client boundaries

The alpha uses the existing Snezhok API, per-recipient Socket.IO stream, and LiveKit rooms. The package ID is `xyz.merchedits.snezhok.next` so it can coexist with the installed client. This build makes no server or legacy-app changes.

Room owns the account projection, cursor checkpoints, outgoing message queue, and attachment work records. The projection is scoped to a locally generated session ID. DataStore stores credentials encrypted by an Android Keystore key. HTTP and the media adapters check the active session before authorizing access. Media authorization is restricted to the authenticated origin and file route. Authentication redirects are disabled.

An optimistic message uses the sender's client ID from enqueue through commit. Realtime stores the applied-event marker in the same transaction as the payload. The backend uses global cursors without contiguous per-user numbering. Live events can race a replay, so reconnect starts from an acknowledged replay boundary and deduplicates already applied cursors. A rejected replay refreshes the bootstrap projection and the latest page of cached conversations.

Media is copied to private storage before the UI acknowledges enqueue. WorkManager resumes from the server's byte offset and finalizes the same upload session if it is still usable. Finalization moves the attachment into the message queue in one Room transaction. Local cancellation removes the work record and attempts remote cleanup. The server's upload expiry handles cleanup when a request cannot reach it.

Keeping React Native would preserve existing native integrations but would also retain their runtime and UI boundaries. A custom database, transfer scheduler, or WebRTC layer would add substantial maintenance risk. This app uses the requested Compose, Room, OkHttp, Socket.IO, Coil, Media3, and LiveKit packages and AndroidX WorkManager for durable transfers. The AudioSwitch fork is the dependency pinned by LiveKit 2.30.0. Its repository filter exposes that module alone. The bundled licenses cover Onest and Phosphor. Release dependency, signing, and legal checks still belong to Snezhok's tester workflow.

Rollback during this phase is switching back to the existing app. The alpha maintains its own installation and local cache. Validation requires JVM protocol tests, a debug APK, and separate physical-device evidence for account journeys, media, call behavior and timing, and transfer recovery.
