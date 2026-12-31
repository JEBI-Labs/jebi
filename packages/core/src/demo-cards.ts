/**
 * The Korean demo cards (docs/demo-cards.md): dKRW, a test token that counts in won
 * (contracts/contracts/JebiDemoKRW.sol), and passes for three made-up events
 * (contracts/contracts/JebiEventPass.sol). Who may run each block is in kproof.ts BLOCK_GATES.
 */
import { encodeAbiParameters, formatEther, keccak256, parseAbi, toHex, type Hex } from 'viem';
import { CHAIN_ID } from './chain';
import { JEBI_DEPLOYMENTS } from './deployments';

const won = (n: bigint) => (n * 10n ** 18n).toString();

export interface DemoEvent {
  name: string;
  symbol: string;
  /** Raw dKRW units; '0' is free. */
  price: string;
  commissionBps: number;
  maxSupply: number;
  /** Needs the code the host shows at the venue. */
  checkIn: boolean;
  /** One line in the token's picture. */
  line: string;
}
export const DEMO_EVENTS = {
  crew: { name: 'Yongsan Run Crew', symbol: 'JCREW', price: won(10_000n), commissionBps: 1000, maxSupply: 40, checkIn: true, line: 'Checked in at the run' },
  meetup: { name: 'Yeongdeungpo Dinner', symbol: 'JMEET', price: '0', commissionBps: 0, maxSupply: 12, checkIn: true, line: 'Checked in at the table' },
  whisky: { name: 'GIWA Whisky', symbol: 'JWHISKY', price: won(230_000n), commissionBps: 1000, maxSupply: 100, checkIn: false, line: 'Demo reservation' },
} as const satisfies Record<string, DemoEvent>;

export const DEMO_KRW_ABI = parseAbi([
  'function buy(address to, address referrer, bytes rate) payable returns (uint256 amount)',
  'function claimAirdrop()',
  'function claimed(address account) view returns (bool)',
  'function airdropped() view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function owner() view returns (address)',
  'function pass() view returns (address)',
  'function gate() view returns (bytes32)',
]);
export const EVENT_PASS_ABI = parseAbi([
  'function claim(address referrer, string code) returns (uint256 tokenId)',
  'function balanceOf(address account) view returns (uint256)',
  'function totalMinted() view returns (uint256)',
  'function codeHash() view returns (bytes32)',
  'function opensAt() view returns (uint64)',
  'function closesAt() view returns (uint64)',
  'function gates() view returns (bytes32[])',
  'function pass() view returns (address)',
  'function setCheckIn(bytes32 codeHash, uint64 opensAt, uint64 closesAt)',
]);
export const AIRDROP_PEOPLE = 1000n;

/** What the gate's signer signs: the won price of one ETH, for a few minutes. */
export function krwRateTypedData(p: { krwPerEth: bigint; deadline: bigint }) {
  return {
    domain: { name: 'JebiDemoKRW', version: '1', chainId: CHAIN_ID, verifyingContract: JEBI_DEPLOYMENTS.demoKrw as Hex },
    types: { Rate: [{ name: 'krwPerEth', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
    primaryType: 'Rate',
    message: p,
  } as const;
}
/** The `rate` argument of JebiDemoKRW.buy. */
export const encodeKrwRate = (p: { krwPerEth: bigint; deadline: bigint; signature: Hex }): Hex =>
  encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'bytes' }], [p.krwPerEth, p.deadline, p.signature]);

const EVENT_OF: Readonly<Record<string, { event: DemoEvent; address: string }>> = {
  'jebi.crew.check-in': { event: DEMO_EVENTS.crew, address: JEBI_DEPLOYMENTS.crewPass },
  'jebi.meetup.check-in': { event: DEMO_EVENTS.meetup, address: JEBI_DEPLOYMENTS.meetupPass },
  'jebi.whisky.buy': { event: DEMO_EVENTS.whisky, address: JEBI_DEPLOYMENTS.whiskyPass },
};

/** Why the chain would refuse a proven wallet on a demo block, or null. Throws when the chain cannot be read. */
export async function demoProblem(client: { readContract: Function }, blockId: string, account: Hex, query: Record<string, string>, now = Date.now()): Promise<string | null> {
  if (blockId === 'jebi.dkrw.airdrop') {
    const read = (functionName: string, args: unknown[] = []) => client.readContract({ address: JEBI_DEPLOYMENTS.demoKrw, abi: DEMO_KRW_ABI, functionName, args });
    const [claimed, people] = await Promise.all([read('claimed', [account]), read('airdropped')]);
    if (claimed) return '이미 받으셨습니다. 에어드랍은 한 사람에 한 번입니다.';
    return people >= AIRDROP_PEOPLE ? '선착순 1,000명이 모두 받아 에어드랍이 끝났습니다.' : null;
  }
  const at = Object.hasOwn(EVENT_OF, blockId) ? EVENT_OF[blockId] : undefined;
  if (!at) return null;
  const { event } = at;
  const read = (functionName: string, args: unknown[] = []) => client.readContract({ address: at.address, abi: EVENT_PASS_ABI, functionName, args });
  const [own, minted] = await Promise.all([read('balanceOf', [account]), read('totalMinted')]);
  if (own > 0n) return '이미 받으셨습니다. 한 사람에 하나입니다.';
  if (minted >= BigInt(event.maxSupply)) return '준비한 수량이 모두 나갔습니다.';
  if (event.checkIn) {
    const [hash, opens, closes] = await Promise.all([read('codeHash'), read('opensAt'), read('closesAt')]);
    const t = BigInt(Math.floor(now / 1000));
    if (t < opens || t >= closes) return '지금은 체크인 시간이 아닙니다. 현장에서 주최자가 체크인을 열면 다시 시도해 주세요.';
    if (keccak256(toHex((query.code ?? '').trim())) !== hash) return '현장 코드가 맞지 않습니다. 주최자가 보여 주는 코드를 다시 확인해 주세요.';
  }
  const price = BigInt(event.price);
  if (price > 0n) {
    const balance: bigint = await client.readContract({ address: JEBI_DEPLOYMENTS.demoKrw, abi: DEMO_KRW_ABI, functionName: 'balanceOf', args: [account] });
    if (balance < price) return `dKRW가 부족합니다. ${Number(formatEther(price)).toLocaleString('en-US')} dKRW가 필요합니다. dKRW 구매 카드에서 먼저 구매해 주세요.`;
  }
  return null;
}
