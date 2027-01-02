/** One icon set, one style: 16px grid, 1.5px round strokes, currentColor. */
const PATHS = {
  "arrow-left": "M10 3 5 8l5 5",
  "arrow-right": "m6 3 5 5-5 5",
  "arrow-up": "M8 13V3M4 7l4-4 4 4",
  "arrow-down": "M8 3v10M4 9l4 4 4-4",
  "chevron-down": "m4 6 4 4 4-4",
  open: "M5 11l6-6M6 5h5v5",
  refresh: "M13.2 8.5A5.2 5.2 0 1 1 11.6 4.2M12.5 1.8v2.9H9.6",
  check: "M3.5 8.5l3 3 6-7",
  close: "M4 4l8 8M12 4l-8 8",
  menu: "M2.5 5h11M2.5 11h11",
  search: "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM11 11l3 3",
  plus: "M8 3v10M3 8h10",
  copy: "M6 6V3.5A1.5 1.5 0 0 1 7.5 2h5A1.5 1.5 0 0 1 14 3.5v5A1.5 1.5 0 0 1 12.5 10H10M3.5 6h5A1.5 1.5 0 0 1 10 7.5v5A1.5 1.5 0 0 1 8.5 14h-5A1.5 1.5 0 0 1 2 12.5v-5A1.5 1.5 0 0 1 3.5 6Z",
  trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5",
  warn: "M8 2.5l6 10.5H2L8 2.5ZM8 6.5v3M8 11.4v.1",
  alert: "M8 5v3.5M8 11v.1M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12Z",
  info: "M8 7.5V11M8 5v.1M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12Z",
  filter: "M2.5 4.5h11M4.5 8h7M6.5 11.5h3",
  grid: "M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z",
  cards: "M5.5 3.5h6.5a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1ZM2.5 5.5v6",
  wallet: "M2.5 5.5A1.5 1.5 0 0 1 4 4h8.5v2M2.5 5.5V11A1.5 1.5 0 0 0 4 12.5h9.5V6H4a1.500 1.500 0 0 1-1.500-.500ZM11 9.200v.1",
  download: "M8 2.5v8M4.500 7.500 8 11l3.500-3.500M3 13.500h10",
  // Hand-drawn monochrome glyph for the Chrome browser (outer and inner circle, three spokes); not the Google logo.
  chrome: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM8 10.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM8 5.5h5.45M10.17 9.25l-2.73 4.72M5.83 9.25 3.1 4.53",
  seed: "M8 12.5a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9Z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false" className={className} data-icon={name}>
      <path d={PATHS[name]} pathLength={name === "check" ? 1 : undefined} fill={name === "seed" ? "currentColor" : "none"} stroke={name === "seed" ? "none" : "currentColor"} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export const TAG = "M3.2 0H37.6a1.6 1.6 0 0 1 1.3 2.5L33.6 10l5.3 7.5a1.6 1.6 0 0 1-1.3 2.5H3.2A3.2 3.2 0 0 1 0 16.8V3.2A3.2 3.2 0 0 1 3.2 0Z";

/** The Dojang seal: the only place seal red appears. */
export function Seal({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className} style={{ flex: "none" }}>
      <rect x="1" y="1" width="22" height="22" rx="3.5" fill="var(--jebi-seal)" />
      <rect x="3.6" y="3.6" width="16.8" height="16.8" rx="1.6" fill="none" stroke="var(--jebi-on-seal)" strokeWidth="1.1" />
      <path d="M7.6 9h8.4l-2.2 3 2.2 3H7.6a.8.8 0 0 1-.8-.8V9.8a.8.8 0 0 1 .8-.8Z" fill="var(--jebi-on-seal)" />
    </svg>
  );
}

export const TAG_SVG = (w: number, dot = "#F0AE3C") =>
  `<svg width="${w}" height="${w / 2}" viewBox="0 0 40 20"><path d="${TAG}" fill="#F5F2EA"/><circle cx="7.4" cy="10" r="2.7" fill="${dot}"/></svg>`;
