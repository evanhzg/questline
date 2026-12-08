import type { ReactNode } from "react";

/** The head of a page: a mono kicker, a serif title with its last word in italic, and one action. */
export function PageHead({
  kicker,
  title,
  accent,
  children,
}: {
  kicker: ReactNode;
  title: string;
  accent: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <p className="kicker">{kicker}</p>
        <h1>
          {title} <em>{accent}</em>
        </h1>
      </div>
      {children}
    </div>
  );
}
