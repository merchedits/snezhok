import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";
import { extractEmailAddress, sendSmtpMessage } from "./mailer.js";

test("extractEmailAddress unwraps display-name formatted addresses cleanly", () => {
  assert.equal(extractEmailAddress("Snezhok <noreply@merchedits.xyz>"), "noreply@merchedits.xyz");
  assert.equal(extractEmailAddress("  noreply@merchedits.xyz "), "noreply@merchedits.xyz");
});

test("sendSmtpMessage completes AUTH PLAIN and delivers MIME body over SMTP", async () => {
  const receivedCommands: string[] = [];
  let inData = false;
  let capturedBody = "";

  const server = net.createServer((socket) => {
    socket.write("220 mock.smtp.test ESMTP ready\r\n");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      while (buffer.includes("\r\n")) {
        const idx = buffer.indexOf("\r\n");
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            socket.write("250 2.0.0 OK queued\r\n");
          } else {
            capturedBody += `${line}\r\n`;
          }
          continue;
        }
        receivedCommands.push(line);
        if (line.startsWith("EHLO")) {
          socket.write("250-mock.smtp.test\r\n250 AUTH PLAIN LOGIN\r\n");
        } else if (line.startsWith("AUTH PLAIN ")) {
          const decoded = Buffer.from(line.slice("AUTH PLAIN ".length), "base64").toString("utf8");
          if (decoded === "\0noreply@merchedits.xyz\0app-secret") {
            socket.write("235 2.7.0 Authentication successful\r\n");
          } else {
            socket.write("535 Authentication failed\r\n");
          }
        } else if (line.startsWith("MAIL FROM:") || line.startsWith("RCPT TO:")) {
          socket.write("250 OK\r\n");
        } else if (line === "DATA") {
          inData = true;
          socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (line === "QUIT") {
          socket.write("221 Bye\r\n");
          socket.end();
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  try {
    const res = await sendSmtpMessage(
      {
        host: "127.0.0.1",
        port: address.port,
        secure: false,
        user: "noreply@merchedits.xyz",
        pass: "app-secret",
        from: "Snezhok <noreply@merchedits.xyz>",
        ehloHost: "chat.merchedits.xyz",
      },
      {
        to: "user@merchedits.xyz",
        mime: "Subject: Test\r\n\r\nCode: 123456\r\n.",
      },
    );
    assert.deepEqual(res, { ok: true });
    assert.equal(receivedCommands[0], "EHLO chat.merchedits.xyz");
    assert.ok(receivedCommands.includes("MAIL FROM:<noreply@merchedits.xyz>"));
    assert.ok(receivedCommands.includes("RCPT TO:<user@merchedits.xyz>"));
    assert.ok(capturedBody.includes("Code: 123456"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("sendSmtpMessage reports exact SMTP authentication failures instead of hiding errors", async () => {
  const server = net.createServer((socket) => {
    socket.write("220 mock.smtp.test ESMTP ready\r\n");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      while (buffer.includes("\r\n")) {
        const idx = buffer.indexOf("\r\n");
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (line.startsWith("EHLO")) socket.write("250 AUTH PLAIN\r\n");
        else if (line.startsWith("AUTH PLAIN")) socket.write("535 5.7.8 Invalid credentials\r\n");
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  try {
    const res = await sendSmtpMessage(
      {
        host: "127.0.0.1",
        port: address.port,
        secure: false,
        user: "noreply@merchedits.xyz",
        pass: "wrong",
        from: "noreply@merchedits.xyz",
      },
      { to: "user@merchedits.xyz", mime: "Subject: Test\r\n\r\nhi\r\n." },
    );
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.error, /535 5\.7\.8 Invalid credentials/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
