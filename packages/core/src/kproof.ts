/**
 * Cards for people who proved something with KProof (Masse Labs): a zero-knowledge proof made on the
 * phone from a Korean mobile ID. JebiProofPass (contracts/contracts/JebiProofPass.sol) checks the
 * proof on GIWA and marks the wallet; a gated block's contract asks JebiProofPass. See docs/kproof.md.
 */
import { concat, encodePacked, hexToBigInt, isHex, keccak256, pad, parseAbi, toHex, type Hex } from 'viem';
import { CHAIN_ID } from './chain';
import { demoProblem } from './demo-cards';
import { JEBI_DEPLOYMENTS } from './deployments';

/** KProof's published production values on GIWA Sepolia (read from demo.koreanproof.com, 2026-12-31). */
export const KPROOF = {
  relayUrl: 'https://api.koreanproof.com',
  birthDateCircuit: 'mdl_kr_age',
  birthDateVerifier: '0x07fbD7Ec04a30e52bcF63d7BEB89af7248e21446',
  regionCircuit: 'mdl_kr_region',
  regionVerifier: '0xF9be72dBf5de34aDC8C5B84Cdc04b97f01E39a50',
  statusKey: '0x063821b0472a87b21092c616d8727ae1dfce6731cec4de2fb0bc63565c7e7528',
} as const;

/** Whole birth dates from `from` to `to`, YYYYMMDD, both included. */
export interface BirthDateRange { kind: 'range'; digits: 'YYYYMMDD'; from: string; to: string; group: number }

/**
 * An area of the address on the ID, in the words of a Korean road-name address: a city or province and,
 * after a space, a district ("서울특별시 용산구"). KProof can also ask for a legal dong, a complex or a
 * building; JEBI has no gate that does.
 */
export interface Region { area: string }

interface GateBase {
  /** The gate's name in JEBI's API; its on-chain id is keccak256 of `jebi.` + slug. */
  slug: string;
  id: Hex;
  /** KProof gives one person the same number for the same scope: one pass per person per gate. */
  scope: string;
  /** Who may pass, in words: "This card is for people …" (in Korean: "… 분만 참여할 수 있습니다"). */
  audience: string;
  /** What the KProof app (a Korean app) shows above the question. */
  appLabel: string;
  /** The language of the card page's panel and of the reasons a wallet is refused. English when absent. */
  lang?: 'ko';
}
/** One question: a set of birth dates, or a set of regions (KProof has one circuit for each). */
export type ProofGate = GateBase & ({ conditions: BirthDateRange[]; regions?: undefined } | { regions: Region[]; conditions?: undefined });
export type BirthDateGate = Extract<ProofGate, { conditions: BirthDateRange[] }>;

const text = (s: string) => keccak256(toHex(s));

/**
 * Adults in Korean youth-protection law: 19 or older counting by birth year. A gate's question never
 * changes on chain, so this one names a year: born in 2007 or earlier (19 in 2026). A later cut-off
 * is a new gate.
 */
export const ADULT_GATE: BirthDateGate = {
  slug: 'adult-2007',
  id: text('jebi.adult-2007'),
  scope: 'jebi.app/adult-2007',
  conditions: [{ kind: 'range', digits: 'YYYYMMDD', from: '00000000', to: '20071231', group: 0 }],
  audience: 'born in 2007 or earlier',
  appLabel: 'JEBI 성인 확인',
};

const born = (slug: string, from: string, to: string, audience: string, appLabel: string): BirthDateGate => ({
  slug, id: text(`jebi.${slug}`), scope: `jebi.app/${slug}`, conditions: [{ kind: 'range', digits: 'YYYYMMDD', from, to, group: 0 }], audience, appLabel, lang: 'ko',
});
const livesIn = (slug: string, area: string, audience: string): ProofGate => ({
  slug, id: text(`jebi.${slug}`), scope: `jebi.app/${slug}`, regions: [{ area }], audience, appLabel: 'JEBI 거주지 확인', lang: 'ko',
});

/**
 * Gates of the Korean demo cards (demo-cards.ts). Ages are whole years (만 나이) on the day in the
 * comment, because a gate's question can never change.
 */
/** Any holder of a valid Korean mobile ID: every birth date passes, so the answer tells nothing more. */
export const KOREAN_ID_GATE = born('korean-id', '00000000', '99991231', '한국 모바일 신분증이 있는', 'JEBI 한국 신분증 보유 확인');
/** 19 or older on 2027-01-01. */
export const WHISKY_AGE_GATE = born('age-19-2027', '00000000', '20080101', '만 19세 이상인', 'JEBI 만 19세 이상 확인');
/** 19 to 39 on 2027-01-30. */
export const CREW_AGE_GATE = born('crew-age-20270130', '19870131', '20080130', '만 19세 이상 40세 미만인', 'JEBI 러닝크루 나이 확인');
/** 20 to 30 on 2027-01-23. */
export const MEETUP_AGE_GATE = born('meetup-age-20270123', '19960124', '20070123', '만 20세부터 30세까지인', 'JEBI 벙개모임 나이 확인');
export const YONGSAN_GATE = livesIn('yongsan', '서울특별시 용산구', '서울 용산구에 사는');
export const YEONGDEUNGPO_GATE = livesIn('yeongdeungpo', '서울특별시 영등포구', '서울 영등포구에 사는');

