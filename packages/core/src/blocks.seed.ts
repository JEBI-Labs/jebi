/**
 * The calls registry seed — every whitelisted block.
 *
 * Adding a partner contract is a pure data edit: append one object to SEED_BLOCKS. Each entry is
 * validated at load (validateBlockDef), so a typo fails tests and the build rather than a card.
 * Format reference: docs/registry.md. Rules of thumb:
 *   - `id` is a permanent slug ('<project>.<thing>.<verb>'); stored cards refer to it. Never rename.
 *   - `abi` is ONE human-readable signature; struct args use inline tuples `(address a, uint256 b)`.
 *   - `args` are in ABI order; each says where its value comes from (fixed/creator/user/account/
 *     creatorAddress/deadline, or tuple/array of nested specs).
 *   - `routable: true` only if the call does NOT depend on msg.sender (the router becomes the sender).
 *   - `project.verified` is the trust signal shown on cards; only JEBI curators set it to true.
 */
import type { ArgSpec, BlockDef, BlockProject } from './blocks';
import { ADDRESSES, CHAIN_ID } from './chain';
import { DEMO_EVENTS } from './demo-cards';
import { JEBI_DEPLOYMENTS } from './deployments';

/** JebiNFT, the sample collection behind the mint block (contracts/deployments/giwa-sepolia.json). */
export const JEBI_NFT_ADDRESS = JEBI_DEPLOYMENTS.nft;
/** JebiNames, the Dojang-gated .jebi registrar. */
export const JEBI_NAMES_ADDRESS = JEBI_DEPLOYMENTS.names;
// JebiTicket (jebi.ticket.claim) and the KProof gate in front of it: kproof.ts.

const JEBI: BlockProject = { id: 'jebi', name: 'JEBI', verified: true };

// Partner projects. `verified: true` = GIWA itself or a vetted cohort partner.
const GIWA: BlockProject = { id: 'giwa', name: 'GIWA', url: 'https://giwa.io', verified: true };
const AMMORA: BlockProject = { id: 'ammora', name: 'Ammora', url: 'https://app.ammora.org', verified: true };
const SAE: BlockProject = { id: 'sae', name: 'SAE', url: 'https://sae.wtf', verified: true };
const GIWATER: BlockProject = { id: 'giwater', name: 'Giwater Finance', url: 'https://giwater.finance', verified: true };
const QUADRIX: BlockProject = { id: 'quadrix', name: 'Quadrix Finance', url: 'https://quadrix.finance', verified: true };
// Not verified: no site could be tied to these contracts (pabal.xyz is a parked domain), and one
// EOA owns PUSD (pausable faucet, trusted spenders) and the curve market. Cards using these
// blocks show "Includes a contract outside the registry" until JEBI vets the project.
const PABAL: BlockProject = { id: 'pabal', name: 'Pabal', verified: false };
// Projects found on giwa.eco with source-verified contracts. Not yet vetted by JEBI curators.
const GIWA_SIGNALS: BlockProject = { id: 'giwa-signals', name: 'Giwa Signals', url: 'https://giwasignals.fun', verified: false };
const NARU: BlockProject = { id: 'naru', name: 'Naru', url: 'https://naru.market', verified: false };
const JOSEON_FUN: BlockProject = { id: 'joseon-fun', name: 'Joseon.fun', url: 'https://joseon.fun', verified: false };
const HOMOS: BlockProject = { id: 'homos', name: 'Homos', url: 'https://homos.exchange', verified: false };
const FLIZY: BlockProject = { id: 'flizy', name: 'Flizy', url: 'https://flizy.app', verified: false };
const CUSTOS: BlockProject = { id: 'custos-finance', name: 'Custos Finance', url: 'https://www.custosfinance.xyz', verified: false };
const IEUM: BlockProject = { id: 'ieum', name: 'IEUM', url: 'https://ieum-protocol.vercel.app', verified: false };

/** Ethereum Sepolia — the L1 side of the GIWA bridge. */
export const ETH_SEPOLIA_CHAIN_ID = 11155111 as const;

/** Partner contract addresses used by the seed (all re-checked by live simulation). */
export const PARTNER_ADDRESSES = {
  giwaOptimismPortal: '0x956962C34687A954e611A83619ABaA37Ce6bC78A', // on Ethereum Sepolia
  weth: '0x4200000000000000000000000000000000000006',
  giwaFaucetExtension: '0x63CCe2b569A7bC35895ee24306c1512fefc06121',
  upNameRegistry: '0x091D00004f21eb2Fc30964A8a4995692d9b49628',
  giwaTestTokenFaucet: '0xfe4b4F5f2f8843dC9Ca75E563f2f7eB0f44Ae83e',
  saeLaunchpad: '0xA238FeaC00c5C1e9fB62444A10c5eD353Ce49080',
  saeTestEth: '0xb3BdcB95C640518aDbf19C7EC4C210486E8Bd44a',
  giwaterEarnUsd: '0xBAC1354aF930D0721eb57c7DF2D5C9E8370f9f1A',
  // Two more Giwater Earn vaults: the same verified MockERC4626 source as earnUSD, on the same USDC.
  giwaterSentUsd: '0x245fb33A5BA61b4d5b5FB9B54791185F0F975FB6',
  giwaterYzSyrup: '0xc68E2589743DB0B81eE4934b47A51B08b4EE3FD4',
  giwaterMockUsdc: '0xC7aA29e2FcB71c6396650F8Cc76dDA20714A5814',
  quadrixQduoFaucet: '0x4a8AB6654809f6EAA4aCC69809E7E45a0F4e7add',
  quadrixQduoVault: '0xa4DBAFfFbcbcFEaF5938640487Ddcb1Eff963162',
  quadrixMockBtc: '0xF3A6ECBc5e37585ea0755FA0e68d21a0e241a5e1',
  quadrixMockWc: '0x42dD1bc5ebd03da2dE0e0321CC45d378954B31B5',
  // Ammora Season 2 staking (found from ammora.org's bundle and confirmed on chain, 2026-12-01).
  ammoraStaking: '0x091d0B15121DD466e67DBE080E62C30D05b93C27',
  ammoraTamm: '0x10B3Cc2fc981277Ada576891CF649D0ABA768B06', // tAMM, 6 decimals
  ammoraIdentity: '0x95E4F2BA38c4d859C7Fbc5D118C1B8287117B3B7', // staking admission (eligible/revoked)
  // The WETH/tAMM pool ammora.org's own "Buy tAMM" trades on: an EIP-1167 clone of the verified
  // ARLCompoundingPoolV4 0x13bF46ff9D0AEc90F32766205859117475B0FA1C (baseToken tAMM, quoteToken WETH).
  ammoraTammPool: '0x1EF92A6a9BB4bBed2b385Dd5E688F88e7965BCf8',
  // Giwater's swap: an unmodified PancakeSwap Infinity CL deployment (verified sources).
  giwaterUniversalRouter: '0xe958049Fee2a61F1e96243239c4d76F91B9B19b5',
  giwaterVault: '0xC296E1D77624BF021B6e2677b062d55e70b69Ac7',
  giwaterClPoolManager: '0x1B24bDE0c2b7fd77450A48C4f4b5db0eA4AD6bDc',
  giwaterClQuoter: '0xf93cEFbd66AB53de1c02fBeC3b7a7b7A85743C0b',
  giwaterMockAapl: '0x410432915aB0c6BA27d3B4A86B1E01b62942219F', // AAPL, 18 decimals
  giwaterMockBtc: '0x1f6e6ffb0fC879CEC28830531C6Ec710F6110A7E', // BTC, 8 decimals
  // Pabal (verified sources, read 2026-12-03). PUSD: "Pabal USD", 18 decimals, faucet claim()
  // 10 PUSD per 24 h per caller (pausable by its EOA owner); trusted spenders (the curve market)
  // pull it without an allowance.
  pabalPusd: '0x7Fe4A9d12451437119da0Fb1B27Eb499647fD9Fb',
  // CurveMarketV5: one bonding curve per agent id, quoted in PUSD; graduates at 15,000 PUSD net.
  pabalCurveMarket: '0xAAa4b68458077f153dDc32B4AB3A52e7EcbFdf2C',
  // PabalRace: immutable, no owner; one horse per wallet, enter(name, coat) and spur().
  pabalRace: '0x37cD68C3aa5CbB95918844F0Cc341d1905F4fCbd',
  // giwa.eco projects (source-verified on the explorer; not yet vetted by JEBI curators)
  giwaterGacha: '0x8A03998a48Dc6D5970f7b464e3272827D7a9b655', // ERC1967 proxy → MockGacha
  giwaSignalsCheckIn: '0xbe3123CCa7fE6e376A1887cEbD63838C16522838',
  giwaSignalsPassport: '0xb4f2Fbee177B06AADeDf7347080D756d7166E99F',
  giwaSignalsLend: '0x761C35F8a0bf80475944977A71D40A1129e4D3c6',
  naruRouter: '0x50D356c7793D41C8b1d2a668f880D3A87aacE649',
  joseonTradeRouter: '0xbbDCbd75513cD9A4E3c91F7200e7D1F086ba10D6',
  homosMockUsdc: '0xd28596C6750D87C53EA146134AfAB53de86C5155',
  flizyFeeRouter: '0x6427fD0c13577847888B7E2d1A24C887bBEBd9cC',
  flizyWeth: '0x3a13399f2741122B63c7710B2A85346B97C6BFDf',
  flizyFlz: '0x308be8f71DA695f18E70D2243a446e1fD1566BA6',
  flizyIzy: '0x8CA7A8F78abC8dA471df82BE4F374e1661e34473',
  flizyMaki: '0xd08d83cdf19Db8CCd53Ed462034c8631De5F693d',
  custosLaunchpad: '0x61Ce8427cFC9947dAe0eBc84E367d6e666f90285',
  ieumMockKrw: '0x34e78932cB132e248EEf189ed66574E9dffc18BB',
  ieumEarn: '0xe4556aaaA3b6bE83F16c3DF3687136f0B9C7151E',
} as const;

