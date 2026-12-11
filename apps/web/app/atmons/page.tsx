import { McBookPage } from "@/components/McPages";

export const dynamic = "force-dynamic";

export default function Atmons({ searchParams }: { searchParams: Promise<{ chapter?: string }> }) {
  return <McBookPage packKey="atmons" searchParams={searchParams} />;
}
