"use client";

import { useId, useState } from "react";
import { useTween } from "./motion";

/** Testnet-scale amounts per run, in ETH. */
const AMOUNTS = [0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05];
const RUNS_MAX = 200;

const pct = (bps: number) => `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

function eth(v: number): string {
  if (v === 0) return "0";
  if (v >= 1) return v.toLocaleString("en-US", { maximumFractionDigits: 3 });
  // Enough significant digits to tell values apart, never scientific notation.
  return v.toLocaleString("en-US", { maximumSignificantDigits: 3, minimumSignificantDigits: 1 });
}

function Figure({ value, label, strong }: { value: number; label: string; strong?: boolean }) {
  const shown = useTween(value, 500);
  return (
    <div className="calc-fig" data-strong={strong || undefined}>
      <dt className="label">{label}</dt>
      <dd className="num">{eth(shown)} <span className="calc-unit">ETH</span></dd>
    </div>
  );
}

/**
 * What a creator earns: the commission JebiRouter takes out of the ETH a routed step spends (the
 * runner's amount includes it, so it is volume × fee / (1 + fee)),
 * split between the card's creator and JEBI. Terms come from the server (JEBI_FEE_BPS and the
 * router's creatorShareBps), the same values Compose quotes.
 */
export function EarnCalculator({ feeBps, creatorShareBps }: { feeBps: number; creatorShareBps: number }) {
  const [runs, setRuns] = useState(20);
  const [amountIx, setAmountIx] = useState(3);
  const amount = AMOUNTS[amountIx];
  const id = useId();

  const volume = runs * amount;
  const fee = (volume * feeBps) / (10_000 + feeBps);
  const creator = (fee * creatorShareBps) / 10_000;
  const jebi = fee - creator;
  const share = creatorShareBps / 100;

  return (
    <div className="calc panel spot">
      <div className="calc-inputs">
        <div>
          <div className="flex items-baseline justify-between gap-4">
            <label htmlFor={`${id}-runs`} className="field-label mb-0">Runs per day</label>
            <output htmlFor={`${id}-runs`} className="num text-[15px] text-text">{runs}</output>
          </div>
          <input
            id={`${id}-runs`}
            className="range"
            type="range"
            min={1}
            max={RUNS_MAX}
            step={1}
            value={runs}
            onChange={(e) => setRuns(Number(e.target.value))}
            style={{ "--p": `${((runs - 1) / (RUNS_MAX - 1)) * 100}%` } as React.CSSProperties}
          />
        </div>
        <div>
          <div className="flex items-baseline justify-between gap-4">
            <label htmlFor={`${id}-amt`} className="field-label mb-0">Average ETH per run</label>
            <output htmlFor={`${id}-amt`} className="num text-[15px] text-text">{eth(amount)} ETH</output>
          </div>
          <input
            id={`${id}-amt`}
            className="range"
            type="range"
            min={0}
            max={AMOUNTS.length - 1}
            step={1}
            value={amountIx}
            aria-valuetext={`${eth(amount)} ETH`}
            onChange={(e) => setAmountIx(Number(e.target.value))}
            style={{ "--p": `${(amountIx / (AMOUNTS.length - 1)) * 100}%` } as React.CSSProperties}
          />
        </div>
        <p className="text-[13px] leading-5 text-text-subtle">
          {eth(volume)} ETH a day goes through your card. Gas-only steps (a free mint, a stamp) carry no commission.
        </p>
      </div>

      <div className="calc-out">
        <dl className="calc-figs" aria-live="polite">
          <Figure value={fee} label={`Commission, ${pct(feeBps)} included, per day`} />
          <Figure value={creator} label={`You, the creator (${pct(creatorShareBps)})`} strong />
          <Figure value={jebi} label={`JEBI (${pct(10_000 - creatorShareBps)})`} />
        </dl>
        <div className="calc-bar" role="img" aria-label={`${share}% to the creator, ${100 - share}% to JEBI`}>
          <i style={{ flexBasis: `${share}%` }} />
          <i />
        </div>
        <p className="mt-3 flex justify-between text-[12px] text-text-subtle">
          <span>Creator {pct(creatorShareBps)}</span><span>JEBI {pct(10_000 - creatorShareBps)}</span>
        </p>
        <p className="mt-5 text-[14px] leading-6 text-text-muted">
          Over 30 days that is <span className="num text-text">{eth(creator * 30)} ETH</span> for you. Paid on-chain by
          JebiRouter; creators withdraw it themselves.
        </p>
      </div>
    </div>
  );
}