/** MockGacha pack 0 (the Basic pack) price at listing: 50 test USDC (6 dp). packPrice(0) on chain. */
export const GIWATER_GACHA_PACK0_PRICE = '50000000';

/** Flizy tokens a card creator may buy through `flizy.swap.eth-for-token` (each has a WETH pool). */
export const FLIZY_SWAP_TOKENS = [
  { value: PARTNER_ADDRESSES.flizyFlz, label: 'Flizy (FLZ)' },
  { value: PARTNER_ADDRESSES.flizyIzy, label: 'Izy (IZY)' },
  { value: PARTNER_ADDRESSES.flizyMaki, label: 'Maki (MAKI)' },
] as const;

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/**
 * The Giwater ETH pools a card creator may buy from with `giwater.swap.eth-buy` (a closed list).
 * Each pool key was read back from the CLPoolManager (`poolIdToPoolKey(poolId)`, 2026-12-03):
 * currency0 native ETH, fee 2011, tickSpacing 60. Only ETH/BTC has a hook (DojangGateHook, which
 * gates adding liquidity only; swaps are not gated), so its `parameters` carry the hook bitmap.
 * (Giwater also has a hooked ETH/USDC pool; the hookless one is used.)
 */
export const GIWATER_ETH_POOLS = [
  {
    token: PARTNER_ADDRESSES.giwaterMockUsdc, symbol: 'USDC', decimals: 6, hooks: ZERO_ADDRESS,
    parameters: '0x00000000000000000000000000000000000000000000000000000000003c0000',
    poolId: '0xc3b2be36a6d69a2b7584c1b768a83862e3987b4498e890c041dd1182a1d76a48',
  },
  {
    token: PARTNER_ADDRESSES.ammoraTamm, symbol: 'tAMM', decimals: 6, hooks: ZERO_ADDRESS,
    parameters: '0x00000000000000000000000000000000000000000000000000000000003c0000',
    poolId: '0x773b92da598e8c489421b161442bd359dea5b9de9adc0ae3f9d18aec6878be1c',
  },
  {
    token: PARTNER_ADDRESSES.giwaterMockAapl, symbol: 'AAPL', decimals: 18, hooks: ZERO_ADDRESS,
    parameters: '0x00000000000000000000000000000000000000000000000000000000003c0000',
    poolId: '0x2925583eddcf5479a3b874914f16d81bcd6d8d25be8cb22a59c9c35f0ceeb65f',
  },
  {
    token: PARTNER_ADDRESSES.giwaterMockBtc, symbol: 'BTC', decimals: 8, hooks: '0x8a2C894f9f549952b5356d9dF991f6614eBA0a6F',
    parameters: '0x00000000000000000000000000000000000000000000000000000000003c0004',
    poolId: '0x08eab258f17c7be6c2df836a5708d9b50e91867a54ab01fa648539fd31acdd9d',
  },
] as const;
/** The LP fee every Giwater ETH pool uses (tickSpacing 60 is in `parameters`). */
export const GIWATER_ETH_POOL_FEE = 2011;

/** Universal Router command INFINITY_SWAP, and the Infinity actions SETTLE, CL_SWAP_EXACT_IN_SINGLE, TAKE. */
export const GIWATER_ETH_BUY_PROGRAM = { commands: '0x10', actions: '0x0b060e' } as const;
/** ActionConstants.CONTRACT_BALANCE (1 << 255): SETTLE pays with all the ETH the router holds. */
export const INFINITY_CONTRACT_BALANCE = '57896044618658097711785492504343953926634992332820282019728792003956564819968';

/** The creator's pick for giwater.swap.eth-buy: the token bought, which names its ETH pool. */
const GIWATER_POOL_TOKEN = {
  source: 'creator', param: 'token', label: 'Token to buy', unit: 'address',
  options: GIWATER_ETH_POOLS.map((p) => ({ value: p.token, label: p.symbol })),
} as const satisfies ArgSpec;
const giwaterPoolChoice = (name: 'hooks' | 'parameters'): ArgSpec => ({
  source: 'choice', name, param: 'token',
  values: Object.fromEntries(GIWATER_ETH_POOLS.map((p) => [p.token, p[name]])),
});
/** The ETH pool key for the picked token (currency0 = native ETH). */
const GIWATER_POOL_KEY: ArgSpec = {
  source: 'tuple', name: 'poolKey', components: [
    { source: 'fixed', name: 'currency0', value: ZERO_ADDRESS },
    { ...GIWATER_POOL_TOKEN, options: [...GIWATER_POOL_TOKEN.options], name: 'currency1' },
    giwaterPoolChoice('hooks'),
    { source: 'fixed', name: 'poolManager', value: PARTNER_ADDRESSES.giwaterClPoolManager },
    { source: 'fixed', name: 'fee', value: GIWATER_ETH_POOL_FEE },
    giwaterPoolChoice('parameters'),
  ],
};
const INFINITY_POOL_KEY_TYPE = '(address currency0, address currency1, address hooks, address poolManager, uint24 fee, bytes32 parameters)';

/**
 * The Ammora curves a card creator may pick for `ammora.curve.buy` (a closed list, web audit
 * C-2/C-3: the user approves WETH to the curve, so it must never be an arbitrary address). Each is
 * an allowed call on JebiRouter, so the buy earns a token commission. To add a curve: check it on
 * chain (an EIP-1167 clone of Ammora's ALCSegmentedPoolV4 0x0141…C031 made by the factory
 * 0x3535…68fA, quoteToken WETH, status() 1 = trading), add it here, run the admin script
 * (contracts/scripts/ammora-configure.ts) BEFORE the change goes live.
 *
 * A curve that graduated stays listed with `retired: true`: cards already made with it keep
 * explaining themselves (see ammoraPrecheck) instead of failing validation, and the composer no
 * longer offers it. The order is the composer's order; the first one is preselected.
 */
export const AMMORA_CURVES = [
  // Still trading on 2026-12-02 (status 1), ordered by room left before graduation: each curve
  // migrates at 0.05 WETH of quote reserve, so the first one (preselected) has the most headroom.
  { value: '0xB3B39F604E94269A9c07CfBf3FdeD59507288bfb', label: 'Oshi (OSHI)' },
  { value: '0x90530929158A96201f324d8A856B6b4d36627A2B', label: 'Numencash (NUMEN)' },
  { value: '0x8CC840DD576f66051d3c8fe5e4A56A9f4af456E8', label: 'Static Cobalt (STACOBA)' },
  { value: '0x5F8848B24431043F73C598E282b4BbF003989970', label: 'Onyx Orbit (ONYORBI)' },
  { value: '0x5f74090FEBc48619c7AAE41E90cBc4df8097Ae94', label: 'Pabal 2.0 (PABAL)' },
  { value: '0xCe3CA8b6cB73B1f02a976fBF9d4F3691049CDC9E', label: 'Golden Cobalt (GOLCOBA)' },
  { value: '0x902912b64888f0a479a81976D07d2C51467ea10C', label: 'Soul (SOUL)' },
  // Graduated (status 3, Migrated) by 2026-12-02: kept so their cards explain themselves.
  { value: '0x3A0d0B799B36aD548C806a27230E17a76489ea00', label: 'NEXIUM (NXM)', retired: true },
  { value: '0x4B08Ef6356Bf5E2a7913732eb8Ea4dF1C14E4d67', label: 'ZeCash on Moralume (ZECMORA)', retired: true },
  { value: '0x28ba204D436bEd962c97a14688137DA04d5451dE', label: 'DexGate (DXGT)', retired: true },
] as const satisfies readonly { value: string; label: string; retired?: boolean }[];
/**
 * The live catalog name for Ammora curves: every curve the Ammora factory made with WETH as the
 * quote token, verified on chain by the server and ranked by recent buying (see docs/registry.md).
 */
export const AMMORA_LIVE_CURVES = 'ammora-curves';
/** @deprecated Same addresses as AMMORA_CURVES (every listed curve is routed). */
export const AMMORA_ROUTED_CURVES = AMMORA_CURVES.map((c) => c.value as `0x${string}`);

