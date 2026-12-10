// The Questline Link download (5.16.1). The jar is built by the "Mod release" workflow
// (.github/workflows/mod-release.yml) each time the mod's version changes on main, and published as a
// GitHub release of this public repository; the page links to it. Its version comes from the mod's
// gradle.properties at build time (next.config.ts).

export const MOD_REPO = "https://github.com/evanhzg/questline";

export type ModRelease = {
  version: string;
  minecraft: string;
  neoforge: string;
};

export const modRelease = (): ModRelease => ({
  version: process.env.QUESTLINE_MOD_VERSION ?? "",
  minecraft: process.env.QUESTLINE_MOD_MINECRAFT ?? "",
  neoforge: process.env.QUESTLINE_MOD_NEOFORGE ?? "",
});

/** The release's tag, as the workflow names it. */
export const modTag = (version: string) => `mod-v${version}`;
/** The jar's file name, as Gradle builds it. */
export const modJar = (version: string) => `questline_link-${version}.jar`;
/** The jar itself. */
export const modJarUrl = (version: string) =>
  `${MOD_REPO}/releases/download/${modTag(version)}/${modJar(version)}`;
/** The release's page: its notes and every file. */
export const modReleaseUrl = (version: string) => `${MOD_REPO}/releases/tag/${modTag(version)}`;
/** Every version of the mod. */
export const modReleasesUrl = () => `${MOD_REPO}/releases`;

/**
 * Whether the jar is published yet: right after a new version is merged, the workflow takes a few
 * minutes. Asked at most every 10 minutes; unknown (null) when GitHub does not answer.
 */
export async function modJarPublished(version: string): Promise<boolean | null> {
  if (!version) return false;
  try {
    const res = await fetch(modJarUrl(version), {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(3000),
      next: { revalidate: 600 },
    });
    // A published asset answers with a redirect to its file.
    if (res.status === 404) return false;
    return res.status >= 200 && res.status < 400;
  } catch {
    return null;
  }
}
