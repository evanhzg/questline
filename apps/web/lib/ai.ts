import {
  BUILT_JOBS,
  JOB_INFO,
  ROUTES,
  changeAiSettings,
  modelKey,
  readAiSettings,
  readAiStatus,
  runnerQuiet,
  type AiSettings,
  type AiSettingsChange,
  type AiStatus,
  type Effort,
  type ModelKey,
} from "@questline/ai";
import { asAccount, type Db, type Prisma } from "@questline/db";

export interface AiJobView {
  job: string;
  label: string;
  about: string;
  /** Where the job's normal route goes in the plan's table. */
  provider: "claude" | "gemini";
  tableModel: ModelKey | null;
  tableEffort: Effort;
  /** Always waits for the owner's OK. */
  alwaysAsk: boolean;
}

export interface AiView {
  settings: AiSettings;
  status: AiStatus;
  /** The runner has not written its status lately. */
  quiet: boolean;
  jobs: AiJobView[];
}

/** The jobs the settings page shows: those the runner can run, in the table's order. */
export const aiJobs = (): AiJobView[] =>
  Object.values(ROUTES)
    .filter((r) => (BUILT_JOBS as readonly string[]).includes(r.job))
    .flatMap((r) => {
      const n = r.normal;
      if (n.provider !== "claude" && n.provider !== "gemini") return [];
      return [
        {
          job: r.job,
          label: JOB_INFO[r.job]?.label ?? r.job,
          about: JOB_INFO[r.job]?.about ?? "",
          provider: n.provider,
          tableModel: n.provider === "claude" ? modelKey(n.model) : null,
          tableEffort: n.effort,
          alwaysAsk: r.alwaysAsk ?? false,
        },
      ];
    });

export async function loadAi(db: Db, accountId: string, now = new Date()): Promise<AiView> {
  const a = await asAccount(db, accountId, (tx) =>
    tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { ai: true, aiStatus: true },
    }),
  );
  const status = readAiStatus(a.aiStatus);
  return {
    settings: readAiSettings(a.ai),
    status,
    quiet: runnerQuiet(status, now),
    jobs: aiJobs(),
  };
}

/** Applies a change from the page. Throws AiSettingsError with a reason to show. */
export async function saveAi(db: Db, accountId: string, change: AiSettingsChange): Promise<AiView> {
  await asAccount(db, accountId, async (tx) => {
    const a = await tx.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { ai: true },
    });
    const next = changeAiSettings(readAiSettings(a.ai), change);
    await tx.account.update({
      where: { id: accountId },
      data: { ai: next as unknown as Prisma.InputJsonValue },
    });
  });
  return loadAi(db, accountId);
}