/** GIWAFaucetExtension.fee() at the time of listing (0.001 ETH). The contract rejects less. */
export const DOJANG_VERIFY_FEE_WEI = '1000000000000000';

/**
 * One qDUO faucetAll() allotment (2 pulls of each mock), which is also a proportional creation
 * basket: at listing both legs mint ~2,001.8 qDUO shares. Raw token units (mBTC 13 dp, mWC 9 dp).
 */
export const QDUO_BASKET = { mBTC: '138863172000', mWC: '799638954000' } as const;

/**
 * The Pabal agents a card can buy, one block each (`pabal.agent.buy-<slug>`): agent id, quote
 * args and swept token are fixed together in one block, so they can never disagree (a sweep of
 * another token would leave the bought tokens on the router). Agent names are picked by anyone, so
 * each one is reviewed before it is listed. Checked on 2026-12-03 (CurveMarketV5.curves(id),
 * Trade logs): status 0 (Trading), well short of the 15,000 PUSD graduation, and trading.
 *  - 261 Ibnthami (IBN): ~67% to graduation; 835 buys from 779 wallets in the last 86,400 blocks.
 *  - 58050 Harbor Lamp (HBLMP): ~4% to graduation; 111 buys from 84 wallets in the same window.
 * Not listed: 393 NIGHT (~90%, graduating within days at its pace) and 199 Night Crow (NIGHTC,
 * 3 wallets in that window).
 */
export const PABAL_AGENTS = [
  { slug: 'ibn', agentId: '261', token: '0x99ae3B83a78897977FF43DE02E8e7528B5Fa4219', name: 'Ibnthami', symbol: 'IBN', decimals: 18 },
  { slug: 'hblmp', agentId: '58050', token: '0x4563A906d2A438f96f8af8FcFD02A642b38b9f10', name: 'Harbor Lamp', symbol: 'HBLMP', decimals: 18 },
] as const;

/** CurveMarketV5.buy: the only market function JEBI calls or lets the router call (never sell). */
export const PABAL_BUY_ABI = 'function buy(uint256 agentId, uint256 quoteIn, uint256 minTokensOut) returns (uint256 tokensOut)';
/** The id of the buy block for one listed agent. */
export const pabalAgentBlockId = (slug: string) => `pabal.agent.buy-${slug}`;
/** The listed agent a block buys, or undefined. */
export function pabalAgentOf(blockId: string): (typeof PABAL_AGENTS)[number] | undefined {
  return PABAL_AGENTS.find((a) => pabalAgentBlockId(a.slug) === blockId);
}

/** PabalRace coats (enter's `coat`, 0–3). The contract and its metadata name none, so neutral labels. */
export const PABAL_RACE_COATS = [
  { value: '0', label: 'Coat 1' },
  { value: '1', label: 'Coat 2' },
  { value: '2', label: 'Coat 3' },
  { value: '3', label: 'Coat 4' },
] as const;

function pabalAgentBuy(agent: (typeof PABAL_AGENTS)[number]): BlockDef {
  const amount = { source: 'user', name: 'quoteIn', param: 'amount', label: 'Amount (PUSD)', unit: 'ether' } as const;
  const agentId = { source: 'fixed', name: 'agentId', value: agent.agentId } as const;
  return {
    id: pabalAgentBlockId(agent.slug),
    project: PABAL,
    name: `Buy ${agent.symbol} on Pabal`,
    description: `Buy ${agent.name} (${agent.symbol}), Pabal agent #${agent.agentId}, on its Pabal bonding curve with PUSD. The tokens go to your wallet, with a minimum quoted when the transaction is built.`,
    category: 'swap',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.pabalCurveMarket,
    abi: PABAL_BUY_ABI,
    args: [
      agentId,
      { ...amount },
      // Quoted when the tx is built: the market's own quoteBuy (the function buy() prices with)
      // for the PUSD the market receives (net of the commission when routed), less 1%.
      {
        source: 'quoted', name: 'minTokensOut',
        quote: {
          abi: 'function quoteBuy(uint256 agentId, uint256 quoteIn) view returns (uint256 tokensOut)',
          args: [{ ...agentId }, { ...amount }],
          output: 'tokensOut',
          outToken: { address: agent.token },
        },
      },
    ],
    // The market pulls PUSD from msg.sender with no allowance (PUSD trusts it) and pays the agent
    // token to msg.sender.
    routable: false,
    // JebiRouter routeToken: the market pulls PUSD from the router (no allowance needed; the router
    // approves it anyway), pays the agent token (and, near graduation, a PUSD refund) to the router,
    // which sweeps the token to the runner and returns the refund. PUSD is the market's watched token.
    tokenRoute: { tokenIn: PARTNER_ADDRESSES.pabalPusd, symbol: 'PUSD', amountParam: 'amount', sweep: [agent.token], pullsWithoutAllowance: true },
    label: `Buy ${agent.symbol}`,
    message: `Buying ${agent.symbol} with {amount} PUSD on Pabal`,
  };
}

