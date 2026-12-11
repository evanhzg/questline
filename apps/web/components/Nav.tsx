"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  activeSubGroup,
  allPages,
  inGroup,
  isCurrentPage,
  isGroup,
  shownEntries,
  toggleAccordion,
  type NavGroup,
  type NavPage,
  MINECRAFT_HREF,
} from "@/lib/nav";
import { Icon } from "./Icon";

/** A phone's bar holds four pages; the rest open from More. */
const ON_BAR = 4;

type BadgeCount = (p: NavPage) => { n: number; title: string } | null;

function sumBadges(g: NavGroup, badgeOf: BadgeCount): { n: number; title: string } | null {
  let total = 0;
  for (const p of allPages(g)) total += badgeOf(p)?.n ?? 0;
  if (!total) return null;
  return { n: total, title: `${total} builds or 3D models waiting for review` };
}

function CountChip({ badge }: { badge: { n: number; title: string } | null }) {
  if (!badge) return null;
  return (
    <span className="count" title={badge.title}>
      {badge.n}
    </span>
  );
}

function SubGroup({
  g,
  path,
  open,
  onToggle,
  badgeOf,
  mobile = false,
}: {
  g: NavGroup;
  path: string;
  open: boolean;
  onToggle: () => void;
  badgeOf?: BadgeCount;
  mobile?: boolean;
}) {
  const here = inGroup(g, path);
  const id = `nav-${mobile ? "m-" : ""}${g.group}`;
  const closedBadge = !open && badgeOf ? sumBadges(g, badgeOf) : null;
  return (
    <div className="nav-subgroup">
      <button
        type="button"
        className={here ? "nav-subgroup-head current" : "nav-subgroup-head"}
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
      >
        <Icon name={g.icon} />
        <span>{g.label}</span>
        <CountChip badge={closedBadge} />
        <span className="nav-caret" aria-hidden="true" />
      </button>
      {open && (
        <div className="nav-subgroup-pages" id={id}>
          {g.items.map((item) =>
            isGroup(item) ? null : (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isCurrentPage(item, path) ? "page" : undefined}
              >
                <Icon name={item.icon} />
                <span>{item.label}</span>
                {item.preview && <span className={mobile ? "tag" : "soon"}>Preview</span>}
                {badgeOf && <CountChip badge={badgeOf(item)} />}
              </Link>
            ),
          )}
        </div>
      )}
    </div>
  );
}

function RailGroup({
  g,
  path,
  open,
  onToggle,
  badgeOf,
}: {
  g: NavGroup;
  path: string;
  open: boolean;
  onToggle: () => void;
  badgeOf: BadgeCount;
}) {
  const here = inGroup(g, path);
  const activeSub = activeSubGroup(g, path);
  // At most one sub-group is open at a time (5.17).
  const [openSub, setOpenSub] = useState<string | null>(activeSub);
  const [lastSub, setLastSub] = useState<string | null>(activeSub);
  if (activeSub !== lastSub) {
    setLastSub(activeSub);
    if (activeSub) setOpenSub(activeSub);
  }
  const id = `nav-${g.group}`;
  const closedBadge = !open ? sumBadges(g, badgeOf) : null;
  return (
    <div className="nav-group">
      <button
        type="button"
        className={here ? "nav-group-head current" : "nav-group-head"}
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
      >
        <Icon name={g.icon} />
        <span>{g.label}</span>
        <CountChip badge={closedBadge} />
        <span className="nav-caret" aria-hidden="true" />
      </button>
      {open && (
        <div className="nav-group-pages" id={id}>
          {g.items.map((item) =>
            isGroup(item) ? (
              <SubGroup
                key={item.group}
                g={item}
                path={path}
                open={openSub === item.group}
                onToggle={() => setOpenSub((cur) => toggleAccordion(cur, item.group))}
                badgeOf={badgeOf}
              />
            ) : (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isCurrentPage(item, path) ? "page" : undefined}
              >
                <Icon name={item.icon} />
                <span>{item.label}</span>
                {item.preview && <span className="soon">Preview</span>}
                <CountChip badge={badgeOf(item)} />
              </Link>
            ),
          )}
        </div>
      )}
    </div>
  );
}

