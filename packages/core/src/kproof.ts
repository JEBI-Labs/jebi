/**
 * Cards for people who proved something with KProof (Masse Labs): a zero-knowledge proof made on the
 * phone from a Korean mobile ID. JebiProofPass (contracts/contracts/JebiProofPass.sol) checks the
 * proof on GIWA and marks the wallet; a gated block's contract asks JebiProofPass. See docs/kproof.md.
 */
import { concat, encodePacked, hexToBigInt, isHex, keccak256, pad, parseAbi, toHex, type Hex } from 'viem';
import { CHAIN_ID } from './chain';
import { JEBI_DEPLOYMENTS } from './deployments';

/** KProof's published production values on GIWA Sepolia (read from demo.koreanproof.com, 2026-12-31). */
export const KPROOF = {
  relayUrl: 'https://api.koreanproof.com',
  birthDateCircuit: 'mdl_kr_age',
  birthDateVerifier: '0x07fbD7Ec04a30e52bcF63d7BEB89af7248e21446',
  statusKey: '0x063821b0472a87b21092c616d8727ae1dfce6731cec4de2fb0bc63565c7e7528',
} as const;

/** Whole birth dates from `from` to `to`, YYYYMMDD, both included. */
export interface BirthDateRange { kind: 'range'; digits: 'YYYYMMDD'; from: string; to: string; group: number }

export interface ProofGate {
  /** The gate's name in JEBI's API; its on-chain id is keccak256 of `jebi.` + slug. */
  slug: string;
  id: Hex;
  /** KProof gives one person the same number for the same scope: one pass per person per gate. */
  scope: string;
  conditions: BirthDateRange[];
  /** Who may pass, in words: "This card is for people …". */
  audience: string;
  /** What the KProof app (a Korean app) shows above the question. */
  appLabel: string;
}

const text = (s: string) => keccak256(toHex(s));

/**
 * Adults in Korean youth-protection law: 19 or older counting by birth year. A gate's question never
 * changes on chain, so this one names a year: born in 2008 or earlier (19 in 2027). A later cut-off
 * is a new gate.
 */
export const ADULT_GATE: ProofGate = {
  slug: 'adult-2008',
  id: text('jebi.adult-2008'),
  scope: 'jebi.app/adult-2008',
  conditions: [{ kind: 'range', digits: 'YYYYMMDD', from: '00000000', to: '20081231', group: 0 }],
  audience: 'born in 2008 or earlier',
  appLabel: 'JEBI 성인 확인',
};

export const PROOF_GATES: readonly ProofGate[] = [ADULT_GATE];
/** Registry blocks whose contract asks JebiProofPass about the runner. */
export const BLOCK_GATES: Readonly<Record<string, ProofGate>> = { 'jebi.ticket.claim': ADULT_GATE };
export const blockGate = (blockId: string | null | undefined): ProofGate | undefined =>
  blockId && Object.hasOwn(BLOCK_GATES, blockId) ? BLOCK_GATES[blockId] : undefined;

export const JEBI_PROOF_PASS_ADDRESS = JEBI_DEPLOYMENTS.proofPass;
export const JEBI_TICKET_ADDRESS = JEBI_DEPLOYMENTS.ticket;

export const PROOF_PASS_ABI = parseAbi([
  'struct Gate { address verifier; address signer; bytes32 scope; bytes32 question; bytes32 statusKey; }',
  'function gates(bytes32 gate) view returns (address verifier, address signer, bytes32 scope, bytes32 question, bytes32 statusKey)',
  'function passed(bytes32 gate, address account) view returns (bool)',
  'function used(bytes32 gate, bytes32 nullifier) view returns (bool)',
  'function pass(bytes32 gate, address account, bytes proof, bytes32[] inputs, uint256 deadline, bytes signature)',
  'function setGate(bytes32 gate, Gate g)',
  'function owner() view returns (address)',
  'event Passed(bytes32 indexed gate, address indexed account)',
]);
export const TICKET_ABI = parseAbi([
  'function claim() returns (uint256 tokenId)',
  'function balanceOf(address owner) view returns (uint256)',
  'function pass() view returns (address)',
  'function gate() view returns (bytes32)',
]);
export const KPROOF_VERIFIER_ABI = parseAbi(['function verify(bytes proof, bytes32[] publicInputs) view returns (bool)']);

/** The question's hash as the circuit makes it: 16 slots of 12 bytes, unused ones zero. */
export function conditionsHash(conditions: BirthDateRange[]): Hex {
  if (conditions.length < 1 || conditions.length > 16) throw new Error('1 to 16 conditions');
  const slots = conditions.map((c) => {
    if (!/^\d{8}$/.test(c.from) || !/^\d{8}$/.test(c.to) || c.group < 0 || c.group > 15) throw new Error('bad condition');
    // kind 1 = range, 0xff = all eight digits, group, one unused byte, from, to
    return encodePacked(['uint8', 'uint8', 'uint8', 'uint8', 'uint32', 'uint32'], [1, 0xff, c.group, 0, Number(c.from), Number(c.to)]);
  });
  return keccak256(pad(concat(slots), { dir: 'right', size: 16 * 12 }));
}

