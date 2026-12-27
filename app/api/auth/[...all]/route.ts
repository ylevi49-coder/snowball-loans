import { auth } from "@/lib/auth";

const handler = (req: Request) => auth().handler(req);
export { handler as GET, handler as POST };
