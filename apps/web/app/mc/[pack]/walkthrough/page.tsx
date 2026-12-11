import { notFound } from "next/navigation";
import { isMcPackKey } from "@questline/minecraft";
import { McWalkthroughPage } from "@/components/McPages";

export const dynamic = "force-dynamic";

export default async function PackWalkthroughPage({
  params,
  searchParams,
}: {
  params: Promise<{ pack: string }>;
  searchParams: Promise<{ step?: string | string[]; view?: string | string[] }>;
}) {
  const { pack } = await params;
  if (!isMcPackKey(pack)) notFound();
  return <McWalkthroughPage packKey={pack} searchParams={searchParams} />;
}
