import Link from "next/link";

const PAGES = [
  { id: "tasks", href: "/todo", label: "Tasks" },
  { id: "camos", href: "/camos", label: "Camos" },
  { id: "progress", href: "/progress", label: "Progress" },
] as const;

export type MastPage = (typeof PAGES)[number]["id"];

/** The pages in the header. The current one is marked for screen readers and styled. */
export function MastNav({ current }: { current: MastPage }) {
  return (
    <nav className="mast-nav" aria-label="Pages">
      {PAGES.map((p) => (
        <Link key={p.id} href={p.href} aria-current={current === p.id ? "page" : undefined}>
          {p.label}
        </Link>
      ))}
    </nav>
  );
}
