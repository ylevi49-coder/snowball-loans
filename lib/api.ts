import { NextResponse } from "next/server";
import { parseJson, readBytes, sizeOf, takeRoom } from "./body";
import { currentUser, type CurrentUser } from "./session";

export const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Refuses requests that another website makes in the user's browser. */
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  return origin === new URL(process.env.APP_URL ?? "http://invalid").origin;
}

type Handler = (req: Request, user: CurrentUser) => Promise<Response>;

/** Every data route goes through here: signed in, right role, same site. */
export function guarded(handler: Handler, opts: { admin?: boolean } = {}) {
  return async (req: Request): Promise<Response> => {
    try {
      const user = await currentUser();
      if (!user) return fail("צריך להיכנס מחדש", 401);
      if (opts.admin && !user.isAdmin) return fail("אין הרשאות", 403);
      if (req.method !== "GET" && !sameOrigin(req)) return fail("הבקשה נחסמה", 403);
      return await handler(req, user);
    } catch (err) {
      console.error(`${req.method} ${new URL(req.url).pathname} failed:`, err instanceof Error ? err.message : err);
      return fail("שגיאה בשרת, נסה שוב", 500);
    }
  };
}

export const BUSY = "השרת עסוק כרגע. אפשר לנסות שוב בעוד רגע";

/**
 * Reads JSON up to a size limit and gives it to the handler. It is undefined when it is too big or not JSON.
 * The room it takes in memory is kept until the handler is done.
 */
export async function withJson(req: Request, user: CurrentUser, max: { bytes: number; objects: number }, use: (json: unknown) => Promise<Response>): Promise<Response> {
  const release = takeRoom(user.id, sizeOf(req, max.bytes));
  if (!release) return fail(BUSY, 429);
  try {
    return await use(parseJson(await readBytes(req, max.bytes), max.objects));
  } finally {
    release();
  }
}
