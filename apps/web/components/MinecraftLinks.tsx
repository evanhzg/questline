"use client";

import { useState } from "react";
import type { LinkView } from "@/lib/mclink";
import { t, type SiteLang } from "@/lib/i18n";
import { useFormat } from "./Prefs";

/** Minecraft players linked through Questline Link, and a code to link one, on /settings (5.3). */
export function MinecraftLinks({ initial, lang }: { initial: LinkView[]; lang: SiteLang }) {
  const fmt = useFormat();
  const [links, setLinks] = useState(initial);
  const [fresh, setFresh] = useState<{ code: string; expiresAt: string } | null>(null);
  const [note, setNote] = useState("");

  const call = async (url: string, method: string) => {
    setNote("");
    const res = await fetch(url, { method }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as unknown;
    if (!res?.ok) {
      setNote(t(lang, "mc.error"));
      return null;
    }
    return json;
  };

  const makeCode = async () => {
    const made = (await call("/api/account/minecraft", "POST")) as typeof fresh;
    if (made) setFresh(made);
  };
  const remove = async (l: LinkView) => {
    const next = (await call(
      `/api/account/minecraft/links/${encodeURIComponent(l.id)}`,
      "DELETE",
    )) as LinkView[] | null;
    if (next) setLinks(next);
  };

  return (
    <div lang={lang}>
      <div className="section-head">
        <h2>
          <em>{t(lang, "mc.title")}</em>
        </h2>
      </div>
      <p className="meta">{t(lang, "mc.about")}</p>
      {links.length === 0 && <p className="meta">{t(lang, "mc.none")}</p>}
      {links.map((l) => (
        <div className="setting" key={l.id}>
          <span>
            <b>{l.playerName}</b>
            <small>{t(lang, "mc.linked", { date: fmt.stamp(l.createdAt) })}</small>
          </span>
          <button type="button" className="btn ghost" onClick={() => void remove(l)}>
            {t(lang, "mc.unlink")}
          </button>
        </div>
      ))}
      <div className="setting">
        <span>
          <b>{t(lang, "mc.code.title")}</b>
          <small>{t(lang, "mc.code.help")}</small>
        </span>
        <button type="button" className="btn" onClick={() => void makeCode()}>
          {t(lang, "mc.code.make")}
        </button>
      </div>
      {fresh && (
        <div className="setting" role="status">
          <span>
            <b>{t(lang, "mc.code.fresh")}</b>
            <small>
              {t(lang, "mc.code.type", { time: fmt.stamp(fresh.expiresAt) })}{" "}
              <code>/ql link {fresh.code}</code>
            </small>
          </span>
          <button type="button" className="btn ghost" onClick={() => setFresh(null)}>
            {t(lang, "mc.code.done")}
          </button>
        </div>
      )}
      {note && (
        <p className="meta" role="alert">
          {note}
        </p>
      )}
    </div>
  );
}
