import assert from "node:assert/strict";
import test from "node:test";
import { applyPostgresMigrations, withPostgresSchema } from "../test/postgres.js";

test("search migration installs valid trigram indexes on real PostgreSQL", {
  skip: process.env.TEST_POSTGRES_URL ? false : "Set TEST_POSTGRES_URL to a disposable PostgreSQL database; PGlite cannot validate pg_trgm",
}, async () => {
  await withPostgresSchema(async (client) => {
    await applyPostgresMigrations(client);
    const extension = await client.query("SELECT extname FROM pg_extension WHERE extname='pg_trgm'");
    assert.equal(extension.rowCount, 1);
    const result = await client.query<{ name: string; table_name: string; column_name: string; method: string; operator: string; valid: boolean; predicate: string | null }>(
      `SELECT idx.relname name,t.relname table_name,a.attname column_name,am.amname method,
         op.opcname operator,i.indisvalid valid,pg_get_expr(i.indpred,i.indrelid) predicate
       FROM pg_index i JOIN pg_class idx ON idx.oid=i.indexrelid
       JOIN pg_class t ON t.oid=i.indrelid JOIN pg_am am ON am.oid=idx.relam
       JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=i.indkey[0]
       JOIN pg_opclass op ON op.oid=i.indclass[0]
       WHERE t.relnamespace=current_schema()::regnamespace AND idx.relname=ANY($1::text[])`,
      [["messages_text_trgm_idx", "attachments_filename_trgm_idx", "users_username_trgm_idx", "users_display_name_trgm_idx"]],
    );
    assert.equal(result.rows.length, 4);
    const expected = new Map([
      ["messages_text_trgm_idx", ["messages", "text", "(deleted_at IS NULL)"]],
      ["attachments_filename_trgm_idx", ["attachments", "filename", null]],
      ["users_username_trgm_idx", ["users", "username", "(deleted_at IS NULL)"]],
      ["users_display_name_trgm_idx", ["users", "display_name", "(deleted_at IS NULL)"]],
    ]);
    for (const row of result.rows) {
      assert.deepEqual([row.table_name, row.column_name, row.predicate], expected.get(row.name));
      assert.equal(row.method, "gin");
      assert.equal(row.operator, "gin_trgm_ops");
      assert.equal(row.valid, true);
    }
  });
});
