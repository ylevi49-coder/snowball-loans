import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { AdminPanel } from "@/components/AdminPanel";

export default async function AdminPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!user.isAdmin) redirect("/");
  return <AdminPanel myId={user.id} />;
}
