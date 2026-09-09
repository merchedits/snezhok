import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

/** Isolated schema on an explicitly supplied disposable PostgreSQL database. */
export async function withPostgresSchema(work: (client: pg.Client) => Promise<void>) {
  if (!process.env.TEST_POSTGRES_URL) throw new Error("TEST_POSTGRES_URL must point to a disposable PostgreSQL database");
  const client = new pg.Client({ connectionString: process.env.TEST_POSTGRES_URL });
  const schema = `test_${randomUUID().replaceAll("-", "")}`;
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET search_path TO ${schema}, public`);
    await work(client);
  } finally {
    try { await client.query(`DROP SCHEMA ${schema} CASCADE`); }
    finally { await client.end(); }
  }
}

export async function applyPostgresMigrations(client: pg.Client) {
  const directory = new URL("../../migrations/", import.meta.url);
  for (const name of (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort()) {
    await client.query(await readFile(new URL(name, directory), "utf8"));
  }
}
