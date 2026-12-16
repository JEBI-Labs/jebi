import { canonicalJson } from '@jebi/core';

/**
 * What a card does, without how it is presented: the template plus each stage's block and creator
 * params. Titles, descriptions, pictures and button labels are left out, so two cards that run the
 * same calls with different wording share a signature. String values are lowercased (an address
 * spelled in another case is the same address). Used to pay the creation bonus once per distinct
 * card per creator (lib/points-ledger.ts).
 */
export function cardSignature(template: string, paramsJson: string): string {
  let params: unknown;
  try { params = JSON.parse(paramsJson); } catch { params = paramsJson; }
  const strip = (v: unknown): unknown => {
    if (typeof v === 'string') return v.trim().toLowerCase();
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (k !== 'label') out[k] = strip(x);
      return out;
    }
    return v;
  };
  return canonicalJson({ template, params: strip(params) });
}
