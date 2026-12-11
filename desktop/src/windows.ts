// Runs the agent's PowerShell scripts. The agent is meant for Node on Windows; it also runs from WSL,
// where Windows programs are reachable and paths are converted both ways with wslpath.
import { execFile, execFileSync, spawn } from "node:child_process";
import { homedir, release } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const isWsl =
  process.platform === "linux" && (!!process.env.WSL_DISTRO_NAME || /microsoft/i.test(release()));

/** A path as Windows programs see it. */
export const winPath = (p: string) =>
  isWsl ? execFileSync("wslpath", ["-w", p], { encoding: "utf8" }).trim() : p;

/** A Windows path as this process sees it. */
export const localPath = (p: string) =>
  isWsl ? execFileSync("wslpath", ["-u", p], { encoding: "utf8" }).trim() : p;

const script = (name: string) => fileURLToPath(new URL(`../ps/${name}.ps1`, import.meta.url));
const psArgs = (name: string, args: string[]) => [
  "-NoProfile",
  "-NonInteractive",
  "-ExecutionPolicy",
  "Bypass",
  "-File",
  winPath(script(name)),
  ...args,
];

/** Runs one script to its end and returns what it printed. */
export function runScript(name: string, args: string[], timeoutMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      psArgs(name, args),
      { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: timeoutMs, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`${name}.ps1: ${stderr.trim() || err.message}`));
        else resolve(stdout);
      },
    );
  });
}

/** Starts a script that keeps running, and calls back with each line it prints. */
export function startScript(name: string, args: string[], onLine: (line: string) => void) {
  const child = spawn("powershell.exe", psArgs(name, args), {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let at: number;
    while ((at = buffer.indexOf("\n")) >= 0) {
      onLine(buffer.slice(0, at).trim());
      buffer = buffer.slice(at + 1);
    }
  });
  let errors = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => (errors += chunk));
  return { child, errors: () => errors.trim() };
}

/** The Windows user's Downloads folder, where a browser saves FACEIT's demos. */
export function downloadsFolder(): string | undefined {
  if (process.platform === "win32") return join(homedir(), "Downloads");
  if (!isWsl) return undefined;
  try {
    const profile = execFileSync("cmd.exe", ["/c", "echo %USERPROFILE%"], {
      encoding: "utf8",
      windowsHide: true,
      cwd: "/mnt/c",
    }).trim();
    return profile && !profile.includes("%") ? join(localPath(profile), "Downloads") : undefined;
  } catch {
    return undefined;
  }
}

/** Steam's install folder, from the registry. */
export function steamRoot(): string | undefined {
  try {
    const out = execFileSync(
      "reg.exe",
      ["query", "HKCU\\Software\\Valve\\Steam", "/v", "SteamPath"],
      {
        encoding: "utf8",
        windowsHide: true,
      },
    );
    const m = /SteamPath\s+REG_SZ\s+(.+)/.exec(out);
    return m ? localPath(m[1]!.trim()) : undefined;
  } catch {
    return undefined;
  }
}
