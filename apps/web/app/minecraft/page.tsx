import { redirect } from "next/navigation";
import { MC_PACKS } from "@questline/minecraft";
import { db } from "@/lib/db";
import { shownPacks } from "@/lib/nav";
import { signedIn } from "@/lib/page";
import { loadPrefs } from "@/lib/prefs";

export const dynamic = "force-dynamic";

/** The menu's Minecraft entry (5.17.1): the walkthrough of the first pack you show. */
export default async function MinecraftPage() {
  const { accountId } = await signedIn();
  const { prefs } = await loadPrefs(db(), accountId);
  const pack = shownPacks(prefs.hiddenGames)[0] ?? MC_PACKS[0]!;
  redirect(`${pack.href}/walkthrough`);
}
