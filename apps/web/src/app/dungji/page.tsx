import { permanentRedirect } from "next/navigation";

/** DUNGJI was the old builder; the composer now lives at /compose. */
export default function DungjiPage() {
  permanentRedirect("/compose");
}
