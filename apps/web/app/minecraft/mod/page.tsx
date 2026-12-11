import { McModDownloadPage } from "@/components/McPages";

export const dynamic = "force-dynamic";

export default function MinecraftModPage({
  searchParams,
}: {
  searchParams: Promise<{ pack?: string | string[] }>;
}) {
  return <McModDownloadPage searchParams={searchParams} />;
}
