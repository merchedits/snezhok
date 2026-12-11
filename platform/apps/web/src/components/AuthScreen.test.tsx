import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageContext } from "../lib/i18n.js";
import { AppProvider } from "../state/AppContext.js";
import { AccountSecuritySection } from "./AccountSecuritySection.js";
import { AuthScreen } from "./AuthScreen.js";
import { DesktopTitlebar } from "./DesktopTitlebar.js";

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  requestPasswordReset: vi.fn(),
  confirmPasswordReset: vi.fn(),
  changePassword: vi.fn(),
  regenerateRecoveryCodes: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock("../lib/api.js", () => ({
  RequestError: class RequestError extends Error {
    readonly code: string;
    constructor(readonly status: number, payload: string | { code?: string; message?: string } = "ERR", message = "Request failed") {
      super(typeof payload === "string" ? message : payload.message ?? message);
      this.code = typeof payload === "string" ? payload : payload.code ?? "ERR";
    }
  },
  api: {
    me: (...a: any[]) => mocks.me(...a),
    login: (...a: any[]) => mocks.login(...a),
    register: (...a: any[]) => mocks.register(...a),
    requestPasswordReset: (...a: any[]) => mocks.requestPasswordReset(...a),
    confirmPasswordReset: (...a: any[]) => mocks.confirmPasswordReset(...a),
    changePassword: (...a: any[]) => mocks.changePassword(...a),
    regenerateRecoveryCodes: (...a: any[]) => mocks.regenerateRecoveryCodes(...a),
  },
}));

vi.mock("../lib/offlineStore.js", () => ({
  claimOfflineOwner: async () => false,
  cacheMessages: async () => undefined,
  loadCachedMessages: async () => [],
  loadOutbox: async () => [],
  clearOfflineData: async () => undefined,
  enqueueOutbox: async () => undefined,
  removeOutbox: async () => undefined,
  updateOutbox: async () => undefined,
  loadDraft: async () => "",
  saveDraft: async () => undefined,
}));

