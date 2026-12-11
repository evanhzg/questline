import { notFound } from "next/navigation";
import { isMcPackKey } from "@questline/minecraft";
import { McBuildDetailPage } from "@/components/McPages";

export const dynamic = "force-dynamic";

export default async function PackBuildDetailPage({
  params,
}: {
  params: Promise<{ pack: string; key: string }>;
}) {
  const { pack, key } = await params;
  if (!isMcPackKey(pack)) notFound();
  return <McBuildDetailPage packKey={pack} buildKey={key} />;
}
