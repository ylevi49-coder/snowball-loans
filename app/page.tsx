import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { getLoans } from "@/lib/loansRepo";
import { MyWorkspace } from "@/components/MyWorkspace";

export default async function Home() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return <MyWorkspace email={user.email} isAdmin={user.isAdmin} initialLoans={await getLoans(user.id)} />;
}
