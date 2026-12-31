import { describe, it, expect } from 'vitest';
import { decodeFunctionData, encodeFunctionData, parseAbi, parseEther, parseUnits, toFunctionSelector } from 'viem';
import {
  validateBlockDef, blockCreatorParams, blockUserParams, buildBlockTx, buildBlockApprovals,
  creatorParamProblems, resolveCreatorParams, renderBlockMessage, blockTarget, BlockError, type BlockDef,
} from '../src/blocks';
import { blockRegistry, createBlockRegistry, resolveChainCard, toBlockInfo } from '../src/registry';
import {
  SEED_BLOCKS, JEBI_NFT_ADDRESS, JEBI_NAMES_ADDRESS, PARTNER_ADDRESSES, ETH_SEPOLIA_CHAIN_ID, DOJANG_VERIFY_FEE_WEI, QDUO_BASKET, AMMORA_CURVES,
} from '../src/blocks.seed';
import { buildMintTx, buildRegisterNameTx, buildStampTx } from '../src/builders';

const A = '0x1111111111111111111111111111111111111111' as const;
const B = '0x2222222222222222222222222222222222222222' as const;
const C = '0x3333333333333333333333333333333333333333' as const;
const SCHEMA = ('0x' + '5'.repeat(64)) as `0x${string}`;
const NOW = 1_700_000_000n;

const ctx = (over: Partial<Parameters<typeof buildBlockTx>[1]> = {}) => ({
  creatorParams: {}, userParams: {}, account: A, creator: B, now: NOW, ...over,
});

