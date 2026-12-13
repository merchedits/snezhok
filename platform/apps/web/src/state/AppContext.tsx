import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { AppStoreContext, createAppStore, stateSetter, useAppState, type AppState, type FriendsTab } from "./store.js";
import type {
  AppSettings,
  Attachment,
  BootstrapPayload,
  FriendEntry,
  Id,
  Message,
  MessageKind,
  UserSummary,
} from "@snezhok/contracts";
import { api, RequestError, type AuthCredentials, type ConversationPreferences, type DeleteScope } from "../lib/api.js";
import { desktop } from "../lib/desktopBridge.js";
import {
  claimOfflineOwner,
  clearOfflineData,
} from "../lib/offlineStore.js";
import { closeRealtimeSocket, getRealtimeSocket } from "../lib/realtime.js";
import { connectProjection } from "./realtimeProjection.js";
import { LanguageContext, translate } from "../lib/i18n.js";
import { useMessageOperations } from "./useMessageOperations.js";
import { notifyMessage } from "../lib/notifications.js";
import { cacheBootstrap, cacheSelection, cachedOwnerId, clearCachedSession, initialSelection, parseCache, selectionKey, setCachedOwner, userMessage, type StreamSelection } from "./appContextDomain.js";
export type { StreamSelection } from "./appContextDomain.js";

type AuthStatus = "checking" | "guest" | "ready";
type View = "stream" | "friends";

export interface AppContextValue {
  status: AuthStatus;
  verified: boolean;
  bootstrap: BootstrapPayload | null;
  me: UserSummary | null;
  selection: StreamSelection | null;
  view: View;
  friendsTab: FriendsTab;
  messages: Message[];
  loadingMessages: boolean;
  hasOlderMessages: boolean;
  replyingTo: Message | null;
  editing: Message | null;
  drawerOpen: boolean;
  infoOpen: boolean;
  settingsOpen: boolean;
  settingsSection: "voice" | null;
  searchOpen: boolean;
  pinsOpen: boolean;
  online: boolean;
  socketConnected: boolean;
  toast: string | null;
  toastTone: "info" | "error";
  authError: string | null;
  login: (credentials: AuthCredentials) => Promise<void>;
  register: (credentials: AuthCredentials) => Promise<void>;
  logout: () => Promise<void>;
  refreshBootstrap: () => Promise<void>;
  selectStream: (selection: StreamSelection) => void;
  showFriends: (tab?: FriendsTab) => void;
  updateConversationPreferences: (id: Id, patch: ConversationPreferences) => Promise<void>;
  setDrawerOpen: (open: boolean) => void;
  setInfoOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean, section?: "voice" | "profile") => void;
  setSearchOpen: (open: boolean) => void;
  setPinsOpen: (open: boolean) => void;
  setReplyingTo: (message: Message | null) => void;
  setEditing: (message: Message | null) => void;
  retryHistory: () => Promise<void>;
  loadOlder: () => Promise<void>;
  findMessage: (messageId: Id, active: () => boolean) => Promise<number>;
  sendMessage: (input: { text: string; kind: MessageKind; attachments: Attachment[]; replyTo?: Message | null }, queued?: () => void) => Promise<void>;
  editLatestMessage: () => boolean;
  sendSticker: (sticker: import("../lib/stickers.js").Sticker) => Promise<void>;
  retryMessage: (message: Message) => Promise<void>;
  editMessage: (message: Message, text: string) => Promise<void>;
  deleteMessage: (message: Message, scope: DeleteScope) => Promise<void>;
  reactToMessage: (message: Message, emoji: string) => Promise<void>;
  togglePin: (message: Message) => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  updateProfile: (patch: Partial<Pick<UserSummary, "displayName" | "bio" | "statusText">>) => Promise<void>;
  replaceFriend: (entry: FriendEntry) => void;
  removeFriendEntry: (userId: Id) => void;
  announce: (message: string, values?: Record<string, string | number>) => void;
  dismissToast: () => void;
  pauseToast: () => void;
  resumeToast: () => void;
  clearAuthError: () => void;
  clearOfflineCache: () => Promise<void>;
}

