import { McBuildDetailPage } from "@/components/McPages";

export const dynamic = "force-dynamic";

export default async function BuildPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <McBuildDetailPage packKey="atmons" buildKey={key} />;
}
