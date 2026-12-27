import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { db } from "@/lib/db";
import { getLoans } from "@/lib/loansRepo";
import { AdminUserWorkspace } from "@/components/AdminUserWorkspace";

export default async function AdminUserPage({ params }: { params: Promise<{ userId: string }> }) {
  const me = await currentUser();
  if (!me) redirect("/login");
  if (!me.isAdmin) redirect("/");
  const { userId } = await params;
  const { rows } = await db().query("select id, email from users where id = $1", [userId]);
  if (!rows[0]) notFound();
  const { loans, version } = await getLoans(rows[0].id);
  return <AdminUserWorkspace userId={rows[0].id} email={rows[0].email} initialLoans={loans} version={version} />;
}
