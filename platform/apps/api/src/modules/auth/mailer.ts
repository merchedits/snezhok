import { randomUUID } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { config } from "../../config.js";

export type SmtpSettings = {
  host: string;
  port: number;
  secure: boolean;
  user?: string | undefined;
  pass?: string | undefined;
  from: string;
  ehloHost?: string | undefined;
};

export function isResendConfigured(): boolean {
  return Boolean(config.RESEND_API_KEY?.trim() && (config.RESEND_FROM?.trim() || config.SMTP_FROM?.trim()));
}

export function isEmailDeliveryConfigured(): boolean {
  return isResendConfigured() || Boolean(config.SMTP_HOST?.trim() && config.SMTP_FROM?.trim());
}

export function extractEmailAddress(raw: string): string {
  const match = /<([^<>]+)>/.exec(raw);
  return (match ? match[1]! : raw).trim();
}

function defaultEhloHost(): string {
  try {
    const primary = config.APP_ORIGINS[0];
    return primary ? new URL(primary).hostname || "chat.merchedits.xyz" : "chat.merchedits.xyz";
  } catch {
    return "chat.merchedits.xyz";
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch),
  );
}

function dotStuff(content: string): string {
  return content.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
}

export function buildResetEmailContent(code: string, username: string) {
  const subject = "Снежок — Код сброса пароля / Password reset code";
  const safeUser = escapeHtml(username);
  const safeCode = escapeHtml(code);

  const text = [
    `Здравствуйте, ${username}!`,
    "",
    `Ваш код для сброса пароля в Снежке: ${code}`,
    "Код действует 15 минут. Если вы не запрашивали сброс пароля, просто проигнорируйте это письмо.",
    "",
    "---",
    `Hi ${username},`,
    `Your Snezhok password reset code is: ${code}`,
    "This code expires in 15 minutes. If you didn't request this, you can safely ignore this email.",
  ].join("\r\n");

  const html = [
    "<!doctype html><html><body style=\"margin:0;padding:24px;background:#f5f3f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#14121d;\">",
    "<div style=\"max-width:460px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px;border:1px solid #e6e0f3;\">",
    "<div style=\"font-size:20px;font-weight:700;color:#14121d;margin-bottom:8px;\">Снежок</div>",
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#3d374c;">Здравствуйте, <strong>${safeUser}</strong>! Ваш код для сброса пароля:</p>`,
    `<div style="margin:18px 0;padding:16px 20px;background:#f4f0ff;border:1px solid #d8c4ff;border-radius:12px;text-align:center;font-size:30px;font-weight:700;letter-spacing:6px;color:#5234b4;">${safeCode}</div>`,
    "<p style=\"margin:0 0 18px;font-size:13px;line-height:1.5;color:#63696e;\">Код действует 15 минут. Если вы не запрашивали сброс, просто проигнорируйте это письмо.</p>",
    "<hr style=\"border:none;border-top:1px solid #ece8f6;margin:18px 0;\" />",
    `<p style="margin:0;font-size:13px;line-height:1.5;color:#63696e;">Hi ${safeUser}, your Snezhok password reset code is <strong>${safeCode}</strong>. It expires in 15 minutes.</p>`,
    "</div></body></html>",
  ].join("");

  return { subject, text, html };
}

