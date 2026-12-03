"use client";

import { useEffect } from "react";
import { EmbedUnavailableHere } from "./EmbedClient";

/** The card did not load (database or network trouble): no site links inside the frame. */
export default function EmbedError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.warn("embed failed", error.digest ?? error.message);
  }, [error]);
  return <EmbedUnavailableHere title="This card did not load." />;
}