// A made-up DEX with a struct arg, an array arg and a deadline — the format the seed's
// commented example uses.
const SWAP_SIG = 'function swapExact((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 minOut) p, address[] hops, address referrer) payable returns (uint256)';
const swapBlock: BlockDef = {
  id: 'fakedex.swap.exact',
  project: { id: 'fakedex', name: 'FakeDEX', verified: false },
  name: 'Swap on FakeDEX',
  description: 'Made-up swap for tests',
  category: 'swap',
  chainId: 91342,
  target: C,
  abi: SWAP_SIG,
  args: [
    {
      source: 'tuple', name: 'p', components: [
        { source: 'fixed', value: '0x4200000000000000000000000000000000000006' },
        { source: 'creator', param: 'tokenOut', label: 'Token to buy' },
        { source: 'fixed', value: 3000 },
        { source: 'account' },
        { source: 'deadline', seconds: 600 },
        { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
        { source: 'user', param: 'minOut', label: 'Minimum out', unit: { decimals: 6 }, default: '0', allowZero: true },
      ],
    },
    { source: 'array', items: [{ source: 'fixed', value: A }, { source: 'creator', param: 'tokenOut', label: 'Token to buy' }] },
    { source: 'creatorAddress' },
  ],
  value: { source: 'user', param: 'amount', label: 'Amount (ETH)', unit: 'ether' },
  routable: true,
  label: 'Swap',
  message: 'Swapping {amount} ETH for {tokenOut}',
};

describe('seed registry', () => {
  it('every seed block validates and ids are unique', () => {
    for (const b of SEED_BLOCKS) expect(() => validateBlockDef(b), b.id).not.toThrow();
    expect(blockRegistry.blocks.map((b) => b.id)).toEqual([
      'jebi.eth.transfer', 'jebi.nft.mint', 'jebi.eas.stamp', 'jebi.names.claim', 'jebi.ticket.claim',
      'jebi.dkrw.buy', 'jebi.dkrw.airdrop', 'jebi.crew.check-in', 'jebi.meetup.check-in', 'jebi.whisky.buy',
      'giwa.bridge.deposit-eth', 'giwa.weth.wrap', 'giwa.dojang.verify', 'giwa.upname.register', 'giwa.faucet.test-token',
      'ammora.curve.buy', 'ammora.swap.buy', 'ammora.tamm.buy', 'ammora.tamm.stake', 'sae.teth.claim', 'sae.launchpad.buy', 'giwater.earn.deposit', 'giwater.sentusd.deposit', 'giwater.yzsyrup.deposit',
      'giwater.swap.eth-buy',
      'quadrix.qduo.faucet', 'quadrix.qduo.create', 'quadrix.qduo.redeem',
      'pabal.pusd.claim', 'pabal.agent.buy-ibn', 'pabal.agent.buy-hblmp', 'pabalrace.horse.enter', 'pabalrace.horse.spur',
      'giwater.gacha.open',
      'giwa-signals.checkin.check-in', 'giwa-signals.passport.claim', 'giwa-signals.lend.borrow',
      'naru.swap.eth-for-token', 'joseon-fun.launch.buy', 'homos.musdc.claim', 'flizy.swap.eth-for-token',
      'custos-finance.launch.buy', 'ieum.mkrw.faucet', 'ieum.earn.supply',
    ]);
    // The giwa.eco projects are listed unverified until curators vet them.
    const verifiedProjects = [...new Set(blockRegistry.blocks.filter((b) => b.project.verified).map((b) => b.project.id))];
    expect(verifiedProjects).toEqual(['jebi', 'giwa', 'ammora', 'sae', 'giwater', 'quadrix']);
    const unverifiedProjects = [...new Set(blockRegistry.blocks.filter((b) => !b.project.verified).map((b) => b.project.id))];
    expect(unverifiedProjects).toEqual(['pabal', 'giwa-signals', 'naru', 'joseon-fun', 'homos', 'flizy', 'custos-finance', 'ieum']);
  });
  it('routability: JEBI transfer and mint, and the Giwater ETH buy (explicit recipient, spends only what reaches it)', () => {
    const routable = blockRegistry.blocks.filter((b) => b.routable).map((b) => b.id);
    expect(routable).toEqual(['jebi.eth.transfer', 'jebi.nft.mint', 'giwater.swap.eth-buy']);
  });
  it('rejects duplicate ids', () => {
    expect(() => createBlockRegistry([SEED_BLOCKS[0], SEED_BLOCKS[0]])).toThrow('duplicate block id');
  });
  it('search filters by text, category and project', () => {
    expect(blockRegistry.search({ q: 'gourd' }).map((b) => b.id)).toEqual(['jebi.nft.mint']);
    expect(blockRegistry.search({ q: 'NAME jebi' }).map((b) => b.id)).toEqual(['jebi.names.claim']);
    expect(blockRegistry.search({ category: 'attest' }).map((b) => b.id)).toEqual(['jebi.eas.stamp']);
    expect(blockRegistry.search({ project: 'JEBI' })).toHaveLength(10);
    expect(blockRegistry.search({ project: 'nope' })).toHaveLength(0);
  });
  it('toBlockInfo attaches the derived forms', () => {
    const info = toBlockInfo(blockRegistry.get('jebi.eth.transfer')!);
    expect(info.creatorParams.map((f) => f.name)).toEqual(['recipient']);
    expect(info.userParams.map((f) => [f.name, f.kind, f.decimals])).toEqual([['amount', 'amount', 18]]);
  });
});

describe('seed blocks build the same tx as the legacy builders', () => {
  it('ETH transfer: plain send, value from user amount', () => {
    const tx = buildBlockTx(blockRegistry.get('jebi.eth.transfer')!, ctx({ creatorParams: { recipient: C }, userParams: { amount: '0.5' } }));
    expect(tx).toEqual({ to: C, data: '0x', value: parseEther('0.5').toString(), chainId: 91342 });
  });
  it('mint: identical calldata to buildMintTx', () => {
    const tx = buildBlockTx(blockRegistry.get('jebi.nft.mint')!, ctx());
    expect(tx).toEqual(buildMintTx({ nftContract: JEBI_NFT_ADDRESS, account: A }));
  });
  it('stamp: delegates to buildStampTx', () => {
    const tx = buildBlockTx(blockRegistry.get('jebi.eas.stamp')!, ctx({ creatorParams: { eventId: 'demo' }, builtin: { stampSchemaUid: SCHEMA } }));
    expect(tx).toEqual(buildStampTx({ schemaUid: SCHEMA, eventId: 'demo', account: A, stampedAt: NOW }));
  });
  it('stamp: refuses without a schema', () => {
    expect(() => buildBlockTx(blockRegistry.get('jebi.eas.stamp')!, ctx({ creatorParams: { eventId: 'demo' } }))).toThrow('stamp schema');
  });
  it('name: delegates to buildRegisterNameTx; no attestation needed (JebiNames reads Dojang on chain)', () => {
    const block = blockRegistry.get('jebi.names.claim')!;
    const tx = buildBlockTx(block, ctx({ userParams: { name: 'jebi-dev' } }));
    expect(tx).toEqual(buildRegisterNameTx({ registrar: JEBI_NAMES_ADDRESS, name: 'jebi-dev' }));
    expect(() => buildBlockTx(block, ctx({ userParams: { name: 'BAD_NAME' } })))
      .toThrow('Your name: use lowercase letters, numbers and hyphens, 3–32 characters, not starting or ending with a hyphen.');
  });
});

describe('input validation', () => {
  const transfer = () => blockRegistry.get('jebi.eth.transfer')!;
  const build = (userParams: Record<string, unknown>, creatorParams: Record<string, unknown> = { recipient: C }) =>
    buildBlockTx(transfer(), ctx({ creatorParams, userParams }));

  it('amounts: rejects malformed, zero, negative, too many decimals', () => {
    expect(() => build({ amount: 'abc' })).toThrow('invalid amount: abc');
    expect(() => build({ amount: '-1' })).toThrow('invalid amount');
    expect(() => build({ amount: '0' })).toThrow('amount must be positive');
    expect(() => build({ amount: '1.' })).toThrow('invalid amount');
    expect(() => build({ amount: '0.' + '1'.repeat(19) })).toThrow('at most 18 decimal places');
    expect(() => build({})).toThrow('missing amount (Amount (ETH))');
  });
  it('addresses: rejects malformed recipient', () => {
    expect(() => build({ amount: '1' }, { recipient: '0x123' })).toThrow('invalid recipient address: 0x123');
    expect(() => build({ amount: '1' }, {})).toThrow('missing recipient');
  });
  it('rejects a bad account or creator', () => {
    expect(() => buildBlockTx(blockRegistry.get('jebi.nft.mint')!, ctx({ account: 'nope' }))).toThrow('invalid account address');
    expect(() => buildBlockTx(blockRegistry.get('jebi.nft.mint')!, ctx({ creator: 'nope' }))).toThrow('invalid creator address');
  });
  it('string length bounds and pattern', () => {
    const stamp = blockRegistry.get('jebi.eas.stamp')!;
    expect(() => resolveCreatorParams(stamp, { eventId: 'x'.repeat(257) })).toThrow('Event ID: use up to 256 characters.');
    expect(() => resolveCreatorParams(stamp, { eventId: '' })).toThrow('missing eventId');
    expect(resolveCreatorParams(stamp, { eventId: '  hi  ' })).toEqual({ eventId: 'hi' });
  });
  it('creatorParamProblems lists every refused input, and agrees with resolveCreatorParams', () => {
    const transfer = blockRegistry.get('jebi.eth.transfer')!;
    expect(creatorParamProblems(transfer, { recipient: '0x12', memo: 'x' })).toEqual([
      { param: 'memo', message: 'unknown param memo' }, { param: 'recipient', message: 'invalid recipient address: 0x12' },
    ]);
    expect(creatorParamProblems(transfer, { recipient: A })).toEqual([]);
    for (const b of SEED_BLOCKS) {
      const [first] = creatorParamProblems(b, {});
      if (first) expect(() => resolveCreatorParams(b, {}), b.id).toThrow(first.message);
      else expect(() => resolveCreatorParams(b, {}), b.id).not.toThrow();
    }
  });
  it('resolveCreatorParams rejects unknown keys and non-object params', () => {
    const t = transfer();
    expect(() => resolveCreatorParams(t, { recipient: C, extra: 1 })).toThrow('unknown param extra');
    expect(() => resolveCreatorParams(t, 'x')).toThrow('params must be an object');
    expect(resolveCreatorParams(blockRegistry.get('jebi.nft.mint')!, undefined)).toEqual({});
  });
  it('blockTarget resolves a creator-param target', () => {
    expect(blockTarget(transfer(), { recipient: C })).toBe(C);
    expect(blockTarget(blockRegistry.get('jebi.nft.mint')!, {})).toBe(JEBI_NFT_ADDRESS);
  });
  it('renders the message template', () => {
    expect(renderBlockMessage(transfer(), { creatorParams: { recipient: C }, userParams: { amount: '0.1' } }))
      .toBe(`Sending 0.1 ETH to ${C}`);
  });
});

describe('struct / array / deadline / creatorAddress args (made-up swap ABI)', () => {
  it('validates', () => {
    expect(() => validateBlockDef(swapBlock)).not.toThrow();
  });
  it('derives creator and user forms, deduping a param used twice', () => {
    expect(blockCreatorParams(swapBlock).map((f) => [f.name, f.unit])).toEqual([['tokenOut', 'address']]);
    expect(blockUserParams(swapBlock).map((f) => [f.name, f.required])).toEqual([['amount', true], ['minOut', false]]);
  });
  it('encodes the tuple, array, deadline and value', () => {
    const tx = buildBlockTx(swapBlock, ctx({ creatorParams: { tokenOut: B }, userParams: { amount: '0.25', minOut: '1.5' } }));
    expect(tx.to).toBe(C);
    expect(tx.value).toBe(parseEther('0.25').toString());
    const { functionName, args } = decodeFunctionData({ abi: parseAbi([SWAP_SIG]), data: tx.data });
    expect(functionName).toBe('swapExact');
    const [p, hops, referrer] = args as [Record<string, unknown>, string[], string];
    expect(p).toEqual({
      tokenIn: '0x4200000000000000000000000000000000000006', tokenOut: B, fee: 3000, recipient: A,
      deadline: NOW + 600n, amountIn: parseEther('0.25'), minOut: parseUnits('1.5', 6),
    });
    expect(hops).toEqual([A, B]);
    expect(referrer).toBe(B);
  });
  it('uses the default when an optional param is empty', () => {
    const tx = buildBlockTx(swapBlock, ctx({ creatorParams: { tokenOut: B }, userParams: { amount: '1' } }));
    const { args } = decodeFunctionData({ abi: parseAbi([SWAP_SIG]), data: tx.data });
    expect((args[0] as { minOut: bigint }).minOut).toBe(0n);
  });
  it('builds approvals from a numeric param', () => {
    const withApproval: BlockDef = { ...swapBlock, id: 'fakedex.swap.approve', approvals: [{ token: A, spender: C, amountParam: 'minOut' }] };
    validateBlockDef(withApproval);
    const [ap] = buildBlockApprovals(withApproval, ctx({ creatorParams: { tokenOut: B }, userParams: { amount: '1', minOut: '2' } }));
    expect(ap).toEqual({
      to: A, value: '0', chainId: 91342,
      data: encodeFunctionData({ abi: parseAbi(['function approve(address,uint256) returns (bool)']), functionName: 'approve', args: [C, parseUnits('2', 6)] }),
    });
    expect(buildBlockApprovals(swapBlock, ctx())).toEqual([]);
  });
  it('carries a non-GIWA chainId through to the payload', () => {
    const l1 = { ...swapBlock, id: 'fakedex.l1', chainId: 11155111 };
    expect(buildBlockTx(l1, ctx({ creatorParams: { tokenOut: B }, userParams: { amount: '1' } })).chainId).toBe(11155111);
  });
});

describe('partner seed blocks', () => {
  const get = (id: string) => blockRegistry.get(id)!;
  const approve = parseAbi(['function approve(address spender, uint256 amount) returns (bool)']);
  const decodeApprove = (data: `0x${string}`) => decodeFunctionData({ abi: approve, data }).args;

  it('bridge: L1 portal deposit to the executing account, value = amount', () => {
    const b = get('giwa.bridge.deposit-eth');
    const tx = buildBlockTx(b, ctx({ userParams: { amount: '0.05' } }));
    expect(tx.chainId).toBe(ETH_SEPOLIA_CHAIN_ID);
    expect(tx.to).toBe(PARTNER_ADDRESSES.giwaOptimismPortal);
    expect(tx.value).toBe(parseEther('0.05').toString());
    expect(decodeFunctionData({ abi: parseAbi([b.abi]), data: tx.data }).args).toEqual([A, parseEther('0.05'), 100000n, false, '0x']);
  });
  it('dojang verify sends exactly the fixed fee', () => {
    const tx = buildBlockTx(get('giwa.dojang.verify'), ctx());
    expect(tx).toMatchObject({ to: PARTNER_ADDRESSES.giwaFaucetExtension, value: DOJANG_VERIFY_FEE_WEI, data: toFunctionSelector('function payAndIssueEAS()') });
  });
  it('UP name: lowercase 3-32 chars', () => {
    const b = get('giwa.upname.register');
    expect(() => buildBlockTx(b, ctx({ userParams: { name: 'ab' } }))).toThrow('Your name: use lowercase letters, numbers and hyphens, 3–32 characters.');
    expect(() => buildBlockTx(b, ctx({ userParams: { name: 'Alice' } }))).toThrow('Your name: use lowercase letters, numbers and hyphens');
    expect(decodeFunctionData({ abi: parseAbi([b.abi]), data: buildBlockTx(b, ctx({ userParams: { name: 'alice' } })).data }).args).toEqual(['alice']);
  });
  it('ammora: the curve is picked from a closed list, is the target and the WETH spender; recipient = account, referrer = card creator', () => {
    const b = get('ammora.curve.buy');
    const CURVE = AMMORA_CURVES[0].value as `0x${string}`;
    const c = { ...ctx({ creatorParams: { curve: CURVE }, userParams: { amount: '0.01' } }), quotes: { minimumAmountOut: 4321n } };
    const [curveField] = blockCreatorParams(b);
    expect(curveField.name).toBe('curve');
    expect(curveField.options).toEqual(AMMORA_CURVES.map((x) => ({ value: x.value, label: x.label, ...('retired' in x ? { retired: true } : {}) })));
    const tx = buildBlockTx(b, c);
    expect(tx.to).toBe(CURVE);
    expect(tx.value).toBe('0');
    expect(decodeFunctionData({ abi: parseAbi([b.abi]), data: tx.data }).args)
      .toEqual([parseEther('0.01'), 4321n, false, true, A, NOW + 1200n, B]);
    const aps = buildBlockApprovals(b, c);
    expect(aps).toHaveLength(1);
    expect(aps[0].to).toBe(PARTNER_ADDRESSES.weth);
    expect(decodeApprove(aps[0].data)).toEqual([CURVE, parseEther('0.01')]);
    // Any other address (an attacker's contract posing as a curve) is refused (web audit C-2/C-3).
    expect(() => buildBlockTx(b, { ...ctx({ creatorParams: { curve: C }, userParams: { amount: '0.01' } }), quotes: { minimumAmountOut: 1n } })).toThrow('not one of the allowed values');
    expect(() => resolveChainCard({ stages: [{ blockId: 'ammora.curve.buy', params: { curve: C } }] })).toThrow('not one of the allowed values');
    // Case-insensitive match on the address.
    expect(buildBlockTx(b, { ...ctx({ creatorParams: { curve: CURVE.toLowerCase() }, userParams: { amount: '0.01' } }), quotes: { minimumAmountOut: 1n } }).to).toBe(CURVE.toLowerCase());
  });
  it('sae buy: creator token, tETH amount, no ETH value and no approval', () => {
    const b = get('sae.launchpad.buy');
    const c = { ...ctx({ creatorParams: { token: C }, userParams: { amount: '0.1' } }), quotes: { minTokensOut: 777n } };
    const tx = buildBlockTx(b, c);
    expect(tx.value).toBe('0');
    expect(decodeFunctionData({ abi: parseAbi([b.abi]), data: tx.data }).args).toEqual([C, parseEther('0.1'), 777n]);
    expect(buildBlockApprovals(b, c)).toEqual([]);
  });
  it('giwater deposit: 6-decimal USDC amount approved to the vault', () => {
    const b = get('giwater.earn.deposit');
    const c = ctx({ userParams: { amount: '12.5' } });
    expect(decodeFunctionData({ abi: parseAbi([b.abi]), data: buildBlockTx(b, c).data }).args).toEqual([12_500_000n, A]);
    const [ap] = buildBlockApprovals(b, c);
    expect(ap.to).toBe(PARTNER_ADDRESSES.giwaterMockUsdc);
    expect(decodeApprove(ap.data)).toEqual([PARTNER_ADDRESSES.giwaterEarnUsd, 12_500_000n]);
  });
  it('giwater sentUSD / yzSyrup deposits: the earnUSD block on their own vault', () => {
    const earn = get('giwater.earn.deposit');
    for (const [id, vault] of [['giwater.sentusd.deposit', PARTNER_ADDRESSES.giwaterSentUsd], ['giwater.yzsyrup.deposit', PARTNER_ADDRESSES.giwaterYzSyrup]] as const) {
      const b = get(id);
      expect(b.target).toBe(vault);
      expect({ ...b, id: earn.id, name: earn.name, description: earn.description, message: earn.message, target: earn.target, approvals: undefined })
        .toEqual({ ...earn, approvals: undefined });
      expect(b.approvals).toEqual([{ token: PARTNER_ADDRESSES.giwaterMockUsdc, spender: vault, amountParam: 'amount' }]);
      const c = ctx({ userParams: { amount: '12.5' } });
      const tx = buildBlockTx(b, c);
      expect(tx.to).toBe(vault);
      expect(tx.data.slice(0, 10)).toBe('0x6e553f65');
      expect(decodeFunctionData({ abi: parseAbi([b.abi]), data: tx.data }).args).toEqual([12_500_000n, A]);
      const [ap] = buildBlockApprovals(b, c);
      expect(ap.to).toBe(PARTNER_ADDRESSES.giwaterMockUsdc);
      expect(decodeApprove(ap.data)).toEqual([vault, 12_500_000n]);
    }
  });
  it('quadrix create: fixed basket amounts with two fixed-amount approvals', () => {
    const b = get('quadrix.qduo.create');
    expect(blockCreatorParams(b)).toEqual([]);
    expect(blockUserParams(b)).toEqual([]);
    const tx = buildBlockTx(b, ctx());
    expect(decodeFunctionData({ abi: parseAbi([b.abi]), data: tx.data }).args)
      .toEqual([[BigInt(QDUO_BASKET.mBTC), BigInt(QDUO_BASKET.mWC)], A]);
    const aps = buildBlockApprovals(b, ctx());
    expect(aps.map((a) => a.to)).toEqual([PARTNER_ADDRESSES.quadrixMockBtc, PARTNER_ADDRESSES.quadrixMockWc]);
    expect(aps.map((a) => decodeApprove(a.data))).toEqual([
      [PARTNER_ADDRESSES.quadrixQduoVault, BigInt(QDUO_BASKET.mBTC)],
      [PARTNER_ADDRESSES.quadrixQduoVault, BigInt(QDUO_BASKET.mWC)],
    ]);
  });
  it('a bridge → wrap → ammora chain card resolves', () => {
    expect(resolveChainCard({ stages: [
      { blockId: 'giwa.bridge.deposit-eth', params: {} },
      { blockId: 'giwa.weth.wrap', params: {} },
      { blockId: 'ammora.curve.buy', params: { curve: AMMORA_CURVES[0].value } },
    ] }).stages).toHaveLength(3);
    expect(() => resolveChainCard({ stages: [{ blockId: 'ammora.curve.buy', params: {} }] })).toThrow('stage 1: missing curve');
  });
});

describe('approval format: spender "target" and fixed amounts', () => {
  const pool: BlockDef = {
    ...swapBlock, id: 'fakedex.pool.buy',
    target: { source: 'creator', param: 'pool', label: 'Pool' },
    approvals: [{ token: A, spender: 'target', amountParam: 'amount' }, { token: B, spender: C, amount: '42' }],
  };
  it('validates and builds both approvals, resolving "target" from the creator param', () => {
    validateBlockDef(pool);
    const aps = buildBlockApprovals(pool, ctx({ creatorParams: { pool: C, tokenOut: B }, userParams: { amount: '1' } }));
    const abi = parseAbi(['function approve(address,uint256) returns (bool)']);
    expect(aps.map((a) => [a.to, decodeFunctionData({ abi, data: a.data }).args])).toEqual([
      [A, [C, parseEther('1')]],
      [B, [C, 42n]],
    ]);
    expect(() => buildBlockApprovals(pool, ctx({ creatorParams: { tokenOut: B }, userParams: { amount: '1' } }))).toThrow('missing pool');
  });
  it('rejects bad approvals', () => {
    const bad = (approvals: unknown, msg: string) => expect(() => validateBlockDef({ ...swapBlock, approvals })).toThrow(msg);
    bad([{ token: A, spender: 'nope', amountParam: 'amount' }], "spender address (or 'target')");
    bad([{ token: A, spender: C }], 'exactly one of amountParam or amount');
    bad([{ token: A, spender: C, amountParam: 'amount', amount: '1' }], 'exactly one of amountParam or amount');
    bad([{ token: A, spender: C, amount: '1.5' }], 'positive raw integer');
    bad([{ token: A, spender: C, amount: '0' }], 'positive raw integer');
  });
});

describe('validateBlockDef rejects broken definitions', () => {
  const bad = (patch: Partial<BlockDef> | Record<string, unknown>, msg: string) =>
    expect(() => validateBlockDef({ ...swapBlock, ...patch })).toThrow(msg);

  it('shape', () => {
    bad({ id: 'Bad Id' }, 'invalid block id');
    bad({ category: 'nope' }, 'invalid category');
    bad({ chainId: 0 }, 'invalid chainId');
    bad({ target: '0x12' }, 'invalid target address');
    bad({ project: { id: 'x', name: 'X' } }, 'project.verified');
    bad({ label: '' }, 'label is required');
    bad({ routable: 'yes' }, 'routable must be a boolean');
  });
  it('abi alignment', () => {
    bad({ abi: 'not a function' }, 'invalid abi signature');
    bad({ args: [] }, 'expected 3 args');
    bad({ args: [{ source: 'account' }, swapBlock.args[1], swapBlock.args[2]] }, 'account needs an address arg, abi has tuple');
    bad({ args: [swapBlock.args[0], swapBlock.args[1], { source: 'tuple', components: [] }] }, 'tuple spec needs a tuple arg');
    bad({ args: [swapBlock.args[0], { source: 'fixed', value: 'x' }, swapBlock.args[2]] }, 'must be an array');
    bad({ args: [swapBlock.args[0], swapBlock.args[1], { source: 'user', param: 'r', label: 'R', unit: 'ether' }] }, 'does not fit abi type address');
    bad({ args: [swapBlock.args[0], swapBlock.args[1], { source: 'deadline', seconds: 10 }] }, 'deadline needs an integer arg');
    bad({ args: [swapBlock.args[0], swapBlock.args[1], { source: 'wat' }] }, 'unknown source');
  });
  it('params', () => {
    bad({ args: [swapBlock.args[0], swapBlock.args[1], { source: 'creator', param: 'stage', label: 'x' }] }, 'reserved');
    bad({ args: [swapBlock.args[0], swapBlock.args[1], { source: 'creator', param: '1x', label: 'x' }] }, 'invalid param name');
    bad({ args: [swapBlock.args[0], swapBlock.args[1], { source: 'user', param: 'tokenOut', label: 'x' }] }, 'declared twice');
  });
  it('value only on payable / plain sends', () => {
    bad({ abi: SWAP_SIG.replace(' payable', '') }, 'is not payable');
    bad({ abi: '', args: [] , value: undefined }, 'needs a value');
    bad({ abi: '' }, 'takes no args');
    bad({ value: { source: 'fixed', wei: '1.5' } }, 'wei integer string');
  });
  it('approvals must reference numeric params', () => {
    bad({ approvals: [{ token: A, spender: C, amountParam: 'tokenOut' }] }, 'must name a numeric param');
  });
  it('fixed values are type-checked', () => {
    const comps = (swapBlock.args[0] as { components: unknown[] }).components.slice();
    comps[0] = { source: 'fixed', value: 'nope' };
    bad({ args: [{ source: 'tuple', components: comps }, swapBlock.args[1], swapBlock.args[2]] }, 'invalid fixed address');
  });
});

describe('resolveChainCard', () => {
  it('normalises valid stages', () => {
    const res = resolveChainCard({ stages: [
      { blockId: 'jebi.nft.mint', params: {}, label: '  Mint first ' },
      { blockId: 'jebi.eth.transfer', params: { recipient: C } },
    ] });
    expect(res).toEqual({ stages: [
      { blockId: 'jebi.nft.mint', params: {}, label: 'Mint first' },
      { blockId: 'jebi.eth.transfer', params: { recipient: C } },
    ] });
  });
  it('rejects bad stage counts, unknown blocks and bad params with the stage number', () => {
    expect(() => resolveChainCard({ stages: [] })).toThrow('a card needs 1-5 stages');
    expect(() => resolveChainCard({ stages: Array(6).fill({ blockId: 'jebi.nft.mint' }) })).toThrow('1-5 stages');
    expect(() => resolveChainCard({})).toThrow('1-5 stages');
    expect(() => resolveChainCard({ stages: [{ blockId: 'nope' }] })).toThrow('stage 1: unknown block nope');
    expect(() => resolveChainCard({ stages: [{ blockId: 'jebi.nft.mint' }, { blockId: 'jebi.eth.transfer', params: { recipient: 'x' } }] }))
      .toThrow('stage 2: invalid recipient address: x');
    expect(() => resolveChainCard({ stages: [{ blockId: 'jebi.nft.mint', label: 5 }] })).toThrow('stage 1: label');
  });
  it('is a BlockError', () => {
    expect(() => resolveChainCard({ stages: [{ blockId: 'nope' }] })).toThrow(BlockError);
  });
});
