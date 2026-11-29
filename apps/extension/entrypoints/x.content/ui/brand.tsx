/**
 * The JEBI logo, from design/logo (system "Rail"). Logo colours are constants and do not follow
 * the theme; the shapes are copied verbatim (the wordmark ships as outlines, never as text).
 */

/** The swallow-tail tag, 40×20 user units. */
export const TAG_PATH =
  'M3.2 0H37.6a1.6 1.6 0 0 1 1.3 2.5L33.6 10l5.3 7.5a1.6 1.6 0 0 1-1.3 2.5H3.2A3.2 3.2 0 0 1 0 16.8V3.2A3.2 3.2 0 0 1 3.2 0Z';

const WORDMARK_PATH =
  'M97.382 39.455Q98.81 39.455 99.629 38.594Q100.44800000000001 37.733000000000004 100.44800000000001 36.179V17.699H108.092V36.011Q108.092 39.161 106.958 41.618Q105.824 44.075 103.47200000000001 45.482Q101.12 46.889 97.382 46.889Q93.686 46.889 91.292 45.545Q88.898 44.201 87.764 41.786Q86.63 39.371 86.63 36.263000000000005V34.709H94.274V36.263000000000005Q94.274 37.775000000000006 95.114 38.615Q95.95400000000001 39.455 97.382 39.455Z M119.264 35.633V28.367H131.192V35.633ZM119.13799999999999 24.965 122.204 21.605V42.941L118.928 39.035000000000004H133.418V46.301H114.60199999999999V17.699H133.418V24.965Z M139.63400000000001 46.301V17.699H150.47Q154.46 17.699 156.728 18.623Q158.996 19.547 159.92000000000002 21.332Q160.844 23.117 160.844 25.721Q160.844 27.695 160.088 29.186Q159.332 30.677 157.946 31.517Q156.56 32.357 154.67000000000002 32.357V31.643Q157.106 31.643 158.534 32.588Q159.96200000000002 33.533 160.592 35.045Q161.222 36.557 161.222 38.237Q161.222 42.311 158.74400000000003 44.306Q156.26600000000002 46.301 151.268 46.301ZM147.23600000000002 21.227V42.479L144.674 39.035000000000004H151.01600000000002Q152.108 39.035000000000004 152.801 38.57300000000001Q153.494 38.111000000000004 153.494 37.103Q153.494 36.095 152.822 35.632999999999996Q152.15 35.171 151.1 35.171H144.674V28.829H150.554Q151.81400000000002 28.829 152.423 28.367Q153.032 27.905 153.032 26.897000000000002Q153.032 25.889 152.423 25.427Q151.81400000000002 24.965 150.554 24.965H144.8Z M174.83 46.301H167.228V17.699H174.83Z';

export const LOGO = { ink: '#17140F', cream: '#FBF7EE', seed: '#E0A339' } as const;

/** design/logo/jebi-mark.svg as markup (cream tag and seed on the near-black square). */
export const MARK_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="15" fill="${LOGO.ink}"/>` +
  `<g transform="translate(12 22)"><path d="${TAG_PATH}" fill="${LOGO.cream}"/><circle cx="7.4" cy="10" r="2.7" fill="${LOGO.seed}"/></g></svg>`;

/** The app mark (square), e.g. as an icon fallback. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="15" fill={LOGO.ink} />
      <g transform="translate(12 22)">
        <path d={TAG_PATH} fill={LOGO.cream} />
        <circle cx="7.4" cy="10" r="2.7" fill={LOGO.seed} />
      </g>
    </svg>
  );
}

/** The bare cream tag with its seed — the mark on dark, where the square would disappear. */
export function Tag({ width = 28 }: { width?: number }) {
  return (
    <svg width={width} height={width / 2} viewBox="0 0 40 20" aria-hidden="true" focusable="false">
      <path d={TAG_PATH} fill={LOGO.cream} />
      <circle cx="7.4" cy="10" r="2.7" fill={LOGO.seed} />
    </svg>
  );
}

/** design/logo/jebi-lockup-dark.svg: bare tag + wordmark, for dark backgrounds. */
export function LockupDark({ height = 20 }: { height?: number }) {
  return (
    <svg height={height} width={(height * 176.552) / 64} viewBox="0 0 176.552 64" role="img" aria-label="JEBI" focusable="false">
      <g transform="translate(0 15) scale(1.7)">
        <path d={TAG_PATH} fill={LOGO.cream} />
        <circle cx="7.4" cy="10" r="2.7" fill={LOGO.seed} />
      </g>
      <path d={WORDMARK_PATH} fill={LOGO.cream} />
    </svg>
  );
}

/**
 * The tag as one-colour markup for X's action bar (currentColor, so it greys like X's own
 * icons), with the seed cut out of it.
 */
export const TAG_ICON_SVG =
  `<svg viewBox="0 0 40 20" width="22" height="11" aria-hidden="true" focusable="false" style="display:block">` +
  `<path fill="currentColor" fill-rule="evenodd" d="${TAG_PATH}M7.4 7.3a2.7 2.7 0 1 0 0 5.4a2.7 2.7 0 1 0 0-5.4Z"/></svg>`;
