import { PRESETS, type Preset } from "@jebi/ui/src/picture";

/**
 * What a compose link may prefill besides `blocks=` (the landing composer, the featured-card
 * checklist): `title`, `description`, `picture` (a preset name) and stage creator values as
 * `s<N>.<param>` (N from 1, in `blocks` order). Everything is still shown, editable and validated
 * before signing; anything malformed is dropped silently and the field starts empty.
 */
export interface ComposePrefill {
  title: string;
  description: string;
  picture: Preset | null;
  /** Per stage index (0-based): param name → value. */
  stageParams: Record<number, Record<string, string>>;
}

const LIMITS = { title: 80, description: 280, param: 256 } as const;
// Control characters other than tab/newline, as the API refuses them (lib/cards.ts).
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const STAGE_KEY_RE = /^s([1-9]\d?)\.([A-Za-z_][A-Za-z0-9_]{0,40})$/;

const clean = (v: string | null, max: number): string => {
  const t = (v ?? "").trim();
  return !t || t.length > max || CONTROL_RE.test(t) ? "" : t;
};

/**
 * `stageCreatorParams[i]` lists the creator param names of the i-th preselected block; values for
 * other names or stages are ignored.
 */
export function readComposePrefill(sp: { get(k: string): string | null; forEach(cb: (value: string, key: string) => void): void }, stageCreatorParams: string[][]): ComposePrefill {
  const picture = sp.get("picture");
  const stageParams: Record<number, Record<string, string>> = {};
  sp.forEach((value, key) => {
    const m = STAGE_KEY_RE.exec(key);
    if (!m) return;
    const i = Number(m[1]) - 1;
    if (!stageCreatorParams[i]?.includes(m[2])) return;
    const v = clean(value, LIMITS.param);
    if (v) (stageParams[i] ??= {})[m[2]] = v;
  });
  return {
    title: clean(sp.get("title"), LIMITS.title),
    description: clean(sp.get("description"), LIMITS.description),
    picture: picture && (PRESETS as readonly string[]).includes(picture) ? (picture as Preset) : null,
    stageParams,
  };
}
