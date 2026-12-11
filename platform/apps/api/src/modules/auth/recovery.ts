import { randomInt } from "node:crypto";
import argon2 from "argon2";
import bcrypt from "bcryptjs";
import { pool, transaction } from "../../db/pool.js";
import { AppError, badRequest, notFound } from "../../lib/errors.js";
import { newId } from "../../lib/ids.js";
import { hashOpaqueToken, invalidateAuthSessionCache } from "./service.js";
import { isEmailDeliveryConfigured, sendResetCodeEmail } from "./mailer.js";

const RECOVERY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const RESET_TTL_MINUTES = 15;
const MAX_RESET_ATTEMPTS = 5;

function normalizeCode(raw: string): string {
  return raw.replace(/[\s-]+/g, "").trim().toUpperCase();
}

function generateRecoveryCode(): string {
  let raw = "";
  for (let i = 0; i < 12; i += 1) {
    raw += RECOVERY_ALPHABET[randomInt(0, RECOVERY_ALPHABET.length)]!;
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  const prefix = local.length <= 2 ? local[0] ?? "*" : `${local.slice(0, 2)}***`;
  return `${prefix}@${domain}`;
}

async function findActiveUserByIdentifier(identifier: string) {
  const cleaned = identifier.trim().toLowerCase();
  if (!cleaned) return null;
  const result = await pool.query<{ id: string; username: string; email: string | null }>(
    `SELECT id, username, email FROM users
      WHERE (lower(username) = $1 OR lower(email) = $1)
        AND deleted_at IS NULL AND suspended_at IS NULL
      LIMIT 1`,
    [cleaned],
  );
  return result.rows[0] ?? null;
}

export async function requestPasswordReset(identifier: string) {
  const emailConfigured = isEmailDeliveryConfigured();
  const user = await findActiveUserByIdentifier(identifier);

  if (emailConfigured && user?.email) {
    const code = String(randomInt(100_000, 1_000_000));
    const hash = hashOpaqueToken(`reset:${user.id}:${normalizeCode(code)}`);
    await transaction(async (client) => {
      await client.query(
        "UPDATE password_reset_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
        [user.id],
      );
      await client.query(
        `INSERT INTO password_reset_codes(id, user_id, code_hash, channel, expires_at)
         VALUES ($1, $2, $3, 'email', now() + interval '15 minutes')`,
        [newId(), user.id, hash],
      );
    });
    const delivered = await sendResetCodeEmail(user.email, code, user.username);
    if (delivered) {
      return { delivery: "email" as const, expiresInMinutes: RESET_TTL_MINUTES, hint: maskEmail(user.email) };
    }
  }

  return {
    delivery: emailConfigured ? ("email" as const) : ("recovery" as const),
    expiresInMinutes: RESET_TTL_MINUTES,
    hint: null as string | null,
  };
}

export async function issueAdminResetCode(targetUserId: string) {
  const exists = await pool.query<{ id: string; username: string }>(
    "SELECT id, username FROM users WHERE id = $1 AND deleted_at IS NULL AND suspended_at IS NULL",
    [targetUserId],
  );
  const user = exists.rows[0];
  if (!user) throw notFound("User not found");
  const code = String(randomInt(100_000, 1_000_000));
  const hash = hashOpaqueToken(`reset:${user.id}:${normalizeCode(code)}`);
  await transaction(async (client) => {
    await client.query(
      "UPDATE password_reset_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
      [user.id],
    );
    await client.query(
      `INSERT INTO password_reset_codes(id, user_id, code_hash, channel, expires_at)
       VALUES ($1, $2, $3, 'admin', now() + interval '15 minutes')`,
      [newId(), user.id, hash],
    );
  });
  return { code, username: user.username, expiresInMinutes: RESET_TTL_MINUTES };
}

export async function confirmPasswordReset(input: { identifier: string; code: string; newPassword: string }) {
  const user = await findActiveUserByIdentifier(input.identifier);
  const normalized = normalizeCode(input.code);
  if (!user || normalized.length < 6) {
    throw badRequest("Invalid or expired reset code.");
  }

  // Compute Argon2id hash outside the DB transaction so pool slots are never pinned.
  const nextHash = await argon2.hash(input.newPassword, { type: argon2.argon2id });

  await transaction(async (client) => {
    const resetHash = hashOpaqueToken(`reset:${user.id}:${normalized}`);
    const recoveryHash = hashOpaqueToken(`recovery:${user.id}:${normalized}`);

    const activeReset = await client.query<{ id: string; code_hash: string; attempts: number }>(
      `SELECT id, code_hash, attempts FROM password_reset_codes
        WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [user.id],
    );

    let consumed = false;
    const resetRow = activeReset.rows[0];
    if (resetRow && resetRow.code_hash === resetHash && resetRow.attempts < MAX_RESET_ATTEMPTS) {
      await client.query("UPDATE password_reset_codes SET used_at = now() WHERE id = $1", [resetRow.id]);
      consumed = true;
    }

    if (!consumed) {
      const recoveryRow = await client.query<{ id: string }>(
        `SELECT id FROM account_recovery_codes
          WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
          LIMIT 1 FOR UPDATE`,
        [user.id, recoveryHash],
      );
      if (recoveryRow.rows[0]) {
        await client.query("UPDATE account_recovery_codes SET used_at = now() WHERE id = $1", [recoveryRow.rows[0].id]);
        consumed = true;
      }
    }

    if (!consumed) {
      if (resetRow) {
        const nextAttempts = resetRow.attempts + 1;
        await client.query(
          "UPDATE password_reset_codes SET attempts = $2, used_at = CASE WHEN $2 >= $3 THEN now() ELSE used_at END WHERE id = $1",
          [resetRow.id, nextAttempts, MAX_RESET_ATTEMPTS],
        );
      }
      throw badRequest("Invalid or expired reset code.");
    }

    await client.query(
      "UPDATE credentials SET password_hash = $2, algorithm = 'argon2id', password_changed_at = now() WHERE user_id = $1",
      [user.id, nextHash],
    );
    await client.query(
      "UPDATE device_sessions SET revoked_at = now(), revoked_reason = 'password_reset' WHERE user_id = $1 AND revoked_at IS NULL",
      [user.id],
    );
  });

  invalidateAuthSessionCache(undefined, user.id);
  return { success: true };
}

async function verifyUserPassword(userId: string, password: string): Promise<boolean> {
  const row = (await pool.query<{ password_hash: string; algorithm: "argon2id" | "bcrypt" }>(
    "SELECT password_hash, algorithm FROM credentials WHERE user_id = $1",
    [userId],
  )).rows[0];
  if (!row) return false;
  return row.algorithm === "bcrypt" ? bcrypt.compare(password, row.password_hash) : argon2.verify(row.password_hash, password);
}

export async function changePassword(userId: string, currentSessionId: string, input: { currentPassword: string; newPassword: string }) {
  if (!(await verifyUserPassword(userId, input.currentPassword))) {
    throw new AppError(403, "INVALID_PASSWORD", "Current password is incorrect.");
  }
  const nextHash = await argon2.hash(input.newPassword, { type: argon2.argon2id });
  await transaction(async (client) => {
    await client.query(
      "UPDATE credentials SET password_hash = $2, algorithm = 'argon2id', password_changed_at = now() WHERE user_id = $1",
      [userId, nextHash],
    );
    await client.query(
      "UPDATE device_sessions SET revoked_at = now(), revoked_reason = 'password_changed' WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL",
      [userId, currentSessionId],
    );
  });
  invalidateAuthSessionCache(undefined, userId);
  return { success: true };
}

export async function regenerateRecoveryCodes(userId: string, password: string) {
  if (!(await verifyUserPassword(userId, password))) {
    throw new AppError(403, "INVALID_PASSWORD", "Password is incorrect.");
  }
  const codes = Array.from({ length: 8 }, () => generateRecoveryCode());
  await transaction(async (client) => {
    await client.query("DELETE FROM account_recovery_codes WHERE user_id = $1", [userId]);
    for (const code of codes) {
      await client.query(
        "INSERT INTO account_recovery_codes(id, user_id, code_hash) VALUES ($1, $2, $3)",
        [newId(), userId, hashOpaqueToken(`recovery:${userId}:${normalizeCode(code)}`)],
      );
    }
  });
  return { codes };
}
