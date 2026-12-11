import { NextResponse } from "next/server";
import { withAccount } from "@/lib/api";
import { createDevice } from "@/lib/account";
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * What the agent asks for on its first start: the site's address and a desktop token, in one line to
 * paste (desktop/src/connect.ts reads it). Shown once; the token's hash is all the site keeps.
 */
const connectionCode = (url: string, token: string) =>
  "QL1-" + Buffer.from(JSON.stringify({ u: url, t: token })).toString("base64url");

/**
 * Connect my PC (7.5): a new desktop token, given as a connection code for the Windows agent to paste
 * once. It shows under Devices like any other, with Revoke.
 */
export const POST = (req: Request) =>
  withAccount(async (accountId) => {
    const { token } = await createDevice(
      db(),
      accountId,
      `PC ${randomBytes(2).toString("hex")}`,
      "DESKTOP_AGENT",
    );
    const base = process.env.APP_URL || new URL(req.url).origin;
    return NextResponse.json({ code: connectionCode(base, token) });
  });
