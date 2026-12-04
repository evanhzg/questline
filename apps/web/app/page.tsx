import { redirect } from "next/navigation";
import { currentAccountId } from "@/lib/session";

export default async function Home() {
  redirect((await currentAccountId()) ? "/todo" : "/login");
}
