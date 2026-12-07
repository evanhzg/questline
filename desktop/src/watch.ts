// Watches screenshot folders for new images. Polling, not file events: Steam writes over a network-like
// path in WSL, and a folder may only appear after the first F12. A file counts once its size holds.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const IMAGE = /\.(jpe?g|png)$/i;

/** Steam keeps each game's screenshots in userdata/<user>/760/remote/<app id>/screenshots. */
export function steamFolders(root: string, apps: string[] = []): string[] {
  const dirs = (p: string) => {
    try {
      return readdirSync(p, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
    } catch {
      return [];
    }
  };
  const users = join(root, "userdata");
  return dirs(users).flatMap((user) => {
    const remote = join(users, user, "760", "remote");
    return dirs(remote)
      .filter((app) => !apps.length || apps.includes(app))
      .map((app) => join(remote, app, "screenshots"))
      .filter((p) => dirs(join(p, "..")).includes("screenshots"));
  });
}

export class Watcher {
  private known = new Set<string>();
  private sizes = new Map<string, number>();
  private timer?: NodeJS.Timeout;

  constructor(
    private folders: () => string[],
    private onFile: (path: string) => void,
    private intervalMs = 2000,
  ) {}

  /** Files already there when the agent starts are old screenshots: they are not read. */
  start() {
    for (const f of this.folders()) {
      for (const p of this.list(f)) this.known.add(p);
    }
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop() {
    clearInterval(this.timer);
  }

  /** One look at the folders. Public for tests. */
  tick() {
    for (const f of this.folders()) {
      // A folder that appears later (the first F12 in a game) is new: everything in it is read.
      for (const p of this.list(f)) {
        if (this.known.has(p)) continue;
        let size: number;
        try {
          size = statSync(p).size;
        } catch {
          continue;
        }
        if (size > 0 && this.sizes.get(p) === size) {
          this.known.add(p);
          this.sizes.delete(p);
          this.onFile(p);
        } else {
          this.sizes.set(p, size);
        }
      }
    }
  }

  private list(folder: string): string[] {
    try {
      return readdirSync(folder, { withFileTypes: true })
        .filter((d) => d.isFile() && IMAGE.test(d.name))
        .map((d) => join(folder, d.name));
    } catch {
      return [];
    }
  }
}
