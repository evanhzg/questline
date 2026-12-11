"use client";

// The owner adds a build in 3D (5.11): a structure block's .nbt file, kept until the runner's next look.
import { useRouter } from "next/navigation";
import { useState } from "react";

export function StructureUpload({
  build,
  replace,
  packKey = "atmons",
}: {
  build: string;
  replace: boolean;
  packKey?: string;
}) {
  const qs = packKey !== "atmons" ? `?pack=${encodeURIComponent(packKey)}` : "";
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setSaid(null);
    const form = new FormData();
    form.set("build", build);
    form.set("file", file);
    try {
      const res = await fetch(`/api/atmons/structures${qs}`, { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        blocks?: number;
        size?: number[];
      };
      if (!res.ok) setSaid({ ok: false, text: body.error ?? `Not sent (${res.status}).` });
      else {
        setSaid({
          ok: true,
          text: `Read ${body.blocks} blocks (${body.size?.join(" × ")}). It shows here after the runner's next look.`,
        });
        router.refresh();
      }
    } catch {
      setSaid({ ok: false, text: "Not sent: the site did not answer." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="structure-upload" onSubmit={send}>
      <label>
        {replace ? "Replace with a structure file" : "Structure file"} (.nbt, up to 1 MB)
        <input
          type="file"
          accept=".nbt"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setSaid(null);
          }}
        />
      </label>
      <button type="submit" className="btn small" disabled={!file || busy}>
        {busy ? "Sending…" : "Send"}
      </button>
      {said && (
        <p className={said.ok ? "hint" : "error"} role="status">
          {said.text}
        </p>
      )}
    </form>
  );
}
