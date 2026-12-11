import { useEffect, useState } from "react";
import { Minus, Square, X } from "lucide-react";
import appIconUrl from "../assets/app-icon.svg";
import { desktop } from "../lib/desktopBridge.js";
import { useT } from "../lib/i18n.js";

export function DesktopTitlebar({ online = true, socketConnected = false, signedIn = false }: {
  online?: boolean;
  socketConnected?: boolean;
  signedIn?: boolean;
}) {
  const t = useT();
  const isDesktop = desktop.isDesktop();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isDesktop) return;
    document.documentElement.classList.add("has-desktop-titlebar");
    let active = true;
    const syncMax = () => {
      void desktop.windowIsMaximized().then((v) => { if (active && v !== null) setMaximized(v); }).catch(() => undefined);
    };
    syncMax();
    window.addEventListener("resize", syncMax);
    return () => {
      active = false;
      window.removeEventListener("resize", syncMax);
      document.documentElement.classList.remove("has-desktop-titlebar");
    };
  }, [isDesktop]);

  if (!isDesktop) return null;

  const toggleMaximize = () => {
    void desktop.windowToggleMaximize().then((v) => { if (v !== null) setMaximized(v); }).catch(() => undefined);
  };

  return (
    <header className="desktop-titlebar" data-tauri-drag-region>
      <div
        className="titlebar-drag"
        data-tauri-drag-region
        onDoubleClick={toggleMaximize}
        onMouseDown={(event) => {
          if (event.button === 0 && event.detail === 1) void desktop.windowStartDrag().catch(() => undefined);
        }}
      >
        <img className="titlebar-icon" src={appIconUrl} alt="" width={16} height={16} />
        <span className="titlebar-title" lang="ru">Снежок</span>
        {signedIn && (
          <span
            className={`titlebar-status-dot ${!online ? "is-offline" : socketConnected ? "is-online" : "is-syncing"}`}
            title={!online ? t("Offline") : socketConnected ? t("Connected") : t("Connecting…")}
          />
        )}
      </div>
      <div className="titlebar-controls" role="group" aria-label={t("Window controls")}>
        <button type="button" className="titlebar-btn" aria-label={t("Minimize")} onClick={() => void desktop.windowMinimize()}>
          <Minus size={14} strokeWidth={1.8} />
        </button>
        <button type="button" className="titlebar-btn" aria-label={maximized ? t("Restore") : t("Maximize")} onClick={toggleMaximize}>
          {maximized ? (
            <svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.3} aria-hidden="true">
              <rect x="1.5" y="3.5" width="7" height="7" rx="1" />
              <path d="M3.5 3.5V2.2a.7.7 0 0 1 .7-.7h5.6a.7.7 0 0 1 .7.7v5.6a.7.7 0 0 1-.7.7H8.5" />
            </svg>
          ) : <Square size={12} strokeWidth={1.8} />}
        </button>
        <button type="button" className="titlebar-btn is-close" aria-label={t("Close")} onClick={() => void desktop.windowClose()}>
          <X size={15} strokeWidth={1.8} />
        </button>
      </div>
    </header>
  );
}
