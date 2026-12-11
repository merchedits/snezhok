import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

import { hashOpaqueToken } from "./service.js";

test("password reset and recovery code migration enforces single-use and expiry invariants", async () => {
  const db = new PGlite();
  try {
    const migrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../migrations");
    for (const filename of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
      await db.exec(await readFile(path.join(migrations, filename), "utf8"));
    }

    const userId = "10000000-0000-4000-8000-000000000099";
    await db.query(
      "INSERT INTO users(id, email, username, display_name) VALUES ($1, 'reset@example.com', 'resetuser', 'Reset User')",
      [userId],
    );

    const codeHash = hashOpaqueToken(`reset:${userId}:123456`);
    await db.query(
      `INSERT INTO password_reset_codes(id, user_id, code_hash, channel, expires_at)
       VALUES ('20000000-0000-4000-8000-000000000001', $1, $2, 'admin', now() + interval '15 minutes')`,
      [userId, codeHash],
    );

    const active = await db.query<{ code_hash: string; attempts: number }>(
      "SELECT code_hash, attempts FROM password_reset_codes WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()",
      [userId],
    );
    assert.equal(active.rows.length, 1);
    assert.equal(active.rows[0]?.code_hash, codeHash);
    assert.equal(active.rows[0]?.attempts, 0);

    const recoveryHash = hashOpaqueToken(`recovery:${userId}:ABCD2345EFGH`);
    await db.query(
      "INSERT INTO account_recovery_codes(id, user_id, code_hash) VALUES ('30000000-0000-4000-8000-000000000001', $1, $2)",
      [userId, recoveryHash],
    );

    const foundRecovery = await db.query<{ id: string }>(
      "SELECT id FROM account_recovery_codes WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL",
      [userId, recoveryHash],
    );
    assert.equal(foundRecovery.rows.length, 1);

    await db.query("UPDATE account_recovery_codes SET used_at = now() WHERE id = $1", [foundRecovery.rows[0]!.id]);
    const reused = await db.query<{ id: string }>(
      "SELECT id FROM account_recovery_codes WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL",
      [userId, recoveryHash],
    );
    assert.equal(reused.rows.length, 0, "consumed recovery codes must never match again");

    await assert.rejects(
      db.query(
        `INSERT INTO password_reset_codes(id, user_id, code_hash, channel, expires_at)
         VALUES ('20000000-0000-4000-8000-000000000002', $1, 'bad', 'sms', now() + interval '15 minutes')`,
        [userId],
      ),
      /check constraint/i,
    );
  } finally {
    await db.close();
  }
});
