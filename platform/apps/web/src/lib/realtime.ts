import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@snezhok/contracts";
import { getDesktopAccessToken, getDesktopOrigin } from "./api.js";
import { desktop } from "./desktopBridge.js";

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: AppSocket | null = null;

export function getRealtimeSocket(): AppSocket {
  if (socket) return socket;
  const isNativeDesktop = desktop.isDesktop();
  const desktopBase = getDesktopOrigin();
  const appBase = import.meta.env.BASE_URL.replace(/\/$/, "");

  let socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;
  let socketPath = import.meta.env.VITE_SOCKET_PATH || `${appBase}/socket.io`;

  if (desktopBase) {
    const parsed = new URL(desktopBase);
    socketUrl = parsed.origin;
    const basePath = parsed.pathname.replace(/\/$/, "");
    socketPath = `${basePath}/socket.io`;
  }

  socket = io(socketUrl, {
    path: socketPath,
    autoConnect: false,
    auth: (cb) => {
      const token = getDesktopAccessToken();
      cb({ eventEnvelopeVersion: 1, ...(token ? { token } : {}) });
    },
    withCredentials: !isNativeDesktop,
    transports: isNativeDesktop ? ["websocket"] : ["websocket", "polling"],
  });
  return socket;
}

export function closeRealtimeSocket() {
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
}