export function RailNav({
  waiting,
  evolutionWaiting = 0,
  buildsWaitingByHref = {},
  hidden = [],
}: {
  waiting: number;
  /** Evolution signal proposals waiting for review (7.2). */
  evolutionWaiting?: number;
  /** Build drafts (5.8) and AI 3D models (5.12) waiting for review, keyed by pack builds href. */
  buildsWaitingByHref?: Record<string, number>;
  hidden?: string[];
}) {
  const path = usePathname();
  const shown = shownEntries(hidden);
  const activeTop = shown.find((e): e is NavGroup => isGroup(e) && inGroup(e, path))?.group ?? null;
  const [openGroup, setOpenGroup] = useState<string | null>(activeTop);
  const [lastTop, setLastTop] = useState<string | null>(activeTop);
  if (activeTop !== lastTop) {
    setLastTop(activeTop);
    if (activeTop) setOpenGroup(activeTop);
  }

  const badgeOf: BadgeCount = (p) => {
    if (p.href === "/todo" && waiting > 0) {
      return { n: waiting, title: `${waiting} AI proposals waiting` };
    }
    if (p.href === "/planner" && evolutionWaiting > 0) {
      return { n: evolutionWaiting, title: `${evolutionWaiting} evolution signals waiting` };
    }
    // Minecraft is one entry (5.17.1): it carries what every pack's Builds page waits on.
    const n =
      p.href === MINECRAFT_HREF
        ? Object.values(buildsWaitingByHref).reduce((a, b) => a + b, 0)
        : (buildsWaitingByHref[p.href] ?? 0);
    if (n > 0) return { n, title: `${n} builds or 3D models waiting for review` };
    return null;
  };

  return (
    <nav className="rail-nav" aria-label="Pages">
      {shown.map((e) =>
        isGroup(e) ? (
          <RailGroup
            key={e.group}
            g={e}
            path={path}
            open={openGroup === e.group}
            onToggle={() => setOpenGroup((cur) => toggleAccordion(cur, e.group))}
            badgeOf={badgeOf}
          />
        ) : (
          <Link
            key={e.href}
            href={e.href}
            aria-current={isCurrentPage(e, path) ? "page" : undefined}
          >
            <Icon name={e.icon} />
            <span>{e.label}</span>
            {e.preview && <span className="soon">Preview</span>}
            <CountChip badge={badgeOf(e)} />
          </Link>
        ),
      )}
    </nav>
  );
}

function MoreGroup({ g, path }: { g: NavGroup; path: string }) {
  const activeSub = activeSubGroup(g, path);
  const [openSub, setOpenSub] = useState<string | null>(activeSub);
  const [lastSub, setLastSub] = useState<string | null>(activeSub);
  if (activeSub !== lastSub) {
    setLastSub(activeSub);
    if (activeSub) setOpenSub(activeSub);
  }
  return (
    <div className="more-group" role="group" aria-label={g.label}>
      <span className="more-group-head">
        <Icon name={g.icon} />
        <span>{g.label}</span>
      </span>
      <div className="nav-group-pages">
        {g.items.map((item) =>
          isGroup(item) ? (
            <SubGroup
              key={item.group}
              g={item}
              path={path}
              open={openSub === item.group}
              onToggle={() => setOpenSub((cur) => toggleAccordion(cur, item.group))}
              mobile
            />
          ) : (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isCurrentPage(item, path) ? "page" : undefined}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {item.preview && <span className="tag">Preview</span>}
            </Link>
          ),
        )}
      </div>
    </div>
  );
}

export function BottomNav({ hidden = [] }: { hidden?: string[] }) {
  const path = usePathname();
  const shown = shownEntries(hidden);
  // The bar holds single pages only; groups and the rest open from More.
  const bar = shown.filter((e): e is NavPage => !isGroup(e)).slice(0, ON_BAR);
  const rest = shown.filter((e) => isGroup(e) || !bar.includes(e));
  const restHere = rest.some((e) => (isGroup(e) ? inGroup(e, path) : isCurrentPage(e, path)));
  return (
    <nav className="bottom-nav" aria-label="Pages">
      {bar.map((p) => (
        <Link key={p.href} href={p.href} aria-current={isCurrentPage(p, path) ? "page" : undefined}>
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
              <MoreGroup key={e.group} g={e} path={path} />
            ) : (
              <Link
                key={e.href}
                href={e.href}
                aria-current={isCurrentPage(e, path) ? "page" : undefined}
              >
                <Icon name={e.icon} />
                <span>{e.label}</span>
                {e.preview && <span className="tag">Preview</span>}
              </Link>
            ),
          )}
        </div>
      </details>
    </nav>
  );
}