export const SEED_BLOCKS: BlockDef[] = [
  {
    id: 'jebi.eth.transfer',
    project: JEBI,
    name: 'Send ETH',
    description: 'Send native ETH on GIWA Sepolia to a recipient chosen by the card creator.',
    category: 'transfer',
    chainId: CHAIN_ID,
    target: { source: 'creator', param: 'recipient', label: 'Recipient address', unit: 'address' },
    abi: '',
    args: [],
    value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
    routable: true,
    label: 'Send',
    message: 'Sending {amount} ETH to {recipient}',
  },
  {
    id: 'jebi.nft.mint',
    project: JEBI,
    name: 'Mint GOURD NFT',
    description: 'Mint one free JEBI GOURD NFT to the executing wallet.',
    category: 'mint',
    chainId: CHAIN_ID,
    target: JEBI_NFT_ADDRESS,
    abi: 'function mint(address to) returns (uint256)',
    args: [{ source: 'account', name: 'to' }],
    routable: true,
    // Free, ownerless mint to an explicit `to`: the JEBI relayer can send it and pay the gas.
    sponsorable: true,
    label: 'Mint NFT',
    message: 'Minting 1 GOURD',
  },
  {
    id: 'jebi.eas.stamp',
    project: JEBI,
    name: 'Event stamp',
    description: 'Write an EAS attendance attestation for an event, with the executing wallet as recipient.',
    category: 'attest',
    chainId: CHAIN_ID,
    target: ADDRESSES.eas,
    abi: 'function attest((bytes32 schema, (address recipient, uint64 expirationTime, bool revocable, bytes32 refUID, bytes data, uint256 value) data) request) payable returns (bytes32)',
    args: [{ source: 'creator', param: 'eventId', label: 'Event ID', unit: 'string', maxLength: 256 }],
    // The attester is msg.sender, so routing would make the router the attester.
    routable: false,
    label: 'Stamp it',
    message: 'Stamping {eventId}',
    builtin: 'stamp',
  },
  {
    id: 'jebi.names.claim',
    project: JEBI,
    name: 'Claim a .jebi name',
    description: 'Claim a soulbound *.jebi name. DOJANG-verified wallets only (checked on chain), one per wallet.',
    category: 'identity',
    chainId: CHAIN_ID,
    target: JEBI_NAMES_ADDRESS,
    abi: 'function claim(string name)',
    args: [{
      source: 'user', param: 'name', label: 'Your name (a-z, 0-9, -)', unit: 'string',
      minLength: 3, maxLength: 32, pattern: '[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])',
    }],
    // The claimant is msg.sender.
    routable: false,
    label: 'Claim name',
    message: 'Claiming {name}.jebi',
    builtin: 'name',
  },
  {
    id: 'jebi.ticket.claim',
    project: JEBI,
    name: 'Adult show ticket',
    description: 'A free sample ticket for people born in 2007 or earlier, one per person, not transferable. The runner first proves their age on jebi.app with the KProof app and a Korean mobile ID; the birth date stays on the phone.',
    category: 'mint',
    chainId: CHAIN_ID,
    target: JEBI_DEPLOYMENTS.ticket,
    abi: 'function claim()',
    args: [],
    // The ticket goes to msg.sender, who must have passed the gate (kproof.ts BLOCK_GATES).
    routable: false,
    label: 'Get my ticket',
    message: 'Getting your ticket',
  },
  // Korean demo cards (demo-cards.ts, docs/demo-cards.md). Their commission is in the contract, paid to
  // the card's creator at once, so they do not go through JebiRouter.
  {
    id: 'jebi.dkrw.buy',
    project: JEBI,
    name: 'Buy dKRW',
    description: 'Buy dKRW, a test token that counts in Korean won, with ETH at the live price (ETH/USDT times Upbit KRW/USDT). For holders of a Korean mobile ID, proven with the KProof app. 1% of the ETH goes to the card creator. dKRW has no value.',
    category: 'swap',
    chainId: CHAIN_ID,
    target: JEBI_DEPLOYMENTS.demoKrw,
    abi: 'function buy(address to, address referrer, bytes rate) payable returns (uint256 amount)',
    args: [
      { source: 'account', name: 'to' },
      { source: 'creatorAddress', name: 'referrer' },
      { source: 'krwRate', name: 'rate' },
    ],
    value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
    routable: false,
    label: 'dKRW 구매하기',
    message: '{amount} ETH로 dKRW를 구매합니다',
  },
  {
    id: 'jebi.dkrw.airdrop',
    project: JEBI,
    name: 'dKRW airdrop',
    description: '10,000 dKRW (a test token without value), once per person, for the first 1,000 holders of a Korean mobile ID, proven with the KProof app.',
    category: 'mint',
    chainId: CHAIN_ID,
    target: JEBI_DEPLOYMENTS.demoKrw,
    abi: 'function claimAirdrop()',
    args: [],
    routable: false,
    label: '10,000 dKRW 받기',
    message: '에어드랍 10,000 dKRW를 받습니다',
  },
  {
    id: 'jebi.crew.check-in',
    project: JEBI,
    name: 'Running crew check-in',
    description: 'A demo check-in NFT for a running crew in Yongsan-gu, Seoul: residents aged 19 to 39, proven with the KProof app. Costs 10,000 dKRW, 10% to the card creator, and needs the code the host shows at the meeting place. One per person, not transferable.',
    category: 'mint',
    chainId: CHAIN_ID,
    target: JEBI_DEPLOYMENTS.crewPass,
    abi: 'function claim(address referrer, string code)',
    args: [
      { source: 'creatorAddress', name: 'referrer' },
      { source: 'user', name: 'code', param: 'code', label: '현장 코드', unit: 'string', pattern: '[A-Z0-9]{6,12}', minLength: 6, maxLength: 12 },
    ],
    approvals: [{ token: JEBI_DEPLOYMENTS.demoKrw, spender: 'target', amount: DEMO_EVENTS.crew.price }],
    routable: false,
    label: '체크인하고 NFT 받기',
    message: '회비 10,000 dKRW를 내고 체크인합니다',
  },
  {
    id: 'jebi.meetup.check-in',
    project: JEBI,
    name: 'Meet-up check-in',
    description: 'A free demo check-in NFT for a dinner meet-up in Yeongdeungpo-gu, Seoul: residents aged 20 to 30, proven with the KProof app. Needs the code the host shows at the table. One per person, not transferable.',
    category: 'mint',
    chainId: CHAIN_ID,
    target: JEBI_DEPLOYMENTS.meetupPass,
    abi: 'function claim(address referrer, string code)',
    args: [
      { source: 'creatorAddress', name: 'referrer' },
      { source: 'user', name: 'code', param: 'code', label: '현장 코드', unit: 'string', pattern: '[A-Z0-9]{6,12}', minLength: 6, maxLength: 12 },
    ],
    routable: false,
    label: '체크인하고 NFT 받기',
    message: '모임에 체크인합니다',
  },
  {
    id: 'jebi.whisky.buy',
    project: JEBI,
    name: 'GIWA whisky reservation',
    description: 'A demo reservation NFT for a limited whisky, 230,000 dKRW, for people aged 19 or older with a Korean mobile ID, proven with the KProof app. 10% goes to the card creator. One per person, not transferable. No whisky is sold or shipped.',
    category: 'mint',
    chainId: CHAIN_ID,
    target: JEBI_DEPLOYMENTS.whiskyPass,
    abi: 'function claim(address referrer, string code)',
    args: [
      { source: 'creatorAddress', name: 'referrer' },
      { source: 'fixed', name: 'code', value: '' },
    ],
    approvals: [{ token: JEBI_DEPLOYMENTS.demoKrw, spender: 'target', amount: DEMO_EVENTS.whisky.price }],
    routable: false,
    label: '230,000 dKRW로 예약하기',
    message: 'GIWA 위스키를 230,000 dKRW에 예약합니다',
  },

  // ---------------------------------------------------------------------------------------------
  // GIWA (official contracts)
  // ---------------------------------------------------------------------------------------------
  {
    id: 'giwa.bridge.deposit-eth',
    project: GIWA,
    name: 'Bridge ETH to GIWA',
    description: 'Move ETH from Ethereum Sepolia to the same wallet on GIWA Sepolia through the official GIWA bridge. It arrives on GIWA in about 1–3 minutes.',
    category: 'bridge',
    chainId: ETH_SEPOLIA_CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaOptimismPortal,
    abi: 'function depositTransaction(address _to, uint256 _value, uint64 _gasLimit, bool _isCreation, bytes _data) payable',
    args: [
      { source: 'account', name: '_to' },
      { source: 'user', name: '_value', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
      { source: 'fixed', name: '_gasLimit', value: 100000 },
      { source: 'fixed', name: '_isCreation', value: false },
      { source: 'fixed', name: '_data', value: '0x' },
    ],
    value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
    // L1 call; the portal credits the L2 address passed as _to, but it is not on GIWA so never routed.
    routable: false,
    label: 'Bridge to GIWA',
    message: 'Bridging {amount} ETH to GIWA Sepolia (arrives in ~1–3 minutes)',
  },
  {
    id: 'giwa.weth.wrap',
    project: GIWA,
    name: 'Wrap ETH into WETH',
    description: 'Turn ETH into WETH, the token version of ETH that most GIWA apps trade with. 1 ETH always equals 1 WETH.',
    category: 'swap',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.weth,
    abi: 'function deposit() payable',
    args: [],
    value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
    // WETH is credited to msg.sender.
    routable: false,
    label: 'Wrap ETH',
    message: 'Wrapping {amount} ETH into WETH',
  },
  {
    id: 'giwa.dojang.verify',
    project: GIWA,
    name: 'Get DOJANG verified (testnet)',
    description: 'Get a 30-day GIWA testnet DOJANG verification for your wallet by paying the 0.001 ETH faucet fee. Many GIWA apps, names and faucets require it.',
    category: 'identity',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaFaucetExtension,
    abi: 'function payAndIssueEAS() payable returns (bytes32 uid)',
    args: [],
    // fee() on chain; the contract forwards the whole msg.value, so send exactly the fee.
    value: { source: 'fixed', wei: DOJANG_VERIFY_FEE_WEI },
    // The attestation recipient is msg.sender.
    routable: false,
    label: 'Get verified',
    message: 'Getting DOJANG verified (0.001 ETH testnet fee)',
  },
  {
    id: 'giwa.upname.register',
    project: GIWA,
    name: 'Register an Upbit Web3 name',
    description: 'Register your Upbit Web3 name (UP name) on GIWA, one per wallet. Your wallet must be DOJANG verified first.',
    category: 'identity',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.upNameRegistry,
    abi: 'function register(string name)',
    args: [{
      source: 'user', name: 'name', param: 'name', label: 'Your name (a-z, 0-9, -)', unit: 'string',
      minLength: 3, maxLength: 32, pattern: '[a-z0-9-]{3,32}',
    }],
    // The name is issued to msg.sender, who must be DOJANG verified.
    routable: false,
    label: 'Register name',
    message: 'Registering the UP name {name}',
  },
  {
    id: 'giwa.faucet.test-token',
    project: GIWA,
    name: 'Claim GIWA TEST tokens',
    description: 'Claim 10 free TEST tokens from the GIWA faucet, once a day. Your wallet must be DOJANG verified first.',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaTestTokenFaucet,
    abi: 'function claim()',
    args: [],
    // Tokens go to msg.sender, who must be DOJANG verified.
    routable: false,
    label: 'Claim TEST',
    message: 'Claiming 10 TEST tokens',
  },

  // ---------------------------------------------------------------------------------------------
  // Ammora — launch tokens on bonding curves (WETH-quoted)
  // ---------------------------------------------------------------------------------------------
  {
    id: 'ammora.curve.buy',
    project: AMMORA,
    name: 'Buy an Ammora launch token',
    description: 'Buy the launch token the card creator picked on its Ammora bonding curve, paying with WETH. The card creator is set as the referrer and earns Ammora\'s referral share of the trading fee.',
    category: 'swap',
    chainId: CHAIN_ID,
    // The curve is per token, picked from a closed list (AMMORA_CURVES). The executor approves WETH
    // to it (or to the router when routed); the card metadata names target and spender.
    target: {
      source: 'creator', param: 'curve', label: 'Ammora launch curve', unit: 'address',
      options: AMMORA_CURVES.map((c) => ({ value: c.value, label: c.label, ...('retired' in c && c.retired ? { retired: true } : {}) })),
      // The server's live list of Ammora factory curves (apps/web ammora-catalog) extends these.
      optionsFrom: AMMORA_LIVE_CURVES,
    },
    abi: 'function swapExactInputWithReferral(uint256 includedAmountIn, uint256 minimumAmountOut, bool baseForQuote, bool allowPartialFill, address recipient, uint256 deadline, address referrer) returns ((uint256 amountIn, uint256 amountOut, uint256 amountLeft, uint128 nextSqrtPrice) result)',
    args: [
      { source: 'user', name: 'includedAmountIn', param: 'amount', label: 'Amount (WETH)', unit: 'ether' },
      // Quoted when the tx is built: the curve's own quoteExactInput (the function the swap itself
      // checks against) for the amount the curve receives, less 1%. A failed quote stops the build.
      {
        source: 'quoted', name: 'minimumAmountOut',
        quote: {
          abi: 'function quoteExactInput(uint256 includedAmountIn, bool baseForQuote) view returns ((uint256 amountIn, uint256 amountOut, uint256 amountLeft, uint128 nextSqrtPrice) result, uint256 fee)',
          args: [
            { source: 'user', name: 'includedAmountIn', param: 'amount', label: 'Amount (WETH)', unit: 'ether' },
            { source: 'fixed', name: 'baseForQuote', value: false },
          ],
          output: 'result.amountOut',
          outToken: { fn: 'baseToken' },
        },
      },
      { source: 'fixed', name: 'baseForQuote', value: false }, // false = spend WETH, receive the launch token
      // Near graduation, fill what is left: the curve compares the minimum with what it actually
      // fills, and the quote already prices a partial fill. Through the router the fee is charged
      // only on what the curve took, and the unfilled WETH (with its fee) comes back.
      { source: 'fixed', name: 'allowPartialFill', value: true },
      { source: 'account', name: 'recipient' },
      { source: 'deadline', name: 'deadline', seconds: 1200 },
      { source: 'creatorAddress', name: 'referrer' }, // the card creator's revenue path
    ],
    approvals: [{ token: PARTNER_ADDRESSES.weth, spender: 'target', amountParam: 'amount' }],
    // Pulls WETH from msg.sender (needs the sender's approval).
    routable: false,
    // JebiRouter routeToken: the router pulls WETH and the curve pays `recipient` (the user)
    // directly, so nothing to sweep. Every listed curve is an allowed call; proven on chain.
    tokenRoute: { tokenIn: PARTNER_ADDRESSES.weth, symbol: 'WETH', amountParam: 'amount', onlyTargets: [...AMMORA_ROUTED_CURVES] },
    label: 'Buy token',
    message: 'Buying with {amount} WETH on Ammora (card creator earns the referral fee)',
  },
  {
    id: 'ammora.swap.buy',
    project: AMMORA,
    name: 'Ammora swap: pick a launch token',
    description: 'The person running the card picks which Ammora launch token to buy from the listed curves, then pays with WETH. The card creator is set as the referrer and earns Ammora\'s referral share of the trading fee.',
    category: 'swap',
    chainId: CHAIN_ID,
    // Picked on the card from the same closed list as ammora.curve.buy (graduated curves are not
    // offered). The runner approves WETH to the router (routed) or to the picked curve.
    target: {
      source: 'user', param: 'curve', label: 'Token', unit: 'address',
      options: AMMORA_CURVES.map((c) => ({ value: c.value, label: c.label, ...('retired' in c && c.retired ? { retired: true } : {}) })),
      // The server's live list of Ammora factory curves (apps/web ammora-catalog) extends these.
      optionsFrom: AMMORA_LIVE_CURVES,
    },
    abi: 'function swapExactInputWithReferral(uint256 includedAmountIn, uint256 minimumAmountOut, bool baseForQuote, bool allowPartialFill, address recipient, uint256 deadline, address referrer) returns ((uint256 amountIn, uint256 amountOut, uint256 amountLeft, uint128 nextSqrtPrice) result)',
    args: [
      { source: 'user', name: 'includedAmountIn', param: 'amount', label: 'Amount (WETH)', unit: 'ether' },
      // Quoted on the curve the runner picked, like ammora.curve.buy (see QuoteSpec).
      {
        source: 'quoted', name: 'minimumAmountOut',
        quote: {
          abi: 'function quoteExactInput(uint256 includedAmountIn, bool baseForQuote) view returns ((uint256 amountIn, uint256 amountOut, uint256 amountLeft, uint128 nextSqrtPrice) result, uint256 fee)',
          args: [
            { source: 'user', name: 'includedAmountIn', param: 'amount', label: 'Amount (WETH)', unit: 'ether' },
            { source: 'fixed', name: 'baseForQuote', value: false },
          ],
          output: 'result.amountOut',
          outToken: { fn: 'baseToken' },
        },
      },
      { source: 'fixed', name: 'baseForQuote', value: false },
      { source: 'fixed', name: 'allowPartialFill', value: true },
      { source: 'account', name: 'recipient' },
      { source: 'deadline', name: 'deadline', seconds: 1200 },
      { source: 'creatorAddress', name: 'referrer' },
    ],
    approvals: [{ token: PARTNER_ADDRESSES.weth, spender: 'target', amountParam: 'amount' }],
    routable: false,
    // Same router calls as ammora.curve.buy (every listed curve is already allowed on JebiRouter).
    tokenRoute: { tokenIn: PARTNER_ADDRESSES.weth, symbol: 'WETH', amountParam: 'amount', onlyTargets: [...AMMORA_ROUTED_CURVES] },
    label: 'Swap',
    message: 'Buying with {amount} WETH on Ammora (card creator earns the referral fee)',
  },
  {
    id: 'ammora.tamm.buy',
    project: AMMORA,
    name: 'Buy tAMM on Ammora',
    description: 'Buy tAMM, the token Ammora Season 2 staking uses, with WETH on Ammora\'s tAMM pool. The card creator is set as the referrer and earns Ammora\'s referral share of the trading fee.',
    category: 'swap',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.ammoraTammPool,
    abi: 'function swapExactIn(address tokenIn, uint256 amountIn, uint256 minimumAmountOut, address recipient, uint256 deadline, address referrer) returns (uint256 amountOut)',
    args: [
      { source: 'fixed', name: 'tokenIn', value: PARTNER_ADDRESSES.weth }, // spend WETH, receive tAMM
      { source: 'user', name: 'amountIn', param: 'amount', label: 'Amount (WETH)', unit: 'ether' },
      { source: 'fixed', name: 'minimumAmountOut', value: '1' },
      { source: 'account', name: 'recipient' },
      { source: 'deadline', name: 'deadline', seconds: 1200 },
      { source: 'creatorAddress', name: 'referrer' }, // the card creator's revenue path
    ],
    approvals: [{ token: PARTNER_ADDRESSES.weth, spender: PARTNER_ADDRESSES.ammoraTammPool, amountParam: 'amount' }],
    // Pulls WETH from msg.sender (needs the sender's approval).
    routable: false,
    // JebiRouter routeToken: the pool pulls exactly amountIn from the router (verified source:
    // pullExact(msg.sender), no refund) and pays `recipient` (the user) directly: nothing to sweep.
    tokenRoute: { tokenIn: PARTNER_ADDRESSES.weth, symbol: 'WETH', amountParam: 'amount' },
    label: 'Buy tAMM',
    message: 'Buying tAMM with {amount} WETH on Ammora (card creator earns the referral fee)',
  },
  {
    id: 'ammora.tamm.stake',
    project: AMMORA,
    name: 'Stake tAMM on Ammora',
    description: 'Stake tAMM in Ammora\'s Season 2 staking to earn staking rewards. Your wallet must first be admitted to staking on ammora.org (Season 2 sign-up); withdrawing is done on ammora.org and unlocks after a waiting period.',
    category: 'stake',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.ammoraStaking,
    abi: 'function deposit(uint256 amount)',
    args: [{ source: 'user', name: 'amount', param: 'amount', label: 'Amount (tAMM)', unit: { decimals: 6 } }],
    approvals: [{ token: PARTNER_ADDRESSES.ammoraTamm, spender: PARTNER_ADDRESSES.ammoraStaking, amountParam: 'amount' }],
    // The stake is credited to msg.sender, and only an admitted wallet may deposit (checked on
    // chain). Through the router the router would be the staker, so it is never routed.
    routable: false,
    label: 'Stake tAMM',
    message: 'Staking {amount} tAMM on Ammora',
  },

  // ---------------------------------------------------------------------------------------------
  // SAE — launchpad paid in SAE test ETH (tETH)
  // ---------------------------------------------------------------------------------------------
  {
    id: 'sae.teth.claim',
    project: SAE,
    name: 'Claim SAE test ETH',
    description: 'Claim 0.5 free tETH, the test currency used to buy tokens on the SAE launchpad.',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.saeTestEth,
    abi: 'function claim()',
    args: [],
    routable: false,
    label: 'Claim tETH',
    message: 'Claiming 0.5 tETH',
  },
  {
    id: 'sae.launchpad.buy',
    project: SAE,
    name: 'Buy an SAE launchpad token',
    description: 'Buy the SAE launchpad token the card creator picked, paying with SAE test ETH (tETH). No approval needed.',
    category: 'swap',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.saeLaunchpad,
    abi: 'function buy(address token, uint256 amountIn, uint256 minTokensOut) payable',
    args: [
      { source: 'creator', name: 'token', param: 'token', label: 'SAE token address', unit: 'address' },
      { source: 'user', name: 'amountIn', param: 'amount', label: 'Amount (tETH)', unit: 'ether' },
      // Quoted when the tx is built from the launchpad's quoteBuy (selector 0x0d7a94f6, read from the
      // unverified bytecode and proven against buy() by simulation), less 1%.
      {
        source: 'quoted', name: 'minTokensOut',
        quote: {
          abi: 'function quoteBuy(address token, uint256 amountIn) view returns (uint256 tokensOut)',
          args: [
            { source: 'creator', name: 'token', param: 'token', label: 'SAE token address', unit: 'address' },
            { source: 'user', name: 'amountIn', param: 'amount', label: 'Amount (tETH)', unit: 'ether' },
          ],
          output: 'tokensOut',
          outToken: { param: 'token' },
        },
      },
    ],
    // Pays with the sender's tETH (pulled by the launchpad); no ETH value.
    routable: false,
    // JebiRouter routeToken: the launchpad pulls tETH from the router WITHOUT an allowance and pays
    // the bought token to the router (msg.sender), which sweeps it to the user. tETH is therefore
    // the launchpad's watched token on the router (audit V2-02). Proven by a live smoke tx.
    tokenRoute: { tokenIn: PARTNER_ADDRESSES.saeTestEth, symbol: 'tETH', amountParam: 'amount', sweep: [{ param: 'token' }], pullsWithoutAllowance: true },
    label: 'Buy token',
    message: 'Buying with {amount} tETH on SAE',
  },

  // ---------------------------------------------------------------------------------------------
  // Giwater Finance — Earn vaults (ERC-4626)
  // ---------------------------------------------------------------------------------------------
  {
    id: 'giwater.earn.deposit',
    project: GIWATER,
    name: 'Deposit USDC into Giwater Earn',
    description: 'Put test USDC into the Giwater Earn vault and receive earnUSD shares that grow with the vault\'s yield.',
    category: 'stake',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaterEarnUsd,
    abi: 'function deposit(uint256 assets, address receiver) returns (uint256 shares)',
    args: [
      { source: 'user', name: 'assets', param: 'amount', label: 'Amount (USDC)', unit: { decimals: 6 } },
      { source: 'account', name: 'receiver' },
    ],
    approvals: [{ token: PARTNER_ADDRESSES.giwaterMockUsdc, spender: PARTNER_ADDRESSES.giwaterEarnUsd, amountParam: 'amount' }],
    // Pulls USDC from msg.sender.
    routable: false,
    // JebiRouter routeToken: the router pulls USDC and the vault mints shares to `receiver` (the
    // user). Only `deposit` is an allowed call on the vault: never redeem/withdraw (audit V2-01).
    tokenRoute: { tokenIn: PARTNER_ADDRESSES.giwaterMockUsdc, symbol: 'USDC', amountParam: 'amount' },
    label: 'Deposit',
    message: 'Depositing {amount} USDC into Giwater Earn',
  },
  // Sentora USD and Yuzu Syrup (test.giwater.finance/earn): the same ERC-4626 vault as earnUSD on
  // the same USDC, so the same block shape, approvals and token route. Only `deposit` is allowed
  // on each vault (audit V2-01).
  {
    id: 'giwater.sentusd.deposit',
    project: GIWATER,
    name: 'Deposit USDC into Sentora USD',
    description: 'Put test USDC into Giwater\'s Sentora USD vault and receive sentUSD shares that grow with the vault\'s yield.',
    category: 'stake',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaterSentUsd,
    abi: 'function deposit(uint256 assets, address receiver) returns (uint256 shares)',
    args: [
      { source: 'user', name: 'assets', param: 'amount', label: 'Amount (USDC)', unit: { decimals: 6 } },
      { source: 'account', name: 'receiver' },
    ],
    approvals: [{ token: PARTNER_ADDRESSES.giwaterMockUsdc, spender: PARTNER_ADDRESSES.giwaterSentUsd, amountParam: 'amount' }],
    routable: false,
    tokenRoute: { tokenIn: PARTNER_ADDRESSES.giwaterMockUsdc, symbol: 'USDC', amountParam: 'amount' },
    label: 'Deposit',
    message: 'Depositing {amount} USDC into Sentora USD',
  },
  {
    id: 'giwater.yzsyrup.deposit',
    project: GIWATER,
    name: 'Deposit USDC into Yuzu Syrup',
    description: 'Put test USDC into Giwater\'s Yuzu Syrup vault and receive yzSyrup shares that grow with the vault\'s yield.',
    category: 'stake',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaterYzSyrup,
    abi: 'function deposit(uint256 assets, address receiver) returns (uint256 shares)',
    args: [
      { source: 'user', name: 'assets', param: 'amount', label: 'Amount (USDC)', unit: { decimals: 6 } },
      { source: 'account', name: 'receiver' },
    ],
    approvals: [{ token: PARTNER_ADDRESSES.giwaterMockUsdc, spender: PARTNER_ADDRESSES.giwaterYzSyrup, amountParam: 'amount' }],
    routable: false,
    tokenRoute: { tokenIn: PARTNER_ADDRESSES.giwaterMockUsdc, symbol: 'USDC', amountParam: 'amount' },
    label: 'Deposit',
    message: 'Depositing {amount} USDC into Yuzu Syrup',
  },

  // ---------------------------------------------------------------------------------------------
  // Giwater Finance — swap (PancakeSwap Infinity CL through its Universal Router)
  // ---------------------------------------------------------------------------------------------
  // `execute` is a generic entry point, so the whole program is fixed here and checked again when
  // points are claimed (apps/web/src/lib/points.ts): command INFINITY_SWAP with the actions
  //   SETTLE(native, CONTRACT_BALANCE, payerIsUser=false) — pay with exactly the ETH that reached
  //     the Universal Router (msg.value, or what JebiRouter.route forwarded after its commission);
  //   CL_SWAP_EXACT_IN_SINGLE(the picked pool, zeroForOne, amountIn=0 = the open delta, quoted minimum);
  //   TAKE(token, recipient = the runner, amount=0 = the open delta).
  // It never reads msg.sender, so it is routable. Proven with eth_simulateV1, direct and routed.
  {
    id: 'giwater.swap.eth-buy',
    project: GIWATER,
    name: 'Buy tokens with ETH on Giwater',
    description: 'Swap ETH for the token the card creator picked (USDC, tAMM, AAPL or BTC) on Giwater\'s ETH pools. The tokens go straight to your wallet, with a minimum quoted when the transaction is built.',
    category: 'swap',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaterUniversalRouter,
    abi: 'function execute(bytes commands, bytes[] inputs, uint256 deadline) payable',
    args: [
      { source: 'fixed', name: 'commands', value: GIWATER_ETH_BUY_PROGRAM.commands },
      {
        source: 'array', name: 'inputs', items: [{
          source: 'encoded', types: 'bytes actions, bytes[] params', args: [
            { source: 'fixed', name: 'steps', value: GIWATER_ETH_BUY_PROGRAM.actions }, // the Infinity actions; named for the card's messages
            {
              source: 'array', name: 'params', items: [
                {
                  source: 'encoded', name: 'settle', types: 'address currency, uint256 amount, bool payerIsUser', args: [
                    { source: 'fixed', name: 'currency', value: ZERO_ADDRESS },
                    { source: 'fixed', name: 'amount', value: INFINITY_CONTRACT_BALANCE },
                    { source: 'fixed', name: 'payerIsUser', value: false },
                  ],
                },
                {
                  source: 'encoded', name: 'swap',
                  types: `(${INFINITY_POOL_KEY_TYPE} poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData) params`,
                  args: [{
                    source: 'tuple', name: 'params', components: [
                      GIWATER_POOL_KEY,
                      { source: 'fixed', name: 'zeroForOne', value: true }, // ETH in, token out
                      { source: 'fixed', name: 'amountIn', value: '0' }, // 0 = the settled open delta
                      // Quoted when the tx is built: CLQuoter (nonpayable, only ever eth_called) for
                      // the ETH the Universal Router actually receives (net of the commission when
                      // routed), less 1%. A failed quote stops the build.
                      {
                        source: 'quoted', name: 'amountOutMinimum',
                        quote: {
                          to: PARTNER_ADDRESSES.giwaterClQuoter,
                          simulated: true,
                          abi: `function quoteExactInputSingle((${INFINITY_POOL_KEY_TYPE} poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)`,
                          args: [{
                            source: 'tuple', name: 'params', components: [
                              GIWATER_POOL_KEY,
                              { source: 'fixed', name: 'zeroForOne', value: true },
                              { source: 'user', name: 'exactAmount', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
                              { source: 'fixed', name: 'hookData', value: '0x' },
                            ],
                          }],
                          output: 'amountOut',
                          outToken: { param: 'token' },
                        },
                      },
                      { source: 'fixed', name: 'hookData', value: '0x' },
                    ],
                  }],
                },
                {
                  source: 'encoded', name: 'take', types: 'address currency, address recipient, uint256 amount', args: [
                    { ...GIWATER_POOL_TOKEN, options: [...GIWATER_POOL_TOKEN.options], name: 'currency' },
                    { source: 'account', name: 'recipient' },
                    { source: 'fixed', name: 'amount', value: '0' }, // 0 = all of the open delta
                  ],
                },
              ],
            },
          ],
        }],
      },
      { source: 'deadline', name: 'deadline', seconds: 1200 },
    ],
    value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
    // The program spends only the ETH that reached the Universal Router and pays an explicit
    // recipient: JebiRouter.route may forward it (commission taken, the rest forwarded).
    routable: true,
    label: 'Buy',
    message: 'Buying with {amount} ETH on Giwater',
  },

  // ---------------------------------------------------------------------------------------------
  // Quadrix Finance — qDUO basket vault (testnet mocks: mBTC + mWC)
  // ---------------------------------------------------------------------------------------------
  {
    id: 'quadrix.qduo.faucet',
    project: QUADRIX,
    name: 'Get the qDUO test basket',
    description: 'Get free test mBTC and mWC, the two assets in Quadrix\'s qDUO index basket.',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.quadrixQduoFaucet,
    abi: 'function faucetAll()',
    args: [],
    routable: false,
    label: 'Get test assets',
    message: 'Getting the qDUO test basket (mBTC + mWC)',
  },
  {
    id: 'quadrix.qduo.create',
    project: QUADRIX,
    name: 'Join the qDUO index',
    description: 'Deposit one faucet-sized basket of mBTC and mWC into Quadrix qDUO and receive about 2,000 qDUO index shares (a 0.1% creation fee applies).',
    category: 'stake',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.quadrixQduoVault,
    abi: 'function create(uint256[] amounts, address receiver) returns (uint256 shares)',
    args: [
      {
        source: 'array', name: 'amounts', items: [
          { source: 'fixed', value: QDUO_BASKET.mBTC },
          { source: 'fixed', value: QDUO_BASKET.mWC },
        ],
      },
      { source: 'account', name: 'receiver' },
    ],
    approvals: [
      { token: PARTNER_ADDRESSES.quadrixMockBtc, spender: PARTNER_ADDRESSES.quadrixQduoVault, amount: QDUO_BASKET.mBTC },
      { token: PARTNER_ADDRESSES.quadrixMockWc, spender: PARTNER_ADDRESSES.quadrixQduoVault, amount: QDUO_BASKET.mWC },
    ],
    // Pulls both assets from msg.sender.
    routable: false,
    label: 'Join qDUO',
    message: 'Depositing one mBTC + mWC basket into qDUO',
  },
  {
    id: 'quadrix.qduo.redeem',
    project: QUADRIX,
    name: 'Cash out qDUO shares',
    description: 'Return qDUO index shares and get your share of the basket\'s mBTC and mWC back, with no fee.',
    category: 'stake',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.quadrixQduoVault,
    abi: 'function redeem(uint256 shares, address receiver) returns (uint256[])',
    args: [
      { source: 'user', name: 'shares', param: 'shares', label: 'qDUO shares to cash out', unit: 'ether' },
      { source: 'account', name: 'receiver' },
    ],
    // Burns msg.sender's shares.
    routable: false,
    label: 'Cash out',
    message: 'Cashing out {shares} qDUO',
  },

  // ---------------------------------------------------------------------------------------------
  // Pabal — agent tokens on PUSD bonding curves, and Pabal Race
  // ---------------------------------------------------------------------------------------------
  {
    id: 'pabal.pusd.claim',
    project: PABAL,
    name: 'Claim free PUSD from the Pabal faucet',
    description: 'Claim free PUSD, the test dollar Pabal agent tokens trade in, from the Pabal faucet. Each wallet can claim once every 24 hours.',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.pabalPusd,
    abi: 'function claim()',
    args: [],
    // PUSD is minted to msg.sender; the 24-hour cooldown is per caller.
    routable: false,
    label: 'Claim PUSD',
    message: 'Claiming PUSD from the Pabal faucet',
  },
  ...PABAL_AGENTS.map(pabalAgentBuy),
  {
    id: 'pabalrace.horse.enter',
    project: PABAL,
    name: 'Enter a horse in Pabal Race',
    description: 'Name your horse and enter it in Pabal Race, where every spur moves it in the current ten-minute race. One horse per wallet; the name is 1–20 bytes (a Korean character takes 3).',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.pabalRace,
    abi: 'function enter(string name, uint8 coat)',
    args: [
      // The contract checks 1 <= bytes(name).length <= 20.
      { source: 'user', name: 'name', param: 'name', label: 'Horse name (up to 20 bytes)', unit: 'string', minLength: 1, maxLength: 20, maxBytes: 20 },
      {
        source: 'creator', name: 'coat', param: 'coat', label: 'Coat', unit: 'raw', allowZero: true,
        options: PABAL_RACE_COATS.map((c) => ({ ...c })),
      },
    ],
    // The horse belongs to msg.sender.
    routable: false,
    label: 'Enter race',
    message: 'Entering {name} in Pabal Race',
  },
  {
    id: 'pabalrace.horse.spur',
    project: PABAL,
    name: 'Spur your horse in Pabal Race',
    description: 'Spur your Pabal Race horse to move it in the current ten-minute race. Your wallet must have entered a horse first.',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.pabalRace,
    abi: 'function spur()',
    args: [],
    // Moves msg.sender's horse; reverts NoHorse for a wallet without one.
    routable: false,
    label: 'Spur',
    message: 'Spurring your horse in Pabal Race',
  },

  // ---------------------------------------------------------------------------------------------
  // giwa.eco projects — found from the giwa.eco project list, contracts source-verified on the
  // explorer and checked by live txs or simulation. `verified: false` until a curator vets them.
  // ---------------------------------------------------------------------------------------------

  // Giwater Finance — gacha
  {
    id: 'giwater.gacha.open',
    project: GIWATER,
    name: 'Open a Giwater gacha pack',
    description: 'Pay 50 test USDC to open one Basic pack and get a random Giwa Gacha Card NFT. The USDC goes to the Giwater treasury.',
    category: 'mint',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaterGacha,
    abi: 'function openPack(uint8 packId, uint8 quantity)',
    args: [
      { source: 'fixed', name: 'packId', value: 0 }, // Basic pack (packPrice(0) = 50 USDC)
      { source: 'fixed', name: 'quantity', value: 1 },
    ],
    approvals: [{ token: PARTNER_ADDRESSES.giwaterMockUsdc, spender: PARTNER_ADDRESSES.giwaterGacha, amount: GIWATER_GACHA_PACK0_PRICE }],
    // Pulls USDC from msg.sender and mints the card to msg.sender.
    routable: false,
    label: 'Open pack',
    message: 'Opening a Giwater gacha pack (50 USDC)',
  },

  // Giwa Signals — points, a soulbound passport and a test lending desk
  {
    id: 'giwa-signals.checkin.check-in',
    project: GIWA_SIGNALS,
    name: 'Daily Giwa Signals check-in',
    description: 'Check in on Giwa Signals for today (once per wallet per UTC day). The app credits Signal Points from the check-in.',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaSignalsCheckIn,
    abi: 'function checkIn() returns (uint256 day)',
    args: [],
    // The check-in is recorded for msg.sender.
    routable: false,
    label: 'Check in',
    message: 'Checking in on Giwa Signals',
  },
  {
    id: 'giwa-signals.passport.claim',
    project: GIWA_SIGNALS,
    name: 'Claim a Giwa Signals passport',
    description: 'Claim your free, soulbound Giwa Signals passport NFT. One per wallet; its token ID is your Signal ID.',
    category: 'identity',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaSignalsPassport,
    abi: 'function claimPassport() returns (uint256 passportId)',
    args: [],
    // The passport is minted to msg.sender.
    routable: false,
    label: 'Claim passport',
    message: 'Claiming a Giwa Signals passport',
  },
  {
    id: 'giwa-signals.lend.borrow',
    project: GIWA_SIGNALS,
    name: 'Borrow against a Giwa Signals passport',
    description: 'Deposit your Giwa Signals passport and borrow 100 GSTEST test tokens, with no interest or deadline. Needs a passport first; one open loan per wallet.',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.giwaSignalsLend,
    abi: 'function deposit() returns (uint256 passportId)',
    args: [],
    // Reads msg.sender's passport and lends to msg.sender.
    routable: false,
    label: 'Borrow',
    message: 'Borrowing 100 GSTEST against your passport',
  },

  // Naru — Naruswap (Uniswap V2 style) on the official WETH
  {
    id: 'naru.swap.eth-for-token',
    project: NARU,
    name: 'Swap ETH for a token on Naruswap',
    description: 'Swap ETH for the token the card creator picked, through the Naruswap WETH pool. The token goes straight to your wallet.',
    category: 'swap',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.naruRouter,
    abi: 'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    args: [
      { source: 'fixed', name: 'amountOutMin', value: '1' },
      {
        source: 'array', name: 'path', items: [
          { source: 'fixed', value: PARTNER_ADDRESSES.weth },
          { source: 'creator', param: 'token', label: 'Token to buy (needs a WETH pool on Naruswap)', unit: 'address' },
        ],
      },
      { source: 'account', name: 'to' },
      { source: 'deadline', name: 'deadline', seconds: 1200 },
    ],
    value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
    // The output goes to the explicit `to`; msg.value is spent in full.
    // Routable, but kept direct until the admin allows it on JebiRouter (configure).
    routable: false,
    label: 'Swap',
    message: 'Swapping {amount} ETH on Naruswap',
  },

  // Joseon.fun — meme launches on a bonding curve, then a Uniswap v4 pool
  {
    id: 'joseon-fun.launch.buy',
    project: JOSEON_FUN,
    name: 'Buy a Joseon.fun token',
    description: 'Buy the Joseon.fun launch token the card creator picked with ETH, on its bonding curve or in its pool after graduation. Unspent ETH comes back. Some launches only let DOJANG-verified wallets receive the token.',
    category: 'swap',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.joseonTradeRouter,
    abi: 'function buy(address token, uint256 minTokensOut, uint256 deadline) payable returns (uint256 tokensOut)',
    args: [
      { source: 'creator', name: 'token', param: 'token', label: 'Joseon.fun token address', unit: 'address' },
      { source: 'fixed', name: 'minTokensOut', value: '1' },
      { source: 'deadline', name: 'deadline', seconds: 1200 },
    ],
    value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
    // Tokens and any refund go to msg.sender.
    routable: false,
    label: 'Buy token',
    message: 'Buying with {amount} ETH on Joseon.fun',
  },

  // Homos — DEX test tokens
  {
    id: 'homos.musdc.claim',
    project: HOMOS,
    name: 'Claim Homos test USDC',
    description: 'Claim 10,000 free mUSDC, the test dollar used on the Homos DEX. Once a day per wallet.',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.homosMockUsdc,
    abi: 'function claimFor(address recipient) returns (uint256 amount)',
    args: [{ source: 'account', name: 'recipient' }],
    // claimFor mints to the explicit recipient and keys the cooldown on it, not on msg.sender.
    // Routable, but kept direct until the admin allows it on JebiRouter (configure).
    routable: false,
    label: 'Claim mUSDC',
    message: 'Claiming 10,000 mUSDC',
  },

  // Flizy — Uniswap V2 style DEX behind Flizy's fee router (0.3% fee to Flizy)
  {
    id: 'flizy.swap.eth-for-token',
    project: FLIZY,
    name: 'Swap ETH for a Flizy token',
    description: 'Swap ETH for the Flizy token the card creator picked. Flizy keeps a 0.3% fee; the token goes straight to your wallet.',
    category: 'swap',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.flizyFeeRouter,
    abi: 'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    args: [
      { source: 'fixed', name: 'amountOutMin', value: '1' },
      {
        source: 'array', name: 'path', items: [
          { source: 'fixed', value: PARTNER_ADDRESSES.flizyWeth }, // Flizy's own WETH9, the router's WETH()
          {
            source: 'creator', param: 'token', label: 'Token to buy', unit: 'address',
            options: FLIZY_SWAP_TOKENS.map((t) => ({ value: t.value, label: t.label })),
          },
        ],
      },
      { source: 'account', name: 'to' },
      { source: 'deadline', name: 'deadline', seconds: 1200 },
    ],
    value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
    // The output goes to the explicit `to`; msg.value is spent in full (fee + swap).
    // Routable, but kept direct until the admin allows it on JebiRouter (configure).
    routable: false,
    label: 'Swap',
    message: 'Swapping {amount} ETH on Flizy',
  },

  // Custos Finance — Reality Launchpad (ETH bonding curves)
  {
    id: 'custos-finance.launch.buy',
    project: CUSTOS,
    name: 'Buy a Custos Reality Launchpad token',
    description: 'Buy the token of the Custos Reality Launchpad launch the card creator picked, paying with ETH.',
    category: 'swap',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.custosLaunchpad,
    abi: 'function buy(uint256 id, uint256 minOut) payable returns (uint256 out)',
    args: [
      { source: 'creator', name: 'id', param: 'launchId', label: 'Custos launch ID', unit: 'raw' },
      { source: 'fixed', name: 'minOut', value: '1' },
    ],
    value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
    // Tokens go to msg.sender.
    routable: false,
    label: 'Buy token',
    message: 'Buying launch #{launchId} with {amount} ETH on Custos',
  },

  // IEUM — jeonse escrow demo with mock KRW
  {
    id: 'ieum.mkrw.faucet',
    project: IEUM,
    name: 'Get IEUM test KRW',
    description: 'Get 10,000,000 free mKRW, the mock Korean won used across the IEUM demo.',
    category: 'other',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.ieumMockKrw,
    abi: 'function faucet()',
    args: [],
    // Minted to msg.sender.
    routable: false,
    label: 'Get mKRW',
    message: 'Getting 10,000,000 mKRW',
  },
  {
    id: 'ieum.earn.supply',
    project: IEUM,
    name: 'Supply mKRW to IEUM Earn',
    description: 'Lend mKRW to the IEUM Earn pool and earn interest from borrowers and jeonse bridge loans. Withdraw any time liquidity allows.',
    category: 'stake',
    chainId: CHAIN_ID,
    target: PARTNER_ADDRESSES.ieumEarn,
    abi: 'function supply(uint256 amount)',
    args: [{ source: 'user', name: 'amount', param: 'amount', label: 'Amount (mKRW)', unit: 'ether' }],
    approvals: [{ token: PARTNER_ADDRESSES.ieumMockKrw, spender: PARTNER_ADDRESSES.ieumEarn, amountParam: 'amount' }],
    // Pulls mKRW from msg.sender and credits msg.sender's shares.
    routable: false,
    label: 'Supply',
    message: 'Supplying {amount} mKRW to IEUM Earn',
  },

  // ---------------------------------------------------------------------------------------------
  // EXAMPLE ONLY — NOT LIVE. A struct-arg, swap-style partner block, to show the format.
  // Addresses are placeholders; replace them with researched ones and uncomment to publish.
  // (packages/core/test/blocks.test.ts exercises this exact shape with a made-up ABI.)
  // ---------------------------------------------------------------------------------------------
  // {
  //   id: 'exampledex.swap.eth-for-token',
  //   project: { id: 'exampledex', name: 'ExampleDEX', url: 'https://exampledex.invalid', verified: false },
  //   name: 'Swap ETH for a token',
  //   description: 'Swap an exact amount of ETH for the token chosen by the card creator.',
  //   category: 'swap',
  //   chainId: 91342,
  //   target: '0x000000000000000000000000000000000000dEaD',       // the DEX router
  //   abi: 'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
  //   args: [{
  //     source: 'tuple', name: 'params', components: [
  //       { source: 'fixed', name: 'tokenIn', value: '0x4200000000000000000000000000000000000006' }, // WETH
  //       { source: 'creator', name: 'tokenOut', param: 'tokenOut', label: 'Token to buy' },
  //       { source: 'fixed', name: 'fee', value: 3000 },
  //       { source: 'account', name: 'recipient' },
  //       { source: 'deadline', name: 'deadline', seconds: 1200 },
  //       { source: 'user', name: 'amountIn', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
  //       { source: 'fixed', name: 'amountOutMinimum', value: '0' },
  //       { source: 'fixed', name: 'sqrtPriceLimitX96', value: '0' },
  //     ],
  //   }],
  //   value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
  //   routable: true,          // recipient is an explicit arg, so msg.sender does not matter
  //   label: 'Swap',
  //   message: 'Swapping {amount} ETH',
  // },
];

