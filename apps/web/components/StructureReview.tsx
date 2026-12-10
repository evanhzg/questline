"use client";

// The owner's answer to the AI's 3D model of a build (5.12): accept it, or turn it down with a reason.
import { useRouter } from "next/navigation";
import { useState } from "react";

export function StructureReview({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function answer(action: "accept" | "reject") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/atmons/structures/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          action === "accept" ? { action } : { action, ...(why.trim() ? { reason: why } : {}) },
        ),
      });
      if (!res.ok) setError(`Not saved (${res.status}).`);
      else router.refresh();
    } catch {
      setError("Not saved: the site did not answer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="structure-review">
      <div className="actions">
        <button
          type="button"
          className="btn small"
          disabled={busy}
          onClick={() => answer("accept")}
        >
          Accept this model
        </button>
        <button
          type="button"
          className="btn small ghost"
          disabled={busy}
          onClick={() => answer("reject")}
        >
          Turn it down
        </button>
      </div>
      <label>
        Why, if you turn it down (optional)
        <input type="text" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />
      </label>
      {error && (
        <p className="error" role="status">
          {error}
        </p>
      )}
    </div>
  );
}
