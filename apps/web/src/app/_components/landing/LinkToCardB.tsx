"use client";

import "./LinkToCardB.css";
import { useEffect, useState } from "react";
import { BakCard, cardKind } from "@jebi/ui";
import { CARD_PICTURES } from "../RunnableCard";
import { Icon } from "../ui/Icon";
import { useInView, useReducedMotion } from "./motion";
import type { LandingBlock } from "./preview";
import { DEMO_POST, useDemoMeta } from "./l2cDemo";

/**
 * Variation B, "Before / after": the same card link in two places, both on screen from the first
 * paint. Anywhere else (a chat) it is an ordinary link preview; on X, with the JEBI extension, it is
 * the card. Nothing has to play to make the point; the only motion is one accent when the section
 * comes into view (a mark runs along the connector and the card's pill is pressed once).
 */
export function LinkToCardB({ blocks, host }: { blocks: LandingBlock[]; host: string }) {
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>({ threshold: 0.5 });
  const meta = useDemoMeta(blocks, 0);
  const link = `${host}/b/…`;
  // The accent plays once: the connector mark, then a single press of the pill.
  const accent = inView && !reduced;
  const [press, setPress] = useState(false);
  useEffect(() => {
    if (!accent) return;
    const on = window.setTimeout(() => setPress(true), 1250);
    const off = window.setTimeout(() => setPress(false), 1550);
    return () => {
      window.clearTimeout(on);
      window.clearTimeout(off);
    };
  }, [accent]);

  return (
    <div ref={ref} className="l2b" data-accent={accent || undefined}>
      <figure className="l2b-side">
        <figcaption className="l2b-label"><span className="step-num">01</span>Anywhere else</figcaption>
        <div className="l2b-chat" role="group" aria-label="The link in a chat">
          <p className="l2b-bubble">{DEMO_POST}</p>
          <div className="l2b-bubble l2b-bubble--link">
            <span className="l2b-url">{link}</span>
            <span className="l2b-unfurl">
              {/* eslint-disable-next-line @next/next/no-img-element -- a small static photograph */}
              <img className="l2b-unfurl-pic" src={`${CARD_PICTURES}/${cardKind(meta).picture}.jpg`} alt="" />
              <span className="l2b-unfurl-text">
                <span className="meta num">{host}</span>
                <span className="l2b-unfurl-title">{meta.title}</span>
                <span className="meta">{meta.description}</span>
              </span>
            </span>
          </div>
        </div>
        <p className="l2b-note">A link preview: a picture, a title, the address. To run it, you leave for another page.</p>
      </figure>

      <div className="l2b-join" aria-hidden="true">
        <span className="l2b-join-line"><i className="l2b-join-mark" /></span>
        <span className="l2b-join-tag">Same link</span>
        <span className="l2b-join-arrow"><Icon name="arrow-right" size={16} /></span>
      </div>

      <figure className="l2b-side">
        <figcaption className="l2b-label"><span className="step-num">02</span>On X, with JEBI</figcaption>
        <article className="l2b-post" aria-label="The link in a post on X">
          <span className="l2b-avatar" aria-hidden="true">Y</span>
          <div className="min-w-0 flex-1">
            <p className="l2b-byline"><span className="text-text">You</span><span>now</span></p>
            <p className="l2b-text">{DEMO_POST} <span className="l2b-url">{link}</span></p>
            <div className="l2b-card" data-press={press || undefined}>
              <BakCard
                meta={meta}
                state={{ phase: "idle" }}
                onExecute={() => {}}
                onRetry={() => {}}
                variant="compact"
                pictureBase={CARD_PICTURES}
                preview
                inert
                lazy
                creatorName="you"
              />
            </div>
          </div>
        </article>
        <p className="l2b-note">The card itself: what the chain call does, its {blocks.length} verified blocks, the pill that runs it, right in the timeline.</p>
      </figure>
    </div>
  );
}
