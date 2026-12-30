// Checks a running copy from the outside. Needs one-time links for an admin and a normal user:
//   BASE=http://localhost:3100 ADMIN_LINK=... USER_LINK=... node tests/e2e.mjs
// Use only on a test copy: it creates and deletes users and uses up the sign-in limit.
import assert from "node:assert/strict";

const BASE = process.env.BASE;
const PASSWORD = "test-only-password-123";

function client() {
  const jar = new Map();
  return async (path, { method = "GET", body, origin = BASE } = {}) => {
    const res = await fetch(BASE + path, {
      method,
      redirect: "manual",
      headers: {
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(origin && { origin }),
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(";")[0].split("=");
      jar.set(k, v);
    }
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { /* a page */ }
    return { status: res.status, json, text, headers: res.headers };
  };
}
const step = (name) => console.log("ok:", name);
const token = (link) => link.split("#")[1];
const loan = (id, extra = {}) => ({ id, name: id, originalAmount: 100, currentBalance: 100, annualInterestRate: 5, monthlyPayment: 10, status: "active", priority: 0, startDate: "2026-01-01", ...extra });

const guest = client();
for (const p of ["/", "/admin"]) {
  const r = await guest(p);
  assert.equal(r.status, 307);
  assert.match(r.headers.get("location"), /\/login$/);
}
assert.equal((await guest("/api/loans", { method: "PUT", body: [] })).status, 401);
assert.equal((await guest("/api/admin/users")).status, 401);
assert.equal((await guest("/api/ai-pdf-extract", { method: "POST", body: { data: "dGVzdA==", mediaType: "application/pdf" } })).status, 401);
assert.equal((await guest("/api/ai-mapping", { method: "POST", body: {} })).status, 401);
assert.equal((await guest("/api/debug")).status, 404);
assert.ok((await guest("/login")).headers.get("content-security-policy"));
step("a visitor without a sign-in gets nothing");

const signUp = await guest("/api/auth/sign-up/email", { method: "POST", body: { email: "x@example.com", password: PASSWORD, name: "x" } });
assert.ok(signUp.status >= 400);
step("nobody can register alone");

const big = (path) => guest(path, { method: "POST", body: { email: "x@example.com", password: "x".repeat(20_000) } });
assert.equal((await big("/api/auth/sign-in/email")).status, 413);
assert.match((await guest("/login")).text, /<form[^>]*method="post"/);
step("a visitor can't send a large sign-in request, and the form never puts a password in the address");

const admin = client();
const user = client();
const who = [[admin, process.env.ADMIN_LINK, process.env.ADMIN_EMAIL], [user, process.env.USER_LINK, process.env.USER_EMAIL]];
for (const [c, link, email] of who) {
  assert.ok((await c("/api/auth/reset-password", { method: "POST", body: { newPassword: "short", token: token(link) } })).status >= 400);
  assert.equal((await c("/api/auth/reset-password", { method: "POST", body: { newPassword: PASSWORD, token: token(link) } })).status, 200);
  assert.ok((await c("/api/auth/reset-password", { method: "POST", body: { newPassword: PASSWORD, token: token(link) } })).status >= 400);
  assert.equal((await c("/api/auth/sign-in/email", { method: "POST", body: { email, password: PASSWORD } })).status, 200);
}
step("a link sets the password once, then the sign-in works");

for (let i = 1; i <= 5; i++) assert.equal((await user("/api/loans", { method: "PUT", body: [loan("a"), loan("b", { currentBalance: i })] })).status, 200);
const page = await user("/");
assert.equal(page.status, 200);
assert.match(page.text, /currentBalance\\?":5/);
step("after five saves the newest loans come back, not an example");

assert.equal((await user("/api/loans", { method: "PUT", body: [loan("a", { currentBalance: -1 })] })).status, 400);
assert.equal((await user("/api/loans", { method: "PUT", body: [], origin: "https://evil.example" })).status, 403);
assert.equal((await user("/api/loans", { method: "PUT", body: [], origin: null })).status, 403);
assert.match((await user("/")).text, /currentBalance\\?":5/);
const table = (row) => [loan("a", { useSchedule: true, importedSchedule: [{ payment: 1, ...row }] })];
for (const bad of [table({ date: "9e99-01-01" }), table({ date: "9999-12-01" }), table({ date: "2026-01-01", balance: 1e308 }), [loan("a", { balanceDate: "x" })]])
  assert.equal((await user("/api/loans", { method: "PUT", body: bad })).status, 400);
assert.equal((await user("/api/loans", { method: "PUT", body: { loans: [], version: "", userId: "someone-else" } })).status, 409);
assert.match((await user("/")).text, /currentBalance\\?":5/);
step("bad data and requests from other sites change nothing");

const put = (c, loans, version) => c("/api/loans", { method: "PUT", body: { loans, version } });
const seen = (r) => r.text.match(/version\\?":\\?"(\d+)/)[1];
const v1 = seen(await user("/"));
const first = await put(user, [loan("a", { currentBalance: 6, balanceDate: "2026-12-01", ownBalance: 6 })], v1);
assert.equal(first.status, 200);
assert.equal((await put(user, [loan("b")], v1)).status, 409);
assert.equal((await put(user, [loan("b")], "")).status, 409);
// The answer to the first save got lost and the browser tries again: that is no conflict.
assert.equal((await put(user, [loan("a", { currentBalance: 6, balanceDate: "2026-12-01", ownBalance: 6 })], v1)).json.version, first.json.version);
assert.match((await user("/")).text, /currentBalance\\?":6/);
assert.equal(seen(await user("/")), first.json.version);
assert.equal((await put(user, [loan("a"), loan("b", { currentBalance: 5 })], first.json.version)).status, 200);
const terms = { status: "grace", graceEnd: "2030-01-10", gracePays: "nothing", prepayFee: 60, prepayPercent: 0.1, prepayMinPercent: 10, rateType: "prime" };
const kept = await put(user, [loan("a", terms), loan("b", { currentBalance: 5 })], seen(await user("/")));
assert.equal(kept.status, 200);
for (const [k, v] of Object.entries(terms)) assert.ok((await user("/")).text.replaceAll("\\", "").includes(`"${k}":${JSON.stringify(v)}`), k);
assert.equal((await put(user, [loan("a", { prepayPercent: 101 })], kept.json.version)).status, 400);
step("a second window can't overwrite what was saved after it opened");

assert.equal((await user("/api/admin/users")).status, 403);
assert.equal((await user("/api/admin/action", { method: "POST", body: { action: "create_user", email: "y@example.com" } })).status, 403);
assert.equal((await user("/admin")).status, 307);
await user("/api/auth/update-user", { method: "POST", body: { role: "admin", name: "z" } });
assert.equal((await user("/api/admin/users")).status, 403);
step("a normal user can't reach the admin part or make themselves admin");

const list = (await admin("/api/admin/users")).json.users;
const me = list.find((u) => u.email === process.env.ADMIN_EMAIL);
const them = list.find((u) => u.email === process.env.USER_EMAIL);
assert.equal(them.loanCount, 2);
const act = (body) => admin("/api/admin/action", { method: "POST", body });
assert.match((await admin(`/admin/user/${them.id}`)).text, /currentBalance\\?":5/);
assert.equal((await admin("/admin/user/nobody")).status, 404);
assert.equal((await act({ action: "update_loans", userId: them.id, loans: [loan("c")] })).status, 200);
assert.equal((await act({ action: "delete_user", userId: me.id })).status, 400);
const made = await act({ action: "create_user", email: "New@Example.com" });
assert.match(made.json.link, /\/set-password#.{20,}/);
assert.equal((await act({ action: "create_user", email: "new@example.com" })).status, 409);
const newer = await act({ action: "password_link", userId: (await admin("/api/admin/users")).json.users.find((u) => u.email === "new@example.com").id });
const choose = (link) => guest("/api/auth/reset-password", { method: "POST", body: { newPassword: PASSWORD, token: token(link) } });
assert.ok((await choose(made.json.link)).status >= 400);
assert.equal((await choose(newer.json.link)).status, 200);
const madeId = (await admin("/api/admin/users")).json.users.find((u) => u.email === "new@example.com").id;
assert.equal((await act({ action: "update_email", userId: madeId, email: process.env.USER_EMAIL })).status, 409);
assert.equal((await act({ action: "delete_user", userId: madeId })).status, 200);
step("the admin can see, edit, create and delete users, and only the newest password link works");

assert.equal((await user("/api/ai-pdf-extract", { method: "POST", body: { data: "dGVzdA==", mediaType: "application/pdf" } })).json.error, "NO_API_KEY");
assert.deepEqual((await user("/api/ai-mapping", { method: "POST", body: { headers: ["a"], sampleRows: [["1"]] } })).json.mapping, {});
step("without an AI key the file reading says so and the rest works");

assert.equal((await act({ action: "ban_user", userId: them.id })).status, 200);
assert.equal((await user("/api/loans", { method: "PUT", body: [] })).status, 401);
assert.notEqual((await user("/api/auth/sign-in/email", { method: "POST", body: { email: process.env.USER_EMAIL, password: PASSWORD } })).status, 200);
assert.equal((await act({ action: "unban_user", userId: them.id })).status, 200);
step("a blocked user is out at once and can't sign in");

const thief = client();
let last;
for (let i = 0; i < 6; i++) last = (await thief("/api/auth/sign-in/email", { method: "POST", body: { email: process.env.ADMIN_EMAIL, password: "wrong-password-xx" } })).status;
assert.equal(last, 429);
step("password guessing is stopped");

assert.equal((await admin("/api/auth/sign-out", { method: "POST", body: {} })).status, 200);
assert.equal((await admin("/api/admin/users")).status, 401);
step("sign-out works");
