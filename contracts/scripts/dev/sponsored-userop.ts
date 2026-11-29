/**
 * DEV / PROOF SCRIPT — not part of deployment. Spends real (testnet) gas from HELPER_KEY.
 *
 * On-chain proof of JEBI gas sponsorship through ERC-4337 + EIP-7702 on GIWA Sepolia:
 *  1. a throwaway EOA (0 ETH) signs an EIP-7702 authorization to Simple7702Account (v0.8);
 *     the helper (the JEBI relayer) sends the type-4 transaction that installs it;
 *  2. the EOA signs a UserOperation that mints a JebiNFT to itself;
 *  3. JEBI's verifying signer signs the paymaster data with the same code POST /api/paymaster uses
 *     (signPaymasterFields), checked against VerifyingPaymaster.getHash on chain;
 *  4. the helper submits EntryPoint.handleOps as a private bundler.
 * Shows: the EOA paid nothing, owns the NFT, and the paymaster's deposit went down.
 *
 *   HELPER_KEY=0x… PAYMASTER_SIGNER_KEY=0x… [JEBI_PAYMASTER=0x…] \
 *     pnpm dlx vite-node@3.2.4 contracts/scripts/dev/sponsored-userop.ts
 * JEBI_PAYMASTER defaults to the paymaster in contracts/deployments/giwa-sepolia.json.
 * (viem is imported through @jebi/core's dependency, since contracts/ does not depend on it.)
 */
import {
  createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, formatEther, type Hex,
} from '../../../packages/core/node_modules/viem';
import { generatePrivateKey, privateKeyToAccount } from '../../../packages/core/node_modules/viem/accounts';
import {
  giwaSepolia, CHAIN_ID, JEBI_NFT_ADDRESS, ENTRY_POINT_V08, SIMPLE_7702_ACCOUNT, ENTRY_POINT_ABI, VERIFYING_PAYMASTER_ABI,
  SIMPLE_ACCOUNT_ABI, packUserOp, signPaymasterFields, verifyingPaymasterHash, JEBI_DEPLOYMENTS, type RpcUserOperation,
} from '../../../packages/core/src/index';