vi.mock("../lib/realtime.js", () => ({
  closeRealtimeSocket: vi.fn(),
  getRealtimeSocket: () => ({
    connected: false,
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    connect: vi.fn(),
    onAny: vi.fn(),
    offAny: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete (window as { __TAURI__?: unknown }).__TAURI__;
  document.documentElement.classList.remove("has-desktop-titlebar");
  localStorage.clear();
});

describe("AuthScreen confirmation, recovery, server-link removal & DesktopTitlebar", () => {
  it("never shows a server link input or toggle on AuthScreen", () => {
    mocks.me.mockRejectedValue(new Error("guest"));
    render(<AppProvider><LanguageContext.Provider value="en"><AuthScreen /></LanguageContext.Provider></AppProvider>);
    expect(screen.queryByText(/server address/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/change server/i)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(/merchedits\.xyz/i)).not.toBeInTheDocument();
  });

  it("enforces matching password confirmation and toggles password visibility on registration", () => {
    mocks.me.mockRejectedValue(new Error("guest"));
    render(<AppProvider><LanguageContext.Provider value="en"><AuthScreen /></LanguageContext.Provider></AppProvider>);

    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    const passwordInput = screen.getByLabelText("Password") as HTMLInputElement;
    const confirmInput = screen.getByLabelText("Confirm password") as HTMLInputElement;
    expect(passwordInput.type).toBe("password");

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(passwordInput.type).toBe("text");
    expect(confirmInput.type).toBe("text");

    fireEvent.change(passwordInput, { target: { value: "StrongPass123" } });
    fireEvent.change(confirmInput, { target: { value: "DifferentPass" } });
    expect(screen.getByText("Passwords do not match.")).toBeInTheDocument();
    const submitBtn = screen.getByRole("button", { name: "Create account" });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(confirmInput, { target: { value: "StrongPass123" } });
    expect(screen.queryByText("Passwords do not match.")).not.toBeInTheDocument();
    expect(submitBtn).not.toBeDisabled();
  });

  it("completes the 2-step Forgot Password flow and returns to Sign in with confirmation", async () => {
    mocks.me.mockRejectedValue(new Error("guest"));
    mocks.requestPasswordReset.mockResolvedValue({ delivery: "recovery", expiresInMinutes: 15, hint: null });
    mocks.confirmPasswordReset.mockResolvedValue({ success: true });

    render(<AppProvider><LanguageContext.Provider value="en"><AuthScreen /></LanguageContext.Provider></AppProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));

    fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "alice" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => expect(screen.getByLabelText("Reset or recovery code")).toBeInTheDocument());
    expect(screen.getByText(/Email sending isn't set up on this server yet/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your reset or recovery code.");

    fireEvent.change(screen.getByLabelText("Reset or recovery code"), { target: { value: "ABCD-EFGH-JKLM" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "NewSecurePass99" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "NewSecurePass99" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    await waitFor(() => expect(mocks.confirmPasswordReset).toHaveBeenCalledWith({
      identifier: "alice",
      code: "ABCD-EFGH-JKLM",
      newPassword: "NewSecurePass99",
    }));
    await waitFor(() => expect(screen.getByText("Password updated. Sign in with your new password.")).toBeInTheDocument());
  });

  it("shows email delivery notice and allows resending code when SMTP is enabled", async () => {
    mocks.me.mockRejectedValue(new Error("guest"));
    mocks.requestPasswordReset.mockResolvedValue({ delivery: "email", expiresInMinutes: 15, hint: "al***@merchedits.xyz" });

    render(<AppProvider><LanguageContext.Provider value="en"><AuthScreen /></LanguageContext.Provider></AppProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "alice" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => expect(screen.getByText(/We sent a 6-digit code to al\*\*\*@merchedits\.xyz/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    await waitFor(() => expect(screen.getByText("A new reset code was sent.")).toBeInTheDocument());
    expect(mocks.requestPasswordReset).toHaveBeenCalledTimes(2);
  });

  it("renders custom frameless DesktopTitlebar only on Tauri desktop and invokes window commands", async () => {
    const { rerender } = render(<LanguageContext.Provider value="en"><DesktopTitlebar /></LanguageContext.Provider>);
    expect(screen.queryByRole("group", { name: "Window controls" })).not.toBeInTheDocument();

    mocks.invoke.mockResolvedValue(false);
    (window as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke: mocks.invoke } };

    rerender(<LanguageContext.Provider value="en"><DesktopTitlebar signedIn online socketConnected /></LanguageContext.Provider>);
    expect(screen.getByRole("group", { name: "Window controls" })).toBeInTheDocument();
    expect(document.documentElement.classList.contains("has-desktop-titlebar")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    fireEvent.click(screen.getByRole("button", { name: "Maximize" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("window_minimize", undefined);
      expect(mocks.invoke).toHaveBeenCalledWith("window_toggle_maximize", undefined);
      expect(mocks.invoke).toHaveBeenCalledWith("window_close", undefined);
    });
  });

  it("never flashes a session-expired error on a fresh guest visit", async () => {
    const { RequestError } = await import("../lib/api.js");
    mocks.me.mockRejectedValue(new RequestError(401, { code: "UNAUTHORIZED", message: "Unauthorized" }));
    render(<AppProvider><LanguageContext.Provider value="en"><AuthScreen /></LanguageContext.Provider></AppProvider>);
    await waitFor(() => expect(mocks.me).toHaveBeenCalled());
    expect(screen.queryByText(/session has expired/i)).not.toBeInTheDocument();
  });

  it("shows inline error on wrong current password in AccountSecuritySection without ending session", async () => {
    const { RequestError } = await import("../lib/api.js");
    mocks.me.mockRejectedValue(new RequestError(401, { code: "UNAUTHORIZED", message: "Unauthorized" }));
    mocks.changePassword.mockRejectedValue(new RequestError(403, { code: "INVALID_PASSWORD", message: "Current password is incorrect." }));
    const expiredSpy = vi.fn();
    window.addEventListener("snezhok:auth-expired", expiredSpy);
    try {
      render(<AppProvider><LanguageContext.Provider value="en"><AccountSecuritySection /></LanguageContext.Provider></AppProvider>);
      await waitFor(() => expect(mocks.me).toHaveBeenCalled());
      expiredSpy.mockClear();
      fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "WrongPass1!" } });
      fireEvent.change(screen.getByLabelText("New password"), { target: { value: "NewPass123!" } });
      fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "NewPass123!" } });
      fireEvent.click(screen.getByRole("button", { name: "Update password" }));
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Current password is incorrect."));
      expect(expiredSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("snezhok:auth-expired", expiredSpy);
    }
  });
});
