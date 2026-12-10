"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Icon, type IconName } from "./Icon";

/** `preview`: a screen with example data, ahead of the roadmap phase that builds it. */
type Page = { href: string; label: string; icon: IconName; preview?: boolean };
/** A dropdown of pages under one heading, its pages set in on a line. */
type Group = { group: string; label: string; icon: IconName; pages: Page[] };
type Entry = Page | Group;

const ENTRIES: Entry[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/todo", label: "Quests", icon: "quests" },
  { href: "/gta6", label: "GTA 6", icon: "gta6" },
  { href: "/camos", label: "Camos", icon: "camos" },
  {
    group: "minecraft",
    label: "Minecraft",
    icon: "atmons",
    pages: [
      { href: "/atmons", label: "ATMons", icon: "atmons" },
      { href: "/atmons/walkthrough", label: "Walkthrough", icon: "roadmap" },
      { href: "/atmons/builds", label: "Builds", icon: "builds" },
      { href: "/atmons/download", label: "Mod", icon: "download" },
    ],
  },
  { href: "/planner", label: "Planner", icon: "planner" },
  { href: "/coach", label: "Coach", icon: "coach", preview: true },
  { href: "/progress", label: "Roadmap", icon: "roadmap" },
  { href: "/friends", label: "Friends", icon: "friends", preview: true },
  { href: "/settings", label: "Settings", icon: "settings", preview: true },
];
/** A phone's bar holds four pages; the rest open from More. */
const ON_BAR = 4;

const isGroup = (e: Entry): e is Group => "group" in e;

/** The entries left once hidden pages are taken out; a group with no page left goes too. */
function shownEntries(hidden: string[]): Entry[] {
  return ENTRIES.flatMap((e): Entry[] => {
    if (!isGroup(e)) return hidden.includes(e.href) ? [] : [e];
    const pages = e.pages.filter((p) => !hidden.includes(p.href));
    return pages.length ? [{ ...e, pages }] : [];
  });
}

/** A group's own pages, and the pages under them (a build's page is under Builds). */
const inGroup = (g: Group, path: string) =>
  g.pages.some((p) => path === p.href || path.startsWith(`${p.href}/`));

function RailGroup({
  g,
  path,
  badge,
}: {
  g: Group;
  path: string;
  badge: (p: Page) => React.ReactNode;
}) {
  const here = inGroup(g, path);
  // Open on its own pages; the heading opens and closes it anywhere.
  const [open, setOpen] = useState(here);
  // Coming to one of its pages from elsewhere opens it again.
  const [wasHere, setWasHere] = useState(here);
  if (here !== wasHere) {
    setWasHere(here);
    if (here) setOpen(true);
  }
  const id = `nav-${g.group}`;
  return (
    <div className="nav-group">
      <button
        type="button"
        className={here ? "nav-group-head current" : "nav-group-head"}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={g.icon} />
        {g.label}
        {!open && g.pages.map((p) => badge(p))}
        <span className="nav-caret" aria-hidden="true" />
      </button>
      {open && (
        <div className="nav-group-pages" id={id}>
          {g.pages.map((p) => (
            <Link key={p.href} href={p.href} aria-current={path === p.href ? "page" : undefined}>
              {p.label}
              {p.preview && <span className="soon">Preview</span>}
              {badge(p)}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function RailNav({
  waiting,
  buildsWaiting = 0,
  hidden = [],
}: {
  waiting: number;
  /** Build drafts (5.8) and AI 3D models (5.12) waiting for review on /atmons/builds. */
  buildsWaiting?: number;
  hidden?: string[];
}) {
  const path = usePathname();
  const badge = (p: Page) =>
    p.href === "/todo" && waiting > 0 ? (
      <span key={p.href} className="count" title={`${waiting} AI proposals waiting`}>
        {waiting}
      </span>
    ) : p.href === "/atmons/builds" && buildsWaiting > 0 ? (
      <span
        key={p.href}
        className="count"
        title={`${buildsWaiting} builds or 3D models waiting for review`}
      >
        {buildsWaiting}
      </span>
    ) : null;
  return (
    <nav className="rail-nav" aria-label="Pages">
      {shownEntries(hidden).map((e) =>
        isGroup(e) ? (
          <RailGroup key={e.group} g={e} path={path} badge={badge} />
        ) : (
          <Link key={e.href} href={e.href} aria-current={path === e.href ? "page" : undefined}>
            <Icon name={e.icon} />
            {e.label}
            {e.preview && <span className="soon">Preview</span>}
            {badge(e)}
          </Link>
        ),
      )}
    </nav>
  );
}

export function BottomNav({ hidden = [] }: { hidden?: string[] }) {
  const path = usePathname();
  const shown = shownEntries(hidden);
  // The bar holds single pages only; groups and the rest open from More.
  const bar = shown.filter((e): e is Page => !isGroup(e)).slice(0, ON_BAR);
  const rest = shown.filter((e) => isGroup(e) || !bar.includes(e));
  const restHere = rest.some((e) =>
    isGroup(e) ? e.pages.some((p) => p.href === path) : e.href === path,
  );
  const link = (p: Page, icon = true) => (
    <Link key={p.href} href={p.href} aria-current={path === p.href ? "page" : undefined}>
      {icon && <Icon name={p.icon} />}
      {p.label}
      {p.preview && <span className="tag">Preview</span>}
    </Link>
  );
  return (
    <nav className="bottom-nav" aria-label="Pages">
      {bar.map((p) => (
        <Link key={p.href} href={p.href} aria-current={path === p.href ? "page" : undefined}>
          <Icon name={p.icon} />
          {p.label}
        </Link>
      ))}
      {/* Keyed by path, so the sheet closes once you pick a page. */}
      <details className="more" key={path}>
        <summary className={restHere ? "current" : undefined}>
          <Icon name="more" />
          More
        </summary>
        <div className="more-sheet">
          {rest.map((e) =>
            isGroup(e) ? (
              <div key={e.group} className="more-group" role="group" aria-label={e.label}>
                <span className="more-group-head">
                  <Icon name={e.icon} />
                  {e.label}
                </span>
                <div className="nav-group-pages">{e.pages.map((p) => link(p, false))}</div>
              </div>
            ) : (
              link(e)
            ),
          )}
        </div>
      </details>
    </nav>
  );
}
