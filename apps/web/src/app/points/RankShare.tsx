"use client";

import Image from "next/image";
import { useState } from "react";
import { Dialog } from "../_components/ui/Dialog";
import { Icon } from "../_components/ui/Icon";
import { formatMoiRank, rankPath, RANK_CARD_SIZE, type MoiStanding } from "./rank-card";

export function RankShare({ standing, origin, quiet }: { standing: MoiStanding; origin: string; quiet?: boolean }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const path = rankPath(standing.account);
  const url = new URL(path, origin).href;
  const picture = `${path}/card.png`;
  const rank = formatMoiRank(standing.rank);
  const points = standing.points.toLocaleString("en-US");
  const shareUrl = `https://x.com/intent/post?${new URLSearchParams({
    text: standing.rank === null
      ? `My JEBI MOI card · ${rank} · ${points} MOI`
      : `I'm ${rank} on the JEBI leaderboard with ${points} MOI.`,
    url,
  })}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback("Link copied.");
    } catch {
      setFeedback("Select the share link to copy it.");
    }
  }

  async function copyImage() {
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
        setFeedback("Image copy is unavailable. Download the PNG to attach it.");
        return;
      }
      // Pass a promise so Safari can begin the clipboard write within the button gesture.
      const png = fetch(picture).then((res) => {
        if (!res.ok || !res.headers.get("content-type")?.startsWith("image/png")) {
          throw new Error("Could not load rank card");
        }
        return res.blob();
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      setFeedback("Image copied. Paste it into your post to attach it.");
    } catch {
      setFeedback("Image copy is unavailable. Download the PNG to attach it.");
    }
  }

  return (
    <>
      <button type="button" className={`btn ${quiet ? "btn-quiet" : "btn-light"} btn-sm`} onClick={() => { setFeedback(""); setOpen(true); }}>
        <Icon name="cards" /> Share my rank
      </button>
      {open && (
        <Dialog open={open} onClose={() => setOpen(false)} title="Share your MOI rank" labelledBy="rank-share-title" className="rank-share-dialog">
          <div className="rank-share-layout mt-4">
            <Image src={picture} {...RANK_CARD_SIZE} unoptimized className="rank-card-image rank-share-preview"
              alt={`JEBI leaderboard card: ${rank} with ${points} MOI.`} />
            <div className="rank-share-actions">
              <label htmlFor="rank-share-url" className="meta">Share link</label>
              <div className="rank-share-link">
                <input id="rank-share-url" type="url" value={url} readOnly onFocus={(event) => event.target.select()} />
                <button className="btn btn-quiet btn-sm" type="button" onClick={copyLink}><Icon name="copy" /> Copy</button>
              </div>
              <a className="btn btn-light rank-share-x" href={shareUrl} target="_blank" rel="noopener noreferrer">
                <span aria-hidden="true">𝕏</span> Share on X
              </a>
              <div className="rank-share-secondary">
                <a className="btn btn-quiet btn-sm" href={picture} download="jebi-moi-rank.png"><Icon name="download" /> Download PNG</a>
                <button className="btn btn-quiet btn-sm" type="button" onClick={copyImage}><Icon name="copy" /> Copy image</button>
              </div>
              <p className="meta rank-share-feedback" role="status">{feedback || "The public link shows your current rank."}</p>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
