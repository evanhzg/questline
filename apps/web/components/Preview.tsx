import Link from "next/link";
import { roadmap } from "@/lib/roadmap";

/** The banner on a screen that is not built yet: everything below it is made up. */
export function PreviewNote({ phase }: { phase: string }) {
  const name = roadmap.phases.find((p) => p.id === phase)?.name ?? phase.toUpperCase();
  return (
    <p className="preview-note" role="note">
      <span className="tag boxed">Preview</span>
      <span>
        Example data, not yours. Nothing here is saved yet. Built in{" "}
        <Link href={`/progress?phase=${phase}`}>{name}</Link>.
      </span>
    </p>
  );
}
