import { EmbedUnavailableHere } from "./EmbedClient";

/**
 * A missing or non-embeddable card (HTTP 404): one quiet surface that hands over to jebi.app.
 * Next fills a segment's not-found UI in on the client after the 404 shell.
 */
export default function EmbedNotFound() {
  return <EmbedUnavailableHere title="This card can't be embedded." />;
}
