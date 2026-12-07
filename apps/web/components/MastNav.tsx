import Link from "next/link";

/** The two pages in the header. The current one is marked for screen readers and styled. */
export function MastNav({ current }: { current: "tasks" | "progress" }) {
  return (
    <nav className="mast-nav" aria-label="Pages">
      <Link href="/todo" aria-current={current === "tasks" ? "page" : undefined}>
        Tasks
      </Link>
      <Link href="/progress" aria-current={current === "progress" ? "page" : undefined}>
        Progress
      </Link>
    </nav>
  );
}
