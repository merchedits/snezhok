import { LanguageContext, useT, type Language } from "./lib/i18n.js";
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, MessageCircle, X } from "lucide-react";
import type { Message } from "@snezhok/contracts";
import appIconUrl from "./assets/app-icon.svg";
import { AuthScreen } from "./components/AuthScreen.js";
import { DesktopTitlebar } from "./components/DesktopTitlebar.js";
import { productCapabilities } from "./config/productCapabilities.js";
import { SearchDialog } from "./components/SearchDialog.js";
import { IncomingCallOverlay } from "./components/IncomingCallOverlay.js";
import { desktop } from "./lib/desktopBridge.js";
import { unreadTitle } from "./lib/notifications.js";
import { useCall } from "./state/CallContext.js";
import { CallSurface } from "./components/CallSurface.js";
import { ChatView } from "./components/ChatView.js";
import { FriendsView } from "./components/FriendsView.js";
import { CompactCallBar, Navigation } from "./components/Navigation.js";
import { Settings } from "./components/Settings.js";
import { ConnectionNotice, EmptyState, IconButton, Spinner } from "./components/ui.js";
import { useApp } from "./state/AppContext.js";
import { parseCache, writeCache } from "./state/appContextDomain.js";

export function App() {
  const t = useT();
  const app = useApp("status", "bootstrap", "online", "socketConnected", "view", "selection", "settingsOpen", "searchOpen", "drawerOpen", "pinsOpen", "infoOpen", "setSearchOpen", "setDrawerOpen", "setPinsOpen", "setInfoOpen", "toast", "toastTone", "dismissToast", "pauseToast", "resumeToast", "selectStream");
  const [searchJump, setSearchJump] = useState<{ id: string; streamId: string } | null>(null);
  const selectStream = app.selectStream;
  const openMessage = useCallback((message: Message) => {
    selectStream({ kind: message.streamKind, id: message.streamId });
    setSearchJump({ id: message.id, streamId: message.streamId });
  }, [selectStream]);
  const messageJump = searchJump?.streamId === app.selection?.id ? searchJump : null;
  useEffect(() => { if (!messageJump) setSearchJump(null); }, [messageJump]);
  const conversations = app.bootstrap?.conversations ?? [];
  const channels = productCapabilities.servers ? app.bootstrap?.channels ?? [] : [];
  const call = useCall();
  const unreadCount = [...conversations, ...channels].reduce((count, item) => count + (item.unreadCount ?? 0), 0);
  useEffect(() => {
    document.title = unreadTitle(unreadCount);
    if (desktop.isDesktop()) void desktop.updateBadge(unreadCount, call.status === "connected" || call.status === "connecting");
  }, [unreadCount, call.status]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (app.status !== "ready" || event.defaultPrevented) return;
      const dialog = document.querySelector("[aria-modal=true]");
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !dialog) {
        event.preventDefault();
        app.setSearchOpen(true);
      }
      if (event.key !== "Escape" || dialog) return;
      if (app.pinsOpen) app.setPinsOpen(false);
      else if (app.infoOpen) app.setInfoOpen(false);
      else if (app.drawerOpen && !window.matchMedia?.("(max-width: 679px)").matches) app.setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [app]);
  const settings = app.bootstrap?.settings;
  const [guestLanguage, setGuestLanguage] = useState<Language>(() => parseCache<Language>("snezhok.guest.language") === "en" ? "en" : "ru");
  const [guestTheme, setGuestTheme] = useState<"light" | "dark" | "system">(() => {
    const stored = parseCache<string>("snezhok.guest.theme");
    return stored === "light" || stored === "dark" ? stored : "system";
  });
  const theme = settings?.theme ?? guestTheme;
  const language = settings?.language ?? guestLanguage;
  const inboxOpen = app.drawerOpen || (!app.selection && app.view === "stream");
  const [narrow, setNarrow] = useState(() => Boolean(window.matchMedia?.("(max-width: 679px)").matches));
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 679px)");
    if (!media) return;
    const sync = (event: MediaQueryListEvent) => setNarrow(event.matches);
    setNarrow(media.matches);
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, []);
  const showMobileCallBar = narrow && !inboxOpen && Boolean(call.roomId) && !call.surfaceOpen;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.lang = language;
    root.dataset.density = settings?.density || "comfortable";
    root.dataset.contrast = settings?.highContrast ? "high" : "normal";
    root.style.setProperty("--font-scale", String(settings?.fontScale || 1));
    root.style.setProperty("--bubble-radius", `${settings?.bubbleRadius ?? 16}px`);
    root.classList.toggle("reduce-motion", Boolean(settings?.reducedMotion));

    const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const syncThemeColor = () => {
      const dark = theme === "dark" || (theme === "system" && Boolean(media?.matches));
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#171220" : "#FAF9FC");
    };
    syncThemeColor();
    media?.addEventListener?.("change", syncThemeColor);
    return () => { media?.removeEventListener?.("change", syncThemeColor); };
  }, [language, settings, theme]);

  if (app.status === "checking") {
    return (
      <>
        <DesktopTitlebar />
        <main className="boot-screen">
          <img className="brand-mark" src={appIconUrl} alt="" width={56} height={56} />
          <span className="brand-wordmark" lang="ru">Снежок</span>
          <Spinner label={t("Loading Снежок")} />
        </main>
      </>
    );
  }
  if (app.status === "guest" || !app.bootstrap) {
    return <LanguageContext.Provider value={guestLanguage}>
      <DesktopTitlebar />
      <AuthScreen theme={guestTheme} onLanguage={(value) => {
        setGuestLanguage(value);
        writeCache("snezhok.guest.language", value);
      }} onTheme={(value) => {
        setGuestTheme(value);
        writeCache("snezhok.guest.theme", value);
      }} />
    </LanguageContext.Provider>;
  }

  return (
    <>
      <DesktopTitlebar online={app.online} socketConnected={app.socketConnected} signedIn />
      <div className={`app-shell ${productCapabilities.servers ? "has-server-rail" : ""} ${inboxOpen ? "is-inbox" : ""}`}>
        <Navigation onMessage={openMessage} showCallBar={!showMobileCallBar} />
        <main className="main-pane">
          {showMobileCallBar && <div className="mobile-call"><CompactCallBar /></div>}
          {app.view === "friends" ? <FriendsView /> : app.selection ? <ChatView searchJump={messageJump} /> : <section className="chat-view">
          <header className="content-header mobile-only">
            <IconButton label={t("Back to chats")} onClick={() => app.setDrawerOpen(true)}><ArrowLeft /></IconButton>
            <div className="header-title"><strong><span lang="ru">Снежок</span></strong></div>
          </header>
          <ConnectionNotice online={app.online} socketConnected={app.socketConnected} />
          <EmptyState icon={<MessageCircle />} text={t("No conversation selected.")} />
        </section>}</main>
        <CallSurface />
        <IncomingCallOverlay />
        {app.searchOpen && <SearchDialog onClose={() => app.setSearchOpen(false)} onMessage={openMessage} />}
        {app.settingsOpen && <Settings />}
        {app.toast && (
          <div
            className={`toast ${app.toastTone === "error" ? "is-error" : ""}`}
            role={app.toastTone === "error" ? "alert" : "status"}
            onMouseEnter={app.pauseToast}
            onMouseLeave={app.resumeToast}
            onFocus={app.pauseToast}
            onBlur={app.resumeToast}
          >
            {app.toastTone === "error" && <AlertCircle size={16} aria-hidden="true" />}
            <span>{app.toast}</span>
            <button type="button" className="toast-dismiss" aria-label={t("Dismiss")} onClick={app.dismissToast}><X size={15} /></button>
          </div>
        )}
      </div>
    </>
  );
}
