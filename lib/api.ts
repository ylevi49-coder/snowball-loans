import { NextResponse } from "next/server";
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

/** Reads JSON up to a size limit. Returns undefined when it is too big or not JSON. */
export async function readJson(req: Request, maxBytes: number): Promise<unknown> {
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) return undefined;
  const reader = req.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}
