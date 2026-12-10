"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./Icon";

/** `preview`: a screen with example data, ahead of the roadmap phase that builds it. */
const PAGES: { href: string; label: string; icon: IconName; preview?: boolean }[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/todo", label: "Quests", icon: "quests" },
  { href: "/gta6", label: "GTA 6", icon: "gta6" },
  { href: "/camos", label: "Camos", icon: "camos" },
  { href: "/atmons", label: "ATMons", icon: "atmons" },
  { href: "/atmons/walkthrough", label: "Walkthrough", icon: "roadmap" },
  { href: "/atmons/builds", label: "Builds", icon: "builds" },
  { href: "/planner", label: "Planner", icon: "planner" },
  { href: "/coach", label: "Coach", icon: "coach", preview: true },
  { href: "/progress", label: "Roadmap", icon: "roadmap" },
  { href: "/friends", label: "Friends", icon: "friends", preview: true },
  { href: "/settings", label: "Settings", icon: "settings", preview: true },
];
/** A phone's bar holds four pages; the rest open from More. */
const ON_BAR = 4;

export function RailNav({
  waiting,
  buildsWaiting = 0,
  hidden = [],
}: {
  waiting: number;
  /** Build drafts waiting for review on /atmons/builds (5.8). */
  buildsWaiting?: number;
  hidden?: string[];
}) {
  const path = usePathname();
  return (
    <nav className="rail-nav" aria-label="Pages">
      {PAGES.filter((p) => !hidden.includes(p.href)).map((p) => (
        <Link key={p.href} href={p.href} aria-current={path === p.href ? "page" : undefined}>
          <Icon name={p.icon} />
          {p.label}
          {p.preview && <span className="soon">Preview</span>}
          {p.href === "/todo" && waiting > 0 && (
            <span className="count" title={`${waiting} AI proposals waiting`}>
              {waiting}
            </span>
          )}
          {p.href === "/atmons/builds" && buildsWaiting > 0 && (
            <span className="count" title={`${buildsWaiting} build drafts waiting for review`}>
              {buildsWaiting}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

export function BottomNav({ hidden = [] }: { hidden?: string[] }) {
  const path = usePathname();
  const shown = PAGES.filter((p) => !hidden.includes(p.href));
  const rest = shown.slice(ON_BAR);
  return (
    <nav className="bottom-nav" aria-label="Pages">
      {shown.slice(0, ON_BAR).map((p) => (
        <Link key={p.href} href={p.href} aria-current={path === p.href ? "page" : undefined}>
          <Icon name={p.icon} />
          {p.label}
        </Link>
      ))}
      {/* Keyed by path, so the sheet closes once you pick a page. */}
      <details className="more" key={path}>
        <summary className={rest.some((p) => p.href === path) ? "current" : undefined}>
          <Icon name="more" />
          More
        </summary>
        <div className="more-sheet">
          {rest.map((p) => (
            <Link key={p.href} href={p.href} aria-current={path === p.href ? "page" : undefined}>
              <Icon name={p.icon} />
              {p.label}
              {p.preview && <span className="tag">Preview</span>}
            </Link>
          ))}
        </div>
      </details>
    </nav>
  );
}
