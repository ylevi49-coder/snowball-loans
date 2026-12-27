import { headers } from "next/headers";
import { auth } from "./auth";
import { db } from "./db";

export interface CurrentUser {
  id: string;
  email: string;
  isAdmin: boolean;
}

/** The signed-in user, or null. The browser renews the sign-in itself (KeepSignedIn), because a page can't send a cookie. Role and block state are read fresh from the database. */
export async function currentUser(): Promise<CurrentUser | null> {
  const session = await auth().api.getSession({ headers: await headers(), query: { disableRefresh: true } });
  if (!session) return null;
  const { rows } = await db().query("select id, email, role, banned from users where id = $1", [session.user.id]);
  const u = rows[0];
  if (!u || u.banned) return null;
  return { id: u.id, email: u.email, isAdmin: u.role === "admin" };
}
