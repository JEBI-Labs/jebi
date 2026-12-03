"use client";

import { shareOnXUrl } from "../_lib/site";
import { useOrigin } from "../_lib/hooks";
import { embedSnippet } from "../_lib/embed-snippet";
import { CopyButton } from "./CopyButton";
import { Icon } from "./ui/Icon";

/**
 * Copy link + Share on X for a card, and Copy embed code when the card can be embedded. The URL is
 * built on the client so it carries this origin.
 */
export function ShareActions({ shortId, title, showUrl = false, embeddable = false }: { shortId: string; title: string; showUrl?: boolean; embeddable?: boolean }) {
  const origin = useOrigin();
  const url = `${origin}/b/${shortId}`;
  const snippet = embeddable && origin ? embedSnippet({ origin, shortId, title }) : null;
  return (
    <div className="flex flex-col gap-3">
      {showUrl && <p className="num break-all rounded-md bg-surface px-3 py-3 text-[13px] text-text-muted">{url}</p>}
      <div className="flex flex-wrap gap-2">
        <CopyButton value={url} />
        <a className="btn btn-quiet btn-sm" href={shareOnXUrl(url, title)} target="_blank" rel="noopener noreferrer">
          Share on X <Icon name="open" size={14} />
        </a>
        {snippet && <CopyButton value={snippet} label="Copy embed code" toastTitle="Embed code copied" />}
      </div>
    </div>
  );
}
