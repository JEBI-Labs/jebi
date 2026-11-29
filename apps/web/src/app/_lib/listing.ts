/**
 * Self-registration ("List your contract"): builds a block definition from a contract function a
 * contract owner picked, and the values `JebiRegistry.propose` needs. Pure, client-safe, tested.
 */
import { parseAbi, type AbiFunction, type AbiParameter } from "viem";
import {
  validateBlockDef, blockSpecHash, blockSelector, canonicalJson, BLOCK_CATEGORIES, CHAIN_ID,
  type ArgSpec, type BlockDef, type BlockCategory,
} from "@jebi/core";

export interface ListingInput {
  slug: string;
  projectName: string;
  name: string;
  description: string;
  category: string;
  target: string;
  /** One human-readable function signature, e.g. "function stake(uint256 amount)". */
  signature: string;
}

export type ListingResult =
  | { ok: true; block: BlockDef; canonical: string; specHash: `0x${string}`; selector: `0x${string}` }
  | { ok: false; error: string };

function formatParam(p: AbiParameter): string {
  const comps = (p as { components?: readonly AbiParameter[] }).components;
  const type = comps && p.type.startsWith("tuple") ? `(${comps.map(formatParam).join(", ")})${p.type.slice(5)}` : p.type;
  return p.name ? `${type} ${p.name}` : type;
}

/** A human-readable signature viem's parseAbi accepts (inputs and payability; outputs omitted). */
export function formatSignature(fn: AbiFunction): string {
  return `function ${fn.name}(${fn.inputs.map(formatParam).join(", ")})${fn.stateMutability === "payable" ? " payable" : ""}`;
}

/** State-changing functions of a verified ABI (from the explorer), as block signatures. */
export function writableSignatures(abi: unknown): string[] {
  if (!Array.isArray(abi)) return [];
  return abi
    .filter((x): x is AbiFunction => !!x && typeof x === "object" && (x as AbiFunction).type === "function"
      && ((x as AbiFunction).stateMutability === "nonpayable" || (x as AbiFunction).stateMutability === "payable"))
    .map(formatSignature);
}

const PARAM_OK = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

/** A slug the registry and the seed accept: lowercase words joined by dots or dashes. */
export function suggestSlug(projectName: string, signature: string): string {
  const fn = /function\s+([A-Za-z_]\w*)/.exec(signature)?.[1] ?? "call";
  const part = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return [part(projectName) || "project", part(fn.replace(/([a-z])([A-Z])/g, "$1-$2"))].filter(Boolean).join(".");
}

/**
 * The proposed block: every input becomes a value the card's user types (structs and arrays are
 * refused here; JEBI writes those definitions by hand during review), a payable function takes an
 * ETH amount, and `project.verified` is false until JEBI verifies it.
 */
export function buildListing(input: ListingInput): ListingResult {
  let fn: AbiFunction | undefined;
  try {
    fn = (parseAbi([input.signature.trim()] as readonly string[]) as readonly { type?: string }[])
      .find((x) => x.type === "function") as AbiFunction | undefined;
  } catch {
    return { ok: false, error: "That is not a valid function signature, e.g. function stake(uint256 amount)" };
  }
  if (!fn) return { ok: false, error: "Paste one function signature, e.g. function stake(uint256 amount)" };
  if (fn.stateMutability === "view" || fn.stateMutability === "pure") return { ok: false, error: "Pick a function that changes state; view functions cannot be a card" };

  const args: ArgSpec[] = [];
  const seen = new Set<string>();
  for (const [i, p] of fn.inputs.entries()) {
    if (p.type.endsWith("]") || p.type.startsWith("tuple")) {
      return { ok: false, error: `Input ${p.name || i + 1} is a ${p.type}: structs and arrays need a hand-written definition. Contact JEBI.` };
    }
    let param = p.name && PARAM_OK.test(p.name) ? p.name : `arg${i}`;
    if (param === "stage" || param === "account" || seen.has(param)) param = `arg${i}`;
    seen.add(param);
    args.push({ source: "user", name: p.name || undefined, param, label: `${p.name || `Input ${i + 1}`} (${p.type})` });
  }
  const category = (BLOCK_CATEGORIES as readonly string[]).includes(input.category) ? (input.category as BlockCategory) : "other";
  const projectId = input.slug.split(".")[0] || "project";
  const block: BlockDef = {
    id: input.slug.trim(),
    project: { id: projectId, name: input.projectName.trim(), verified: false },
    name: input.name.trim(),
    description: input.description.trim(),
    category,
    chainId: CHAIN_ID,
    target: input.target.trim() as `0x${string}`,
    abi: formatSignature(fn),
    args,
    ...(fn.stateMutability === "payable" ? { value: { source: "user" as const, param: "value", label: "Amount (ETH)", unit: "ether" as const } } : {}),
    routable: false,
    label: input.name.trim() || fn.name,
  };
  // Drop undefined names so the canonical JSON is the same however it was built.
  block.args = block.args.map((a) => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) as ArgSpec);
  try {
    validateBlockDef(block);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  if (block.id.length > 64) return { ok: false, error: "The block id is too long (64 characters at most)" };
  return { ok: true, block, canonical: canonicalJson(block), specHash: blockSpecHash(block), selector: blockSelector(block) };
}
