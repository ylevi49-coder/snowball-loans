import { auth } from "@/lib/auth";
import { readBytes } from "@/lib/body";

/** Sign-in requests are tiny. Anyone can send them without an account, so a large one is refused before it is read. */
const MAX_BYTES = 16_000;

export const GET = (req: Request) => auth().handler(req);

export async function POST(req: Request): Promise<Response> {
  if (!req.body) return auth().handler(req);
  const body = await readBytes(req, MAX_BYTES, 15_000);
  if (!body) return new Response(null, { status: 413 });
  return auth().handler(new Request(req.url, { method: "POST", headers: req.headers, body: new Uint8Array(body) }));
}
