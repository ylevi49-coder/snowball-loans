import { betterAuth } from "better-auth";
import { db } from "./db";

const DAY = 24 * 60 * 60;

function build() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET must be at least 32 characters");
  const baseURL = process.env.APP_URL;
  if (!baseURL) throw new Error("APP_URL is not set");

  return betterAuth({
    appName: "כדור שלג",
    baseURL,
    secret,
    database: db(),
    trustedOrigins: [baseURL],
    telemetry: { enabled: false },
    user: {
      modelName: "users",
      // input: false means a visitor can never set these through the public endpoints.
      additionalFields: {
        role: { type: "string", required: true, defaultValue: "user", input: false },
        banned: { type: "boolean", required: true, defaultValue: false, input: false },
      },
    },
    session: { modelName: "sessions", expiresIn: 7 * DAY, updateAge: DAY },
    account: { modelName: "accounts" },
    verification: { modelName: "verifications" },
    emailAndPassword: {
      enabled: true,
      // No open registration. Accounts come only from the admin screen or scripts/create-user.mjs.
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      // A second link that was made for the same person must not change the password again.
      onPasswordReset: async ({ user }) => {
        await db().query("delete from verifications where value = $1 and identifier like 'reset-password:%'", [user.id]);
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "rate_limits",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 15 * 60, max: 5 },
        "/reset-password": { window: 15 * 60, max: 10 },
      },
    },
    advanced: {
      cookiePrefix: "snowball",
      useSecureCookies: baseURL.startsWith("https://"),
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const { rows } = await db().query("select banned from users where id = $1", [session.userId]);
            if (!rows[0] || rows[0].banned) return false;
          },
        },
      },
    },
  });
}

let instance: ReturnType<typeof build> | null = null;
/** Built on first use, so `next build` needs no secrets. */
export function auth() {
  return (instance ??= build());
}
