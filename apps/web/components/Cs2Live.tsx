"use client";

// Refreshes the page when new CS2 matches are read (6.1).
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { openSocket } from "@/lib/socket";

export function Cs2Live({ socketToken }: { socketToken: string }) {
  const router = useRouter();
  useEffect(() => {
    const { socket, release } = openSocket(socketToken);
    const on = () => router.refresh();
    socket.on("cs2.changed", on);
    return () => {
      socket.off("cs2.changed", on);
      release();
    };
  }, [socketToken, router]);
  return null;
}
