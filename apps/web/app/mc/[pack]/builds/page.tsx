import { notFound } from "next/navigation";
import { isMcPackKey } from "@questline/minecraft";
import { McBuildsPage } from "@/components/McPages";

export const dynamic = "force-dynamic";

export default async function PackBuildsPage({ params }: { params: Promise<{ pack: string }> }) {
  const { pack } = await params;
  if (!isMcPackKey(pack)) notFound();
  return <McBuildsPage packKey={pack} />;
}
