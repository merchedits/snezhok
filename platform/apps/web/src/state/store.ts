import { useContext, createContext } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { AttachmentLifecycleUpdate, BootstrapPayload, Id, Message } from "@snezhok/contracts";
import { cachedBootstrap, initialSelection, type SequenceRange, type StreamSelection } from "./appContextDomain.js";

export type FriendsTab = "all" | "online" | "requests";

type AuthStatus = "checking" | "guest" | "ready";

export function createAppStore() {
  const bootstrap = cachedBootstrap();
  return createStore(() => ({
    verified: false,
    status: (bootstrap ? "ready" : "checking") as AuthStatus,
    bootstrap,
    selection: bootstrap ? initialSelection(bootstrap) : null as StreamSelection | null,
    view: "stream" as "stream" | "friends",
    friendsTab: "all" as FriendsTab,
    pendingPreferences: {} as Record<Id, boolean>,
    pinsRevision: {} as Record<Id, number>,
    hiddenMessages: {} as Record<Id, boolean>,
    messagesByStream: {} as Record<string, Message[]>,
    cursors: {} as Record<string, string | null>,
    readByStream: {} as Record<Id, Record<Id, number>>,
    deletedByStream: {} as Record<string, Record<Id, number>>,
    attachmentUpdates: {} as Record<Id, AttachmentLifecycleUpdate>,
    historyFailed: {} as Record<string, boolean>,
    loadedRangesByStream: {} as Record<string, SequenceRange[]>,
    historyGapsByStream: {} as Record<string, Id[]>,
    loadingByStream: {} as Record<string, boolean>,
    replyingTo: null as Message | null,
    editing: null as Message | null,
    drawerOpen: false,
    infoOpen: false,
    settingsOpen: false,
    settingsSection: null as "voice" | "profile" | null,
    searchOpen: false,
    pinsOpen: false,
    online: navigator.onLine,
    socketConnected: false,
    toast: null as string | null,
    toastTone: "info" as "info" | "error",
    typingByStream: {} as Record<Id, Id[]>,
    authError: null as string | null,
  }));
}

export type AppStore = ReturnType<typeof createAppStore>;
export type AppState = ReturnType<AppStore["getState"]>;
export const AppStoreContext = createContext<AppStore | null>(null);

export function useAppState<T>(selector: (state: AppState) => T): T {
  const store = useContext(AppStoreContext);
  if (!store) throw new Error("AppProvider is missing");
  return useStore(store, selector);
}

export function stateSetter<K extends keyof AppState>(store: AppStore, key: K) {
  return (value: AppState[K] | ((current: AppState[K]) => AppState[K])) => {
    store.setState((state) => {
      const next = typeof value === "function" ? value(state[key]) : value;
      return Object.is(next, state[key]) ? state : { [key]: next } as Pick<AppState, K>;
    });
  };
}

export function hasRead(state: AppState, message: Message) {
  return Boolean(message.readByOthers) || Object.entries(state.readByStream[message.streamId] ?? {}).some(
    ([id, sequence]) => id !== message.sender.id && sequence >= message.sequence,
  );
}

export function updateRead(state: AppState, streamId: Id, userId: Id, sequence: number) {
  const current = state.readByStream[streamId];
  if ((current?.[userId] ?? 0) >= sequence) return state;
  return { readByStream: { ...state.readByStream, [streamId]: { ...current, [userId]: sequence } } };
}
