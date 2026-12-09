"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { openSocket } from "@/lib/socket";
import { useFormat } from "./Prefs";
import { Proposals, type ProposalView } from "./Proposals";

/** Home is drawn on the server, so a change from any screen asks for it again. */
export function HomeProposals({
  initial,
  socketToken,
}: {
  initial: ProposalView[];
  socketToken: string;
}) {
  const router = useRouter();

  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const refresh = () => router.refresh();
    socket.on("task.changed", refresh);
    socket.on("progress.changed", refresh);
    return () => {
      socket.off("task.changed", refresh);
      socket.off("progress.changed", refresh);
      release();
    };
  }, [socketToken, router]);

  return <Proposals initial={initial} socketToken={socketToken} onAdded={() => router.refresh()} />;
}

/** Today's date as the player's own clock has it, not the server's. */
export function Today() {
  const [text, setText] = useState("Today");
  const { day } = useFormat();
  useEffect(() => {
    const d = new Date();
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    setText(`${d.toLocaleDateString("en-GB", { weekday: "short" })} ${day(iso)}`);
  }, [day]);
  return <>{text}</>;
}
