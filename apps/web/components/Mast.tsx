import type { ReactNode } from "react";
import { MastNav, type MastPage } from "./MastNav";
import { ThemeToggle } from "./ThemeToggle";

/** The header every signed-in page shares. `children` sit before the player's name. */
export function Mast({
  current,
  name,
  children,
}: {
  current: MastPage;
  name: string;
  children?: ReactNode;
}) {
  return (
    <header className="mast">
      <div className="mast-in">
        <span className="seal" role="img" aria-label="Questline" />
        <span className="name">Questline</span>
        <MastNav current={current} />
        {children}
        <span className="who">{name}</span>
        <ThemeToggle />
        <form action="/api/auth/logout" method="post">
          <button className="quiet">Sign out</button>
        </form>
      </div>
    </header>
  );
}
