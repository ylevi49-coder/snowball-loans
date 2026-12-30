/** Reading what a browser sends, without letting one person fill the server's memory. */

const READ_MS = 3 * 60_000;
/** All large requests together. The server has 512 MB, and a request takes a few times its size while it is read. */
const ROOM = 60_000_000;
const PER_USER = 2;

let taken = 0;
const busy = new Map<string, number>();

/** Keeps room for one request. null when the server, or this person, already has too many open. */
export function takeRoom(userId: string, bytes: number): (() => void) | null {
  const mine = busy.get(userId) ?? 0;
  if (mine >= PER_USER || taken + bytes > ROOM) return null;
  taken += bytes;
  busy.set(userId, mine + 1);
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    taken -= bytes;
    const left = busy.get(userId)! - 1;
    if (left > 0) busy.set(userId, left);
    else busy.delete(userId);
  };
}

/** The size that a request says it has, and the limit when it doesn't say. */
export function sizeOf(req: Request, maxBytes: number): number {
  const said = Number(req.headers.get("content-length") ?? NaN);
  return said >= 0 && said <= maxBytes ? said : maxBytes;
}

/** Reads up to a size limit and a time limit. undefined when it is too big, too slow or empty. */
export async function readBytes(req: Request, maxBytes: number, ms = READ_MS): Promise<Buffer | undefined> {
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) return undefined;
  const reader = req.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  let late = false;
  const timer = setTimeout(() => { late = true; void reader.cancel().catch(() => {}); }, ms);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (late) return undefined;
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } catch {
    return undefined; // the browser went away
  } finally {
    clearTimeout(timer);
  }
  return Buffer.concat(chunks);
}

/** Small text can hold millions of empty objects, which take many times its size. They are counted before it is parsed. */
export function parseJson(bytes: Buffer | undefined, maxObjects: number): unknown {
  if (!bytes) return undefined;
  let objects = 0;
  for (const b of bytes) if ((b === 0x7b || b === 0x5b) && ++objects > maxObjects) return undefined;
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return undefined;
  }
}
