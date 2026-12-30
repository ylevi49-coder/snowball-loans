import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { getLoans } from "@/lib/loansRepo";
import { MyWorkspace } from "@/components/MyWorkspace";

export default async function Home() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const { loans, version } = await getLoans(user.id);
  return <MyWorkspace userId={user.id} email={user.email} isAdmin={user.isAdmin} initialLoans={loans} version={version} />;
}
