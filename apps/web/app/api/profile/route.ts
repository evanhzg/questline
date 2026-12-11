import { NextResponse } from "next/server";
import { z } from "zod";
import { asAccount } from "@questline/db";
import { parseBody, withAccount } from "@/lib/api";
import { db } from "@/lib/db";
import { loadMyProfile, NAME_MAX, ProfileError, rename } from "@/lib/profile";

export const dynamic = "force-dynamic";

const input = z
  .object({
    displayName: z.string().max(NAME_MAX * 2),
    useSteamName: z.literal(true),
    handle: z.string().max(40),
    /** Your Activision ID, for COD (Name#1234567). Empty clears it. */
    activisionName: z.string().max(40),
  })
  .partial()
  .strict();

export const GET = () =>
  withAccount(async (accountId) => NextResponse.json(await loadMyProfile(db(), accountId)));

/** Your display name, handle and linked Activision ID (7.8). */
export const PUT = (req: Request) =>
  withAccount(async (accountId) => {
    const body = await parseBody(req, input);
    if ("error" in body) return body.error;
    const { activisionName, ...names } = body.data;
    try {
      await rename(db(), accountId, names);
    } catch (e) {
      if (e instanceof ProfileError)
        return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
    if (activisionName !== undefined) {
      const v = activisionName.trim();
      if (v && !/^[^\s#]{2,32}#\d{3,10}$/.test(v))
        return NextResponse.json(
          { error: "An Activision ID looks like Name#1234567." },
          { status: 400 },
        );
      await asAccount(db(), accountId, (tx) =>
        tx.account.update({ where: { id: accountId }, data: { activisionName: v || null } }),
      );
    }
    return NextResponse.json(await loadMyProfile(db(), accountId));
  });
