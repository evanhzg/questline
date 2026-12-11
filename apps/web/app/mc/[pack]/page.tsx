import { notFound } from "next/navigation";
import { isMcPackKey } from "@questline/minecraft";
import { McBookPage } from "@/components/McPages";

export const dynamic = "force-dynamic";

export default async function PackBookPage({
  params,
  searchParams,
}: {
  params: Promise<{ pack: string }>;
  searchParams: Promise<{ chapter?: string }>;
}) {
  const { pack } = await params;
  if (!isMcPackKey(pack)) notFound();
  return <McBookPage packKey={pack} searchParams={searchParams} />;
}