const EMPTY_MESSAGES: Message[] = [];
type ProjectedState = Pick<AppContextValue, "verified" | "messages" | "loadingMessages" | "hasOlderMessages" | "me"> & Pick<AppState, "status" | "bootstrap" | "selection" | "view" | "friendsTab" | "replyingTo" | "editing" | "drawerOpen" | "infoOpen" | "settingsOpen" | "settingsSection" | "searchOpen" | "pinsOpen" | "online" | "socketConnected" | "toast" | "toastTone" | "authError">;
type Actions = Omit<AppContextValue, keyof ProjectedState>;
const AppActions = createContext<Actions | null>(null);

export function AppProvider({ children }: PropsWithChildren) {
  const [store] = useState(createAppStore);
  const { status, bootstrap, verified } = useStore(store, useShallow(
    (state) => ({ status: state.status, bootstrap: state.bootstrap, verified: state.verified }),
  ));
  const {
    setStatus,
    setBootstrap,
    setSelection,
    setView,
    setMessagesByStream,
    setCursors,
    setReplyingTo,
    setEditing,
    setDrawerOpen,
    setInfoOpen,
    setSettingsOpen,
    setSearchOpen,
    setPinsOpen,
    setOnline,
    setSocketConnected,
    setTypingByStream,
    setAuthError,
  } = useMemo(() => ({
    setStatus: stateSetter(store, "status"),
    setBootstrap: stateSetter(store, "bootstrap"),
    setSelection: stateSetter(store, "selection"),
    setView: stateSetter(store, "view"),
    setMessagesByStream: stateSetter(store, "messagesByStream"),
    setCursors: stateSetter(store, "cursors"),
    setReplyingTo: stateSetter(store, "replyingTo"),
    setEditing: stateSetter(store, "editing"),
    setDrawerOpen: stateSetter(store, "drawerOpen"),
    setInfoOpen: stateSetter(store, "infoOpen"),
    setSettingsOpen: (open: boolean, section?: "voice" | "profile") => store.setState({ settingsOpen: open, settingsSection: open ? section ?? null : null }),
    setSearchOpen: stateSetter(store, "searchOpen"),
    setPinsOpen: stateSetter(store, "pinsOpen"),
    setOnline: stateSetter(store, "online"),
    setSocketConnected: stateSetter(store, "socketConnected"),
    setTypingByStream: stateSetter(store, "typingByStream"),
    setAuthError: stateSetter(store, "authError"),
  }), [store]);
  const toastTimer = useRef<number | null>(null);
  const toastDuration = useRef<number>(4000);
  const flushingOutbox = useRef(new Set<Id>());
  const settingsGeneration = useRef(0);
  const settingsQueue = useRef<Promise<void>>(Promise.resolve());
  const offlineClear = useRef<Promise<void>>(Promise.resolve());
  const sessionGeneration = useRef(0);
  const ownerRef = useRef<Id | null>(bootstrap?.me.id ?? null);
  const eventCursorRef = useRef(bootstrap?.eventCursor ?? 0);
  const sessionIsActive = useCallback((generation: number, ownerId: Id | null) => (
    generation === sessionGeneration.current && ownerId !== null && ownerRef.current === ownerId
  ), []);

  const invalidateSession = useCallback(() => {
    store.setState({
      verified: false, typingByStream: {}, readByStream: {}, historyFailed: {}, loadedRangesByStream: {}, historyGapsByStream: {}, loadingByStream: {}, attachmentUpdates: {}, deletedByStream: {}, pinsRevision: {}, hiddenMessages: {}, pendingPreferences: {}, friendsTab: "all",
      editing: null, replyingTo: null, searchOpen: false, pinsOpen: false, infoOpen: false, settingsOpen: false, settingsSection: null, drawerOpen: false, toast: null,
    });
    eventCursorRef.current = 0;
    sessionGeneration.current += 1;
    ownerRef.current = null;
    settingsGeneration.current += 1;
    flushingOutbox.current.clear();
  }, [store]);

  const dismissToast = useCallback(() => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = null;
    store.setState({ toast: null, toastTone: "info" });
  }, [store]);

  const pauseToast = useCallback(() => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = null;
  }, []);

  const resumeToast = useCallback(() => {
    if (!store.getState().toast || toastTimer.current) return;
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null;
      store.setState({ toast: null, toastTone: "info" });
    }, toastDuration.current);
  }, [store]);

  const clearAuthError = useCallback(() => setAuthError(null), [setAuthError]);

  const announce = useCallback((message: string, values?: Record<string, string | number>) => {
    const language = store.getState().bootstrap?.settings.language;
    const localizedValues = values && Object.fromEntries(Object.entries(values).map(([key, value]) => [key, typeof value === "string" ? translate(language, value) : value]));
    const rendered = translate(language, message, localizedValues);
    const isWarning = /fail|could not|error|unable|incorrect|denied|permission|allow|не удалось|ошибк|неверн|запрещ|разреш/i.test(rendered);
    toastDuration.current = isWarning || rendered.length > 56 ? 5600 : 4000;
    store.setState({ toast: rendered, toastTone: isWarning ? "error" : "info" });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null;
      store.setState({ toast: null, toastTone: "info" });
    }, toastDuration.current);
  }, [store]);

  const applyBootstrap = useCallback((payload: BootstrapPayload, advanceCursor = true) => {
    ownerRef.current = payload.me.id;
    const current = store.getState().bootstrap;
    const currentPayload = current && current.me.id === payload.me.id && payload.eventCursor < eventCursorRef.current
      ? { ...payload, conversations: current.conversations, channels: current.channels, friends: current.friends, eventCursor: current.eventCursor }
      : payload;
    if (advanceCursor) eventCursorRef.current = Math.max(eventCursorRef.current, currentPayload.eventCursor);
    setBootstrap(currentPayload);
    cacheBootstrap(currentPayload);
    setSelection((current) => {
      const streams = current?.kind === "conversation" ? currentPayload.conversations : currentPayload.channels;
      return current && streams.some((item) => item.id === current.id) ? current : initialSelection(currentPayload);
    });
  }, [store]);

  const prepareOfflineOwner = useCallback(async (payload: BootstrapPayload) => {
    await offlineClear.current.catch(() => undefined);
    const previous = cachedOwnerId();
    const changed = await claimOfflineOwner(payload.me.id);
    if (changed || (previous && previous !== payload.me.id)) {
      eventCursorRef.current = 0;
      store.setState({ readByStream: {}, attachmentUpdates: {}, typingByStream: {}, historyFailed: {}, loadedRangesByStream: {}, historyGapsByStream: {}, loadingByStream: {} });
      clearCachedSession({ preserveOwner: true });
      setMessagesByStream({});
      setCursors({});
      setSelection(null);
    }
    setCachedOwner(payload.me.id);
    ownerRef.current = payload.me.id;
  }, [store]);

  const refreshBootstrap = useCallback(async () => {
    const generation = sessionGeneration.current;
    const ownerId = ownerRef.current;
    const payload = await api.bootstrap();
    if (!sessionIsActive(generation, ownerId) || payload.me.id !== ownerId) return;
    applyBootstrap(payload);
  }, [applyBootstrap, sessionIsActive]);

  useEffect(() => {
    let active = true;
    let checking = false;
    const generation = sessionGeneration.current;
    const verify = async () => {
      const cached = store.getState().bootstrap;
      if (checking || store.getState().verified || generation !== sessionGeneration.current) return;
      checking = true;
      try {
        const identity = await api.me();
        if (!active || generation !== sessionGeneration.current) return;
        const sameOwner = cached?.me.id === identity.user.id;
        if (cached && !sameOwner) {
          store.setState({ status: "checking", bootstrap: null, selection: null, messagesByStream: {}, cursors: {} });
        }
        const payload = await api.bootstrap();
        if (!active || generation !== sessionGeneration.current) return;
        if (payload.me.id !== identity.user.id) throw new Error("Session changed during verification");
        await prepareOfflineOwner(payload);
        if (!active || generation !== sessionGeneration.current) return;
        applyBootstrap(payload, !sameOwner);
        const mobileInbox = !cached && Boolean(window.matchMedia?.("(max-width: 679px)").matches);
        store.setState(mobileInbox ? { verified: true, status: "ready", drawerOpen: true } : { verified: true, status: "ready" });
      } catch (error) {
        if (!active || generation !== sessionGeneration.current) return;
        if (error instanceof RequestError && error.status === 401) {
          window.dispatchEvent(new Event("snezhok:auth-expired"));
        } else if (store.getState().bootstrap) {
          setStatus("ready");
        } else {
          setAuthError(userMessage(error));
          setStatus("guest");
        }
      } finally { checking = false; }
    };
    const retry = () => { if (store.getState().bootstrap) void verify(); };
    const onVisible = () => { if (document.visibilityState === "visible") retry(); };
    void verify();
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [applyBootstrap, prepareOfflineOwner, store]);

  useEffect(() => {
    const expire = () => {
      const state = store.getState();
      const hadSession = Boolean(ownerRef.current || state.bootstrap || state.status === "ready");
      const accountId = ownerRef.current ?? undefined;
      invalidateSession();
      closeRealtimeSocket();
      setBootstrap(null);
      setSelection(null);
      setMessagesByStream({});
      setCursors({});
      clearCachedSession();
      if (desktop.isDesktop()) void desktop.clearVaultSession(accountId).catch(() => undefined);
      offlineClear.current = clearOfflineData();
      void offlineClear.current.catch(() => undefined);
      setAuthError(hadSession ? "Your session has expired. Sign in again." : null);
      setStatus("guest");
    };
    window.addEventListener("snezhok:auth-expired", expire);
    return () => window.removeEventListener("snezhok:auth-expired", expire);
  }, [invalidateSession, store]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const { loadMessages, loadOlder, findMessage, sendMessage, sendSticker, editLatestMessage, retryMessage, editMessage, deleteMessage, reactToMessage, togglePin } = useMessageOperations(
    store, { sessionGeneration, ownerRef, sessionIsActive, flushingOutbox }, announce,
  );

  useEffect(() => {
    if (status !== "ready" || !bootstrap || !verified) return;
    const socket = getRealtimeSocket();
    const ownerId = bootstrap.me.id;
    const generation = sessionGeneration.current;
    const projection = connectProjection(socket, store, eventCursorRef, {
      active: () => sessionIsActive(generation, ownerId),
      onMessage: (message, state) => notifyMessage(message, state.bootstrap!, (target) => selectStream(target)),
      onCall: (payload) => window.dispatchEvent(new CustomEvent("snezhok:call-updated", { detail: payload })),
    });
    const onConnect = () => {
      setSocketConnected(true);
      projection.resume(() => {
        void refreshBootstrap().then(() => {
          const active = store.getState().selection;
          if (active) void loadMessages(active);
        }).catch(() => undefined);
      });
      const active = store.getState().selection;
      if (active) socket.emit("stream:join", { streamId: active.id }, () => undefined);
    };
    const onDisconnect = () => { setSocketConnected(false); setTypingByStream({}); };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    if (socket.connected) onConnect(); else socket.connect();

    return () => {
      projection.dispose();
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      closeRealtimeSocket();
      setSocketConnected(false);
    };
  }, [bootstrap?.me.id, refreshBootstrap, sessionIsActive, status, store, verified]);

  const authenticate = useCallback(async (mode: "login" | "register", credentials: AuthCredentials) => {
    invalidateSession();
    const generation = sessionGeneration.current;
    setAuthError(null);
    try {
      await offlineClear.current.catch(() => undefined);
      if (mode === "login") await api.login(credentials);
      else {
        await api.register(credentials);
        const guestLang = parseCache<string>("snezhok.guest.language");
        const guestTheme = parseCache<string>("snezhok.guest.theme");
        const guestPatch: Partial<AppSettings> = {};
        if (guestLang === "en" || guestLang === "ru") guestPatch.language = guestLang;
        if (guestTheme === "light" || guestTheme === "dark" || guestTheme === "system") guestPatch.theme = guestTheme;
        if (Object.keys(guestPatch).length > 0) await api.settings.update(guestPatch).catch(() => undefined);
      }
      const payload = await api.bootstrap();
      if (generation !== sessionGeneration.current) return;
      await prepareOfflineOwner(payload);
      if (generation !== sessionGeneration.current) return;
      applyBootstrap(payload);
      const mobileInbox = Boolean(window.matchMedia?.("(max-width: 679px)").matches);
      store.setState({ verified: true, status: "ready", drawerOpen: mobileInbox });
    } catch (error) {
      if (error instanceof RequestError) {
        if (error.status === 429) setAuthError("Too many attempts. Try again in a moment.");
        else if (error.status === 409 && /username/i.test(error.message)) setAuthError("This username is already taken.");
        else if (error.status === 409 && /email/i.test(error.message)) setAuthError("This email is already registered.");
        else if (error.status === 401) setAuthError("Incorrect username or password.");
        else if (error.status >= 500) setAuthError("The server is temporarily unavailable. Try again in a moment.");
        else setAuthError(mode === "login" ? "Could not sign in. Check your username and password." : "Could not create your account. Check the fields and try again.");
      } else {
        setAuthError("Check your internet connection and try again.");
      }
      throw error;
    }
  }, [applyBootstrap, invalidateSession, prepareOfflineOwner, store]);

  const logout = useCallback(async () => {
    const accountId = ownerRef.current ?? undefined;
    invalidateSession();
    const lifecycle: Promise<unknown>[] = [];
    window.dispatchEvent(new CustomEvent("snezhok:before-logout", {
      detail: { waitUntil: (promise: Promise<unknown>) => lifecycle.push(promise) },
    }));
    await Promise.allSettled(lifecycle);
    try { await api.logout(accountId); } finally {
      closeRealtimeSocket();
      setBootstrap(null);
      setSelection(null);
      setMessagesByStream({});
      setCursors({});
      clearCachedSession();
      offlineClear.current = clearOfflineData();
      await offlineClear.current.catch(() => undefined);
      setStatus("guest");
    }
  }, [invalidateSession]);

  const selectStream = useCallback((next: StreamSelection) => {
    const previous = store.getState().selection;
    if (previous?.id === next.id && previous.kind === next.kind) {
      setView("stream");
      setDrawerOpen(false);
      return;
    }
    const socket = getRealtimeSocket();
    if (previous && socket.connected) socket.emit("stream:leave", { streamId: previous.id });
    setSelection(next);
    cacheSelection(next);
    setView("stream");
    setReplyingTo(null);
    setEditing(null);
    setDrawerOpen(false);
    setInfoOpen(false);
    setPinsOpen(false);
    if (socket.connected) socket.emit("stream:join", { streamId: next.id }, () => undefined);
  }, [store]);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const session = sessionGeneration.current;
    const ownerId = ownerRef.current;
    const generation = ++settingsGeneration.current;
    setBootstrap((current) => current ? { ...current, settings: { ...current.settings, ...patch } } : current);
    settingsQueue.current = settingsQueue.current.catch(() => undefined).then(async () => {
      if (!sessionIsActive(session, ownerId)) return;
      try {
        const result = await api.settings.update(patch);
        if (sessionIsActive(session, ownerId) && generation === settingsGeneration.current) setBootstrap((current) => {
          if (!current) return current;
          const next = { ...current, settings: result.settings };
          cacheBootstrap(next);
          return next;
        });
      } catch (error) {
        if (!sessionIsActive(session, ownerId)) return;
        announce(userMessage(error));
        if (generation === settingsGeneration.current) await refreshBootstrap().catch(() => undefined);
      }
    });
    await settingsQueue.current;
  }, [announce, refreshBootstrap, sessionIsActive]);

  const updateConversationPreferences = useCallback(async (id: Id, patch: ConversationPreferences) => {
    const generation = sessionGeneration.current;
    const ownerId = ownerRef.current;
    const state = store.getState();
    const previous = state.bootstrap?.conversations.find((item) => item.id === id);
    if (!previous || previous.saved || state.pendingPreferences[id]) return;
    if (!state.online || !state.verified) {
      announce("Connect to change chat preferences.");
      return;
    }
    store.setState({ pendingPreferences: { ...state.pendingPreferences, [id]: true } });
    try {
      const { conversation } = await api.updateConversationPreferences(id, patch);
      if (!sessionIsActive(generation, ownerId)) return;
      setBootstrap((current) => {
        if (!current) return current;
        const conversations = current.conversations.map((item) => {
          if (item.id !== id) return item;
          // A realtime summary can arrive before the response. Preserve its
          // message metadata and any preference changed since this request began.
          const pinned = (patch.pinned !== undefined || patch.archived === true) && item.pinned === previous.pinned ? conversation.pinned : item.pinned;
          const archived = (patch.archived !== undefined || patch.pinned === true) && item.archived === previous.archived ? conversation.archived : item.archived;
          const muted = patch.muted !== undefined && item.muted === previous.muted ? conversation.muted : item.muted;
          return pinned === item.pinned && archived === item.archived && muted === item.muted ? item : { ...item, pinned, archived, muted };
        });
        const next = { ...current, conversations };
        cacheBootstrap(next);
        return next;
      });
    } catch (error) {
      if (sessionIsActive(generation, ownerId)) announce(userMessage(error));
    } finally {
      if (sessionIsActive(generation, ownerId)) {
        store.setState(({ pendingPreferences }) => ({ pendingPreferences: { ...pendingPreferences, [id]: false } }));
      }
    }
  }, [announce, sessionIsActive, setBootstrap, store]);

  const updateProfile = useCallback(async (patch: Partial<Pick<UserSummary, "displayName" | "bio" | "statusText">>) => {
    const generation = sessionGeneration.current;
    const ownerId = ownerRef.current;
    try {
      const result = await api.profile(patch);
      if (!sessionIsActive(generation, ownerId)) return;
      setBootstrap((current) => {
        if (!current) return current;
        const next = { ...current, me: { ...current.me, ...result.me } };
        cacheBootstrap(next);
        return next;
      });
      announce("Profile saved.");
    } catch (error) { if (sessionIsActive(generation, ownerId)) announce(userMessage(error)); }
  }, [announce, sessionIsActive]);

  const clearOfflineCache = useCallback(async () => {
    try {
      await clearOfflineData();
      flushingOutbox.current.clear();
      setMessagesByStream({});
      setCursors({});
      announce("Offline data cleared.");
    } catch (error) {
      announce("Offline data could not be cleared: {error}", { error: userMessage(error) });
    }
  }, [announce]);

  const replaceFriend = useCallback((entry: FriendEntry) => {
    setBootstrap((current) => current ? { ...current, friends: [...current.friends.filter((item) => item.user.id !== entry.user.id), entry] } : current);
  }, []);

  const removeFriendEntry = useCallback((userId: Id) => {
    setBootstrap((current) => current ? { ...current, friends: current.friends.filter((item) => item.user.id !== userId) } : current);
  }, []);

  const actions = useMemo<Actions>(() => ({
    login: (credentials) => authenticate("login", credentials),
    register: (credentials) => authenticate("register", credentials),
    logout,
    refreshBootstrap,
    selectStream,
    showFriends: (tab = "all") => { store.setState({ view: "friends", friendsTab: tab, drawerOpen: false }); },
    updateConversationPreferences,
    setDrawerOpen,
    setInfoOpen,
    setSettingsOpen,
    setSearchOpen,
    setPinsOpen,
    setReplyingTo,
    setEditing,
    retryHistory: async () => { const target = store.getState().selection; if (target) await loadMessages(target); },
    loadOlder,
    findMessage,
    sendMessage,
    sendSticker,
    editLatestMessage,
    retryMessage,
    editMessage,
    deleteMessage,
    reactToMessage,
    togglePin,
    updateSettings,
    updateProfile,
    replaceFriend,
    removeFriendEntry,
    announce,
    dismissToast,
    pauseToast,
    resumeToast,
    clearAuthError,
    clearOfflineCache,
  }), [
    announce, authenticate, clearAuthError, deleteMessage, dismissToast, editMessage, findMessage, loadMessages, loadOlder, logout, pauseToast, reactToMessage,
    refreshBootstrap, resumeToast, retryMessage, selectStream, sendMessage, togglePin, updateProfile, updateSettings,
    replaceFriend, removeFriendEntry, clearOfflineCache, sendSticker, editLatestMessage, updateConversationPreferences, store,
  ]);

  return <AppStoreContext.Provider value={store}><AppActions.Provider value={actions}><LanguageContext.Provider value={bootstrap?.settings.language ?? "ru"}>{children}</LanguageContext.Provider></AppActions.Provider></AppStoreContext.Provider>;
}

function project(state: AppState): ProjectedState {
  const { messagesByStream, cursors, readByStream, deletedByStream, attachmentUpdates, loadingByStream, historyFailed, loadedRangesByStream, historyGapsByStream, typingByStream, hiddenMessages, pinsRevision, pendingPreferences, ...shell } = state;
  const key = state.selection ? selectionKey(state.selection) : "";
  return {
    ...shell,
    me: state.bootstrap?.me ?? null,
    messages: messagesByStream[key] ?? EMPTY_MESSAGES,
    loadingMessages: Boolean(loadingByStream[key]),
    hasOlderMessages: Boolean(cursors[key]),
  };
}

export function useAppActions() {
  const actions = useContext(AppActions);
  if (!actions) throw new Error("AppProvider is missing");
  return actions;
}

export function useApp<K extends keyof AppContextValue = keyof AppContextValue>(...keys: K[]): Pick<AppContextValue, K> {
  const actions = useContext(AppActions);
  if (!actions) throw new Error("AppProvider is missing");
  return useAppState(useShallow((state) => {
    const value = { ...project(state), ...actions };
    return (keys.length ? Object.fromEntries(keys.map((key) => [key, value[key]])) : value) as Pick<AppContextValue, K>;
  }));
}