function buildResetEmailMime(to: string, fromAddress: string, code: string, username: string, ehloHost: string): string {
  const { subject, text, html } = buildResetEmailContent(code, username);
  const boundary = `snezhok-${randomUUID().replace(/-/g, "")}`;

  const headers = [
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${ehloHost}>`,
    `From: =?UTF-8?B?${Buffer.from("Снежок").toString("base64")}?= <${fromAddress}>`,
    `To: <${to}>`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const body = [
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    text,
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    html,
    `--${boundary}--`,
  ].join("\r\n");

  return `${headers.join("\r\n")}\r\n\r\n${dotStuff(body)}\r\n.`;
}

export async function sendResendMessage(
  settings: { apiKey: string; from: string; endpoint?: string | undefined },
  message: { to: string; subject: string; text: string; html: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const fromValue = settings.from.includes("<") ? settings.from.trim() : `Snezhok <${settings.from.trim()}>`;
  const endpoint = settings.endpoint ?? "https://api.resend.com/emails";
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${settings.apiKey.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromValue,
        to: [extractEmailAddress(message.to)],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return { ok: false, error: `Resend HTTP ${response.status}: ${detail.slice(0, 300)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Resend request failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * Zero-dependency RFC 5321 SMTP/TLS client supporting implicit TLS (465) and STARTTLS (587).
 */
export async function sendSmtpMessage(
  settings: SmtpSettings,
  message: { to: string; mime: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const host = settings.host.trim();
  const port = settings.port;
  const fromAddress = extractEmailAddress(settings.from);
  const toAddress = extractEmailAddress(message.to);
  const ehloHost = settings.ehloHost || defaultEhloHost();

  return new Promise((resolve) => {
    let settled = false;
    let socket: net.Socket = settings.secure
      ? tls.connect({ host, port, servername: host, timeout: 12_000 })
      : net.connect({ host, port, timeout: 12_000 });

    const finish = (result: { ok: true } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    const attachFatalHandlers = (sock: net.Socket) => {
      sock.setTimeout(12_000, () => finish({ ok: false, error: `SMTP timeout connecting to ${host}:${port}` }));
      sock.on("error", (err) => finish({ ok: false, error: `SMTP socket error: ${err.message}` }));
    };
    attachFatalHandlers(socket);

    const readResponse = () =>
      new Promise<string>((res, rej) => {
        let buf = "";
        const onData = (chunk: Buffer) => {
          buf += chunk.toString("utf8");
          const lines = buf.split("\r\n").filter(Boolean);
          const last = lines.at(-1) ?? "";
          if (/^\d{3} /.test(last)) {
            socket.off("data", onData);
            socket.off("error", onErr);
            socket.off("close", onClose);
            res(buf);
          }
        };
        const onErr = (err: Error) => {
          socket.off("data", onData);
          socket.off("close", onClose);
          rej(err);
        };
        const onClose = () => {
          socket.off("data", onData);
          socket.off("error", onErr);
          rej(new Error("SMTP connection closed unexpectedly"));
        };
        socket.on("data", onData);
        socket.once("error", onErr);
        socket.once("close", onClose);
      });

    const cmd = async (line: string, expectCode: string) => {
      socket.write(`${line}\r\n`);
      const resp = await readResponse();
      const lines = resp.split("\r\n").filter(Boolean);
      const finalLine = lines.at(-1) ?? "";
      if (!finalLine.startsWith(expectCode)) {
        throw new Error(`SMTP rejected command (expected ${expectCode}): ${finalLine}`);
      }
      return resp;
    };

    const upgradeToTls = (rawSocket: net.Socket) =>
      new Promise<tls.TLSSocket>((res, rej) => {
        rawSocket.removeAllListeners("error");
        rawSocket.removeAllListeners("timeout");
        const tlsSocket = tls.connect({ socket: rawSocket, servername: host });
        const onErr = (err: Error) => {
          tlsSocket.off("secureConnect", onSecure);
          rej(err);
        };
        const onSecure = () => {
          tlsSocket.off("error", onErr);
          attachFatalHandlers(tlsSocket);
          res(tlsSocket);
        };
        tlsSocket.once("error", onErr);
        tlsSocket.once("secureConnect", onSecure);
      });

    void (async () => {
      try {
        const greeting = await readResponse();
        if (!greeting.trim().startsWith("220")) {
          throw new Error(`Unexpected SMTP greeting: ${greeting.trim()}`);
        }
        let ehloResp = await cmd(`EHLO ${ehloHost}`, "250");

        if (!settings.secure && port !== 25 && /STARTTLS/i.test(ehloResp)) {
          await cmd("STARTTLS", "220");
          socket = await upgradeToTls(socket);
          ehloResp = await cmd(`EHLO ${ehloHost}`, "250");
        }

        if (settings.user && settings.pass) {
          if (/AUTH\b[^\r\n]*\bPLAIN\b/i.test(ehloResp)) {
            const token = Buffer.from(`\0${settings.user}\0${settings.pass}`).toString("base64");
            await cmd(`AUTH PLAIN ${token}`, "235");
          } else {
            await cmd("AUTH LOGIN", "334");
            await cmd(Buffer.from(settings.user).toString("base64"), "334");
            await cmd(Buffer.from(settings.pass).toString("base64"), "235");
          }
        }

        await cmd(`MAIL FROM:<${fromAddress}>`, "250");
        await cmd(`RCPT TO:<${toAddress}>`, "250");
        await cmd("DATA", "354");
        await cmd(message.mime, "250");
        try {
          socket.write("QUIT\r\n");
        } catch {
          // Ignore write errors after message acceptance.
        }
        finish({ ok: true });
      } catch (err) {
        finish({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
  });
}

export async function sendResetCodeEmail(to: string, code: string, username: string): Promise<boolean> {
  if (isResendConfigured()) {
    const apiKey = config.RESEND_API_KEY!.trim();
    const from = (config.RESEND_FROM?.trim() || config.SMTP_FROM?.trim())!;
    const content = buildResetEmailContent(code, username);
    const result = await sendResendMessage({ apiKey, from }, { to, ...content });
    if (!result.ok) {
      console.error(`[snezhok-mailer] Password reset email failed via Resend: ${result.error}`);
      return false;
    }
    return true;
  }

  if (!config.SMTP_HOST?.trim() || !config.SMTP_FROM?.trim()) return false;
  const host = config.SMTP_HOST.trim();
  const port = config.SMTP_PORT ?? (config.SMTP_SECURE ? 465 : 587);
  const secure = config.SMTP_SECURE ?? port === 465;
  const fromAddress = extractEmailAddress(config.SMTP_FROM);
  const ehloHost = defaultEhloHost();
  const mime = buildResetEmailMime(to, fromAddress, code, username, ehloHost);

  const result = await sendSmtpMessage(
    {
      host,
      port,
      secure,
      user: config.SMTP_USER?.trim() || undefined,
      pass: config.SMTP_PASS || undefined,
      from: fromAddress,
      ehloHost,
    },
    { to, mime },
  );

  if (!result.ok) {
    console.error(`[snezhok-mailer] Password reset email failed via ${host}:${port}: ${result.error}`);
    return false;
  }
  return true;
}
