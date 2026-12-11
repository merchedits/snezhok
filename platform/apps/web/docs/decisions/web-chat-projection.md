# Web chat projection and virtual history

The browser owns one Zustand store per mounted app session. Shell subscribers select the fields they render. Conversation rows retain their identity through unrelated updates. Message rows subscribe independently to their read state. IndexedDB remains the owner of cached messages, drafts, and queued sends.

The realtime adapter supports atomic v1 envelopes and legacy Socket.IO events. During resume, it buffers and sorts envelopes before reducing them. The in-memory cursor advances after reduction. The bootstrap cache keeps the last authoritative snapshot checkpoint so a browser restart can replay updates to the best-effort IndexedDB projection. Account verification precedes socket connection and outbox delivery.

TanStack Virtual handles measured rows, stable keys, prepend anchoring, and following new messages at the bottom. The previous full DOM list did not bound mounts, and a custom virtualizer would duplicate the library's measurement and anchoring behavior. Zustand provides a provider-scoped store and selector subscriptions without adding another message repository. Both packages are locked MIT dependencies in the web workspace.

Rollback can revert the web revision without migrating IndexedDB or changing the HTTP and Socket.IO contracts. Component tests exercise a 320-message history and check that typing, presence, shell, and unrelated conversation updates leave mounted message rows unchanged. Projection tests cover replay ordering, stale cursors, attachment derivatives, read receipts, and legacy deletion.