export const gateScopeHash = (gate: ProofGate): Hex => text(gate.scope);

/** What JebiProofPass stores for a gate on GIWA Sepolia. */
export const gateConfig = (gate: ProofGate, signer: Hex) => ({
  verifier: KPROOF.birthDateVerifier, signer, scope: gateScopeHash(gate), question: conditionsHash(gate.conditions), statusKey: KPROOF.statusKey,
} as const);

// ---------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------

/** Positions in the birth-date circuit's public inputs; a hash takes 32 inputs of one byte. */
export const BIRTH_DATE_INPUTS = { count: 130, scope: 0, person: 32, question: 64, holder: 96, date: 128, statusKey: 129 } as const;

/** 32 one-byte inputs as one word; null when they are not that. */
export function inputWord(inputs: readonly Hex[], at: number): Hex | null {
  const part = inputs.slice(at, at + 32);
  if (part.length !== 32) return null;
  const bytes = part.map((v) => hexToBigInt(v));
  return bytes.some((b) => b > 255n) ? null : toHex(Uint8Array.from(bytes, Number));
}

const koreanDay = (ms: number) => Math.floor((ms + 32_400_000) / 86_400_000);

/** Checks an answer's public inputs against what was asked. A reason, or null when they fit. */
export function answerProblem(gate: ProofGate, inputs: unknown, proof: unknown, now = Date.now()): string | null {
  if (!Array.isArray(inputs) || inputs.length !== BIRTH_DATE_INPUTS.count || !inputs.every((v) => isHex(v) && v.length === 66)) return 'public inputs';
  if (!isHex(proof) || proof.length < 4 || proof.length % 2 || proof.length > 40_000) return 'proof';
  const words = inputs as Hex[];
  if (inputWord(words, BIRTH_DATE_INPUTS.scope) !== gateScopeHash(gate)) return 'scope';
  if (inputWord(words, BIRTH_DATE_INPUTS.question) !== conditionsHash(gate.conditions)) return 'question';
  if (!inputWord(words, BIRTH_DATE_INPUTS.person) || !inputWord(words, BIRTH_DATE_INPUTS.holder)) return 'person';
  if (words[BIRTH_DATE_INPUTS.statusKey].toLowerCase() !== KPROOF.statusKey) return 'status key';
  // The day the proof was made for (YYYYMMDD in Korea): today, or one day either side.
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(hexToBigInt(words[BIRTH_DATE_INPUTS.date]).toString());
  const day = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 : NaN;
  if (!(Math.abs(day - koreanDay(now)) <= 1)) return 'date';
  return null;
}

/** What the gate's signer signs: this proof is for this wallet. */
export function passTypedData(p: { gate: Hex; account: Hex; inputs: Hex[]; deadline: bigint; verifyingContract?: Hex }) {
  return {
    domain: { name: 'JebiProofPass', version: '1', chainId: CHAIN_ID, verifyingContract: p.verifyingContract ?? (JEBI_PROOF_PASS_ADDRESS as Hex) },
    types: { Pass: [
      { name: 'gate', type: 'bytes32' }, { name: 'account', type: 'address' }, { name: 'inputsHash', type: 'bytes32' }, { name: 'deadline', type: 'uint256' },
    ] },
    primaryType: 'Pass',
    message: { gate: p.gate, account: p.account, inputsHash: keccak256(concat(p.inputs)), deadline: p.deadline },
  } as const;
}

/** Before the ticket's transaction is built: why the chain would refuse this wallet, or null. */
export async function gatePrecheck(client: { readContract: Function }, blockId: string, account: Hex): Promise<string | null> {
  const gate = blockGate(blockId);
  if (!gate) return null;
  try {
    const [passed, tickets] = await Promise.all([
      client.readContract({ address: JEBI_PROOF_PASS_ADDRESS, abi: PROOF_PASS_ABI, functionName: 'passed', args: [gate.id, account] }),
      client.readContract({ address: JEBI_TICKET_ADDRESS, abi: TICKET_ABI, functionName: 'balanceOf', args: [account] }),
    ]);
    if (tickets > 0n) return 'This wallet already has its ticket. It is one per person.';
    return passed ? null : `This card is for people ${gate.audience}. Open it on jebi.app and prove it with the KProof app first.`;
  } catch {
    return null; // unreadable chain: the wallet's own simulation decides
  }
}
