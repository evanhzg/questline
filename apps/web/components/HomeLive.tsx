"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { openSocket } from "@/lib/socket";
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
  useEffect(() => {
    setText(
      new Date().toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" }),
    );
  }, []);
  return <>{text}</>;
}