const RPC = process.env.GIWA_RPC ?? 'https://sepolia-rpc.giwa.io/';
const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`${k} is required`); return v as Hex; };
const NFT_ABI = parseAbi(['function mint(address to) returns (uint256)', 'function balanceOf(address) view returns (uint256)']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const helper = privateKeyToAccount(need('HELPER_KEY'));
  const pmSigner = privateKeyToAccount(need('PAYMASTER_SIGNER_KEY'));
  const paymaster = (process.env.JEBI_PAYMASTER ?? JEBI_DEPLOYMENTS.paymaster) as Hex;
  const pub = createPublicClient({ chain: giwaSepolia, transport: http(RPC) });
  const wallet = createWalletClient({ account: helper, chain: giwaSepolia, transport: http(RPC) });

  const userKey = generatePrivateKey();
  const user = privateKeyToAccount(userKey);
  console.log('throwaway EOA:', user.address, 'balance', formatEther(await pub.getBalance({ address: user.address })), 'ETH');
  console.log('helper (relayer / private bundler):', helper.address, 'balance', formatEther(await pub.getBalance({ address: helper.address })));
  const depositBefore = await pub.readContract({ address: ENTRY_POINT_V08, abi: ENTRY_POINT_ABI, functionName: 'balanceOf', args: [paymaster] });
  console.log('paymaster deposit before:', formatEther(depositBefore), 'ETH');

  // 1. EIP-7702: delegate the throwaway EOA to Simple7702Account; the helper pays for this tx.
  const authorization = await user.signAuthorization({ contractAddress: SIMPLE_7702_ACCOUNT, chainId: CHAIN_ID, nonce: 0 });
  const delegateHash = await wallet.sendTransaction({ authorizationList: [authorization], to: user.address, data: '0x' });
  const delegateRc = await pub.waitForTransactionReceipt({ hash: delegateHash });
  console.log('type-4 delegation tx:', delegateHash, 'status', delegateRc.status, 'type', delegateRc.type);
  let code: Hex | undefined;
  for (let i = 0; i < 20 && !(code = await pub.getCode({ address: user.address })); i++) await sleep(1000);
  console.log('EOA code now:', code, '(0xef0100 ‖ Simple7702Account)');

  // 2. The UserOperation: execute(JebiNFT, 0, mint(user)).
  const nonce = await pub.readContract({ address: ENTRY_POINT_V08, abi: ENTRY_POINT_ABI, functionName: 'getNonce', args: [user.address, 0n] });
  const gasPrice = await pub.getGasPrice();
  const callData = encodeFunctionData({ abi: SIMPLE_ACCOUNT_ABI, functionName: 'execute', args: [JEBI_NFT_ADDRESS, 0n, encodeFunctionData({ abi: NFT_ABI, functionName: 'mint', args: [user.address] })] });
  const op: RpcUserOperation = {
    sender: user.address, nonce: `0x${nonce.toString(16)}`, callData,
    callGasLimit: '0x30d40', verificationGasLimit: '0x186a0', preVerificationGas: '0xc350',
    maxFeePerGas: `0x${(gasPrice * 2n).toString(16)}`, maxPriorityFeePerGas: `0x${gasPrice.toString(16)}`,
    signature: '0x',
  };

  // 3. JEBI's sponsorship, signed with the endpoint's logic; cross-checked against the contract.
  const now = Math.floor(Date.now() / 1000);
  const pm = await signPaymasterFields(op, { paymaster, chainId: CHAIN_ID, nowSeconds: now, sign: (hash) => pmSigner.signMessage({ message: { raw: hash } }) });
  const sponsoredOp: RpcUserOperation = { ...op, ...pm };
  const offChain = verifyingPaymasterHash(sponsoredOp, paymaster, CHAIN_ID, pm.validUntil, 0);
  const onChain = await pub.readContract({ address: paymaster, abi: VERIFYING_PAYMASTER_ABI, functionName: 'getHash', args: [packUserOp(sponsoredOp), pm.validUntil, 0] });
  console.log('paymaster hash off chain == on chain:', offChain === onChain, offChain);
  if (offChain !== onChain) throw new Error('hash mismatch');

  const userOpHash = await pub.readContract({ address: ENTRY_POINT_V08, abi: ENTRY_POINT_ABI, functionName: 'getUserOpHash', args: [packUserOp(sponsoredOp)] });
  sponsoredOp.signature = await user.sign({ hash: userOpHash });
  console.log('userOpHash:', userOpHash);

  // 4. Private bundler: handleOps from the helper (beneficiary = helper, refunded from the deposit).
  const handleHash = await wallet.writeContract({ address: ENTRY_POINT_V08, abi: ENTRY_POINT_ABI, functionName: 'handleOps', args: [[packUserOp(sponsoredOp)], helper.address] });
  const rc = await pub.waitForTransactionReceipt({ hash: handleHash });
  console.log('handleOps tx:', handleHash, 'status', rc.status, 'block', rc.blockNumber.toString());
  while ((await pub.getBlockNumber()) < rc.blockNumber) await sleep(1000);
  const at = { blockNumber: rc.blockNumber };
  console.log('EOA ETH balance after:', formatEther(await pub.getBalance({ address: user.address, ...at })), '(paid no gas)');
  console.log('EOA JebiNFT balance:', (await pub.readContract({ address: JEBI_NFT_ADDRESS, abi: NFT_ABI, functionName: 'balanceOf', args: [user.address], ...at })).toString());
  const depositAfter = await pub.readContract({ address: ENTRY_POINT_V08, abi: ENTRY_POINT_ABI, functionName: 'balanceOf', args: [paymaster], ...at });
  console.log('paymaster deposit after:', formatEther(depositAfter), 'ETH (−', formatEther(depositBefore - depositAfter), ')');
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