/** Symbols of the ERC-20s the seed blocks approve or route (for "what you approve" lines). */
export const KNOWN_TOKEN_SYMBOLS: Readonly<Record<string, string>> = {
  [PARTNER_ADDRESSES.weth.toLowerCase()]: 'WETH',
  [PARTNER_ADDRESSES.saeTestEth.toLowerCase()]: 'tETH',
  [PARTNER_ADDRESSES.giwaterMockUsdc.toLowerCase()]: 'USDC',
  [PARTNER_ADDRESSES.quadrixMockBtc.toLowerCase()]: 'mBTC',
  [PARTNER_ADDRESSES.quadrixMockWc.toLowerCase()]: 'mWC',
  [PARTNER_ADDRESSES.ammoraTamm.toLowerCase()]: 'tAMM',
  [PARTNER_ADDRESSES.giwaterMockAapl.toLowerCase()]: 'AAPL',
  [PARTNER_ADDRESSES.giwaterMockBtc.toLowerCase()]: 'BTC',
  [PARTNER_ADDRESSES.pabalPusd.toLowerCase()]: 'PUSD',
  [PARTNER_ADDRESSES.ieumMockKrw.toLowerCase()]: 'mKRW',
  [JEBI_DEPLOYMENTS.demoKrw.toLowerCase()]: 'dKRW',
  ...Object.fromEntries(PABAL_AGENTS.map((a) => [a.token.toLowerCase(), a.symbol])),
};

/** Decimals of the tokens the seed blocks buy (read on chain at listing), for amounts on the card. */
export const KNOWN_TOKEN_DECIMALS: Readonly<Record<string, number>> = Object.fromEntries([
  ...GIWATER_ETH_POOLS.map((p) => [p.token.toLowerCase(), p.decimals] as const),
  [PARTNER_ADDRESSES.pabalPusd.toLowerCase(), 18] as const,
  [JEBI_DEPLOYMENTS.demoKrw.toLowerCase(), 18] as const,
  ...PABAL_AGENTS.map((a) => [a.token.toLowerCase(), a.decimals] as const),
]);
