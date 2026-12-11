import { McWalkthroughPage } from "@/components/McPages";

export const dynamic = "force-dynamic";

export default function WalkthroughPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string | string[]; view?: string | string[] }>;
}) {
  return <McWalkthroughPage packKey="atmons" searchParams={searchParams} />;
}
