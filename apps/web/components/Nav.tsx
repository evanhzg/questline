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
  { href: "/planner", label: "Planner", icon: "planner", preview: true },
  { href: "/coach", label: "Coach", icon: "coach", preview: true },
  { href: "/progress", label: "Roadmap", icon: "roadmap" },
  { href: "/friends", label: "Friends", icon: "friends", preview: true },
  { href: "/settings", label: "Settings", icon: "settings", preview: true },
];
/** A phone's bar holds four pages; the rest open from More. */
const ON_BAR = 4;

export function RailNav({ waiting }: { waiting: number }) {
  const path = usePathname();
  return (
    <nav className="rail-nav" aria-label="Pages">
      {PAGES.map((p) => (
        <Link key={p.href} href={p.href} aria-current={path === p.href ? "page" : undefined}>
          <Icon name={p.icon} />
          {p.label}
          {p.preview && <span className="soon">Preview</span>}
          {p.href === "/todo" && waiting > 0 && (
            <span className="count" title={`${waiting} AI proposals waiting`}>
              {waiting}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

export function BottomNav() {
  const path = usePathname();
  const rest = PAGES.slice(ON_BAR);
  return (
    <nav className="bottom-nav" aria-label="Pages">
      {PAGES.slice(0, ON_BAR).map((p) => (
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
