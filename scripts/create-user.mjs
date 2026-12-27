// Usage inside the app container: node scripts/create-user.mjs someone@example.com [admin]
// Creates the user when missing and prints a one-time link (48 hours) for choosing a password.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";

const email = (process.argv[2] ?? "").trim().toLowerCase();
const makeAdmin = process.argv[3] === "admin";
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error("Usage: node scripts/create-user.mjs someone@example.com [admin]");
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const { rows } = await client.query(
    `insert into users (id, name, email, "emailVerified", role) values ($1, $2, $2, true, $3)
     on conflict (email) do update set role = case when $4 then 'admin' else users.role end
     returning id`,
    [randomUUID(), email, makeAdmin ? "admin" : "user", makeAdmin]
  );
  // An older link that was not used stops working.
  await client.query("delete from verifications where value = $1 and identifier like 'reset-password:%'", [rows[0].id]);
  const token = randomBytes(24).toString("base64url");
  await client.query(
    `insert into verifications (id, identifier, value, "expiresAt") values ($1, $2, $3, now() + interval '48 hours')`,
    [randomUUID(), `reset-password:${token}`, rows[0].id]
  );
  console.log(`${process.env.APP_URL}/set-password#${token}`);
} finally {
  await client.end();
}
