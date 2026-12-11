import net from "node:net";
import tls from "node:tls";
import { config } from "../../config.js";

export function isEmailDeliveryConfigured(): boolean {
  return Boolean(config.SMTP_HOST && config.SMTP_FROM);
}

/**
 * Minimal zero-dependency SMTP/TLS client for transactional password-reset codes.
 * Silently disabled when SMTP_HOST is not set (private self-hosted deployments).
 */
export async function sendResetCodeEmail(to: string, code: string, username: string): Promise<boolean> {
  if (!config.SMTP_HOST || !config.SMTP_FROM) return false;
  const host = config.SMTP_HOST;
  const port = config.SMTP_PORT ?? 587;
  const from = config.SMTP_FROM;
  const subject = "Снежок — Код сброса пароля / Password reset code";
  const body = [
    `Здравствуйте, ${username}!`,
    "",
    `Ваш код для сброса пароля в Снежке: ${code}`,
    "Код действует 15 минут. Если вы не запрашивали сброс, просто проигнорируйте это письмо.",
    "",
    "---",
    `Hi ${username},`,
    `Your Snezhok password reset code is: ${code}`,
    "This code expires in 15 minutes.",
  ].join("\r\n");

  return new Promise<boolean>((resolve) => {
    const rawSocket: net.Socket = config.SMTP_SECURE
      ? tls.connect({ host, port, servername: host, timeout: 10_000 })
      : net.connect({ host, port, timeout: 10_000 });
    let socket: net.Socket = rawSocket;
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    rawSocket.setTimeout(10_000, () => finish(false));
    rawSocket.on("error", () => finish(false));

    const readLine = () => new Promise<string>((res, rej) => {
      let buf = "";
      const onData = (chunk: Buffer) => {
        buf += chunk.toString("utf8");
        const lines = buf.split("\r\n").filter(Boolean);
        const last = lines.at(-1) ?? "";
        if (/^\d{3} /.test(last)) {
          socket.off("data", onData);
          socket.off("error", onErr);
          res(buf);
        }
      };
      const onErr = (err: Error) => { socket.off("data", onData); rej(err); };
      socket.on("data", onData);
      socket.once("error", onErr);
    });

    const cmd = async (line: string, expectPrefix: string) => {
      socket.write(`${line}\r\n`);
      const resp = await readLine();
      if (!resp.split("\r\n").some((l) => l.startsWith(expectPrefix))) {
        throw new Error(`SMTP error: ${resp.trim()}`);
      }
    };

    void (async () => {
      try {
        await readLine();
        await cmd("EHLO snezhok.local", "250");
        if (!config.SMTP_SECURE && port !== 25) {
          socket.write("STARTTLS\r\n");
          const tlsResp = await readLine();
          if (tlsResp.startsWith("220")) {
            socket = tls.connect({ socket: rawSocket, servername: host });
            socket.on("error", () => finish(false));
            await cmd("EHLO snezhok.local", "250");
          }
        }
        if (config.SMTP_USER && config.SMTP_PASS) {
          await cmd("AUTH LOGIN", "334");
          await cmd(Buffer.from(config.SMTP_USER).toString("base64"), "334");
          await cmd(Buffer.from(config.SMTP_PASS).toString("base64"), "235");
        }
        await cmd(`MAIL FROM:<${from}>`, "250");
        await cmd(`RCPT TO:<${to}>`, "250");
        await cmd("DATA", "354");
        const mime = [
          `From: Snezhok <${from}>`,
          `To: <${to}>`,
          `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`,
          "MIME-Version: 1.0",
          "Content-Type: text/plain; charset=UTF-8",
          "",
          body,
          ".",
        ].join("\r\n");
        await cmd(mime, "250");
        socket.write("QUIT\r\n");
        finish(true);
      } catch {
        finish(false);
      }
    })();
  });
}
