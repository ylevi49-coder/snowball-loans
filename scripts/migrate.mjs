// Creates and updates the tables. Runs on every start of the container, before the app.
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const dir = new URL("../db/migrations/", import.meta.url);
const client = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });

async function connect() {
  for (let i = 1; ; i++) {
    try {
      return await client.connect();
    } catch (err) {
      if (i > 1 || !process.env.DATABASE_OWNER_URL) throw err;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

const appPassword = process.env.APP_DB_PASSWORD;
if (!appPassword) throw new Error("APP_DB_PASSWORD is not set");

await connect();
try {
  await client.query("select pg_advisory_lock(727001)");
  await client.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await client.query("select name from schema_migrations")).rows.map((r) => r.name));
  for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    await client.query("begin");
    try {
      await client.query(await readFile(new URL(name, dir), "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [name]);
      await client.query("commit");
    } catch (err) {
      await client.query("rollback");
      throw err;
    }
    console.log(`applied ${name}`);
  }
  // The app signs in as a user that can only read and write rows, never change the database itself.
  const exists = (await client.query("select 1 from pg_roles where rolname = 'snowball_app'")).rowCount > 0;
  await client.query(
    `${exists ? "alter" : "create"} role snowball_app with login nosuperuser nocreatedb nocreaterole password ${client.escapeLiteral(appPassword)}`
  );
  await client.query("grant usage on schema public to snowball_app");
  await client.query("grant select, insert, update, delete on users, sessions, accounts, verifications, rate_limits, loans, ai_calls to snowball_app");
  console.log("database ready");
} finally {
  await client.end();
}