export const PROOF_GATES: readonly ProofGate[] = [ADULT_GATE, KOREAN_ID_GATE, WHISKY_AGE_GATE, CREW_AGE_GATE, YONGSAN_GATE, MEETUP_AGE_GATE, YEONGDEUNGPO_GATE];
/** Registry blocks whose contract asks JebiProofPass about the runner; every gate listed is needed. */
export const BLOCK_GATES: Readonly<Record<string, readonly ProofGate[]>> = {
  'jebi.ticket.claim': [ADULT_GATE],
  'jebi.dkrw.buy': [KOREAN_ID_GATE],
  'jebi.dkrw.airdrop': [KOREAN_ID_GATE],
  'jebi.crew.check-in': [CREW_AGE_GATE, YONGSAN_GATE],
  'jebi.meetup.check-in': [MEETUP_AGE_GATE, YEONGDEUNGPO_GATE],
  'jebi.whisky.buy': [WHISKY_AGE_GATE],
};
export const blockGates = (blockId: string | null | undefined): readonly ProofGate[] =>
  blockId && Object.hasOwn(BLOCK_GATES, blockId) ? BLOCK_GATES[blockId] : [];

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

const AREA_BYTES = 64;
/** The region set's hash as the circuit makes it: each area (then dong, complex and building, empty here) hashed, sorted, 16 slots. */
export function regionsHash(regions: Region[]): Hex {
  if (regions.length < 1 || regions.length > 16) throw new Error('1 to 16 regions');
  const slots = regions.map(({ area }) => {
    const bytes = toHex(area.normalize('NFC'));
    if (!/^[^\s(),]+( [^\s(),]+){0,3}$/.test(area) || (bytes.length - 2) / 2 > AREA_BYTES) throw new Error('bad region');
    return keccak256(pad(bytes, { dir: 'right', size: AREA_BYTES * 3 + 32 }));
  });
  if (new Set(slots).size !== slots.length) throw new Error('repeated region');
  return keccak256(pad(concat(slots.sort()), { dir: 'right', size: 16 * 32 }));
}

export const gateScopeHash = (gate: ProofGate): Hex => text(gate.scope);
export const gateQuestion = (gate: ProofGate): Hex => (gate.regions ? regionsHash(gate.regions) : conditionsHash(gate.conditions));
export const gateCircuit = (gate: ProofGate) => (gate.regions ? KPROOF.regionCircuit : KPROOF.birthDateCircuit);
export const gateVerifier = (gate: ProofGate) => (gate.regions ? KPROOF.regionVerifier : KPROOF.birthDateVerifier);

/** What JebiProofPass stores for a gate on GIWA Sepolia. */
export const gateConfig = (gate: ProofGate, signer: Hex) => ({
  verifier: gateVerifier(gate), signer, scope: gateScopeHash(gate), question: gateQuestion(gate), statusKey: KPROOF.statusKey,
} as const);

// ---------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------

/** Positions in the public inputs of the birth-date and region circuits (one layout); a hash takes 32 inputs of one byte. */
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
  if (inputWord(words, BIRTH_DATE_INPUTS.question) !== gateQuestion(gate)) return 'question';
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

/** Why a wallet cannot use a gated block yet, or null once it passed every gate. Throws when the chain cannot be read. */
export async function gateProblem(client: { readContract: Function }, gates: readonly ProofGate[], account: Hex): Promise<string | null> {
  const passed = await Promise.all(gates.map((g) => client.readContract({ address: JEBI_PROOF_PASS_ADDRESS, abi: PROOF_PASS_ABI, functionName: 'passed', args: [g.id, account] })));
  const gate = gates.find((_, i) => !passed[i]);
  if (!gate) return null;
  return gate.lang === 'ko'
    ? `${gate.audience} 분만 참여할 수 있습니다. jebi.app에서 이 카드를 열고 KProof 앱으로 먼저 증명해 주세요.`
    : `This card is for people ${gate.audience}. Open it on jebi.app and prove it with the KProof app first.`;
}

/** Before a gated block's transaction is built: why the chain would refuse this wallet, or null. */
export async function gatePrecheck(client: { readContract: Function }, blockId: string, account: Hex, query: Record<string, string> = {}): Promise<string | null> {
  const gates = blockGates(blockId);
  if (!gates.length) return null;
  try {
    if (blockId === 'jebi.ticket.claim' && await client.readContract({ address: JEBI_TICKET_ADDRESS, abi: TICKET_ABI, functionName: 'balanceOf', args: [account] }) > 0n) {
      return 'This wallet already has its ticket. It is one per person.';
    }
    return await gateProblem(client, gates, account) ?? await demoProblem(client, blockId, account, query);
  } catch {
    return null; // unreadable chain: the wallet's own simulation decides
  }
}
