"use client";

import { shareOnXUrl } from "../_lib/site";
import { useOrigin } from "../_lib/hooks";
import { CopyButton } from "./CopyButton";
import { Icon } from "./ui/Icon";

/** Copy link + Share on X for a card. The URL is built on the client so it carries this origin. */
export function ShareActions({ shortId, title, showUrl = false }: { shortId: string; title: string; showUrl?: boolean }) {
  const url = `${useOrigin()}/b/${shortId}`;
  return (
    <div className="flex flex-col gap-3">
      {showUrl && <p className="num break-all rounded-md bg-surface px-3 py-3 text-[13px] text-text-muted">{url}</p>}
      <div className="flex flex-wrap gap-2">
        <CopyButton value={url} />
        <a className="btn btn-quiet btn-sm" href={shareOnXUrl(url, title)} target="_blank" rel="noopener noreferrer">
          Share on X <Icon name="open" size={14} />
        </a>
      </div>
    </div>
  );
}
