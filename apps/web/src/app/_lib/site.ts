/** Static site facts shared by client and server components. No secrets. */
import { CHAIN_ID, CHAIN_ID_HEX, JEBI_DEPLOYMENTS } from '@jebi/core';

export const SEPOLIA_ID = 11155111;

/** The official repository. Set NEXT_PUBLIC_GITHUB_URL at build time; while it is unset the
 *  site shows no GitHub link at all. */
export const GITHUB_URL = (process.env.NEXT_PUBLIC_GITHUB_URL ?? '').trim();
export const METAMASK_URL = 'https://metamask.io/download';
export const OKX_URL = 'https://www.okx.com/web3';
export const EXTENSION_ZIP = '/jebi-extension.zip';
/** HEUNGBU on the Chrome Web Store. */
export const EXTENSION_STORE_URL = 'https://chromewebstore.google.com/detail/hdkekfiimllmafcpnabckbdbcelcmpie';

export const FAUCETS = [
  { name: 'GIWA faucet', url: 'https://faucet.giwa.io/' },
  { name: 'Lambda256 faucet', url: 'https://faucet.lambda256.io/giwa-sepolia' },
] as const;

export const SEPOLIA_FAUCET = { name: 'Google Cloud Sepolia faucet', url: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia' };

/** The live JEBI contracts (contracts/deployments/giwa-sepolia.json); retired ones are in docs/contracts.md. */
export const CONTRACTS = [
  { name: 'JebiRouter', address: JEBI_DEPLOYMENTS.router, note: 'Commission router for ETH and token calls: 1% of what the app actually spends, 70% of it to the card creator' },
  { name: 'JebiFeeVault', address: JEBI_DEPLOYMENTS.feeVault, note: 'Holds token commissions until creators withdraw them' },
  { name: 'JebiRegistry', address: JEBI_DEPLOYMENTS.registry, note: 'On-chain block registry: verified blocks with spec hashes, and owner self-registration' },
  { name: 'JebiNames', address: JEBI_DEPLOYMENTS.names, note: 'Soulbound .jebi names, gated on GIWA Dojang verification on chain' },
  { name: 'JebiNFT', address: JEBI_DEPLOYMENTS.nft, note: 'GOURD sample NFT minted by the mint block' },
  { name: 'JebiPaymaster', address: JEBI_DEPLOYMENTS.paymaster, note: 'ERC-4337 verifying paymaster (EntryPoint v0.8): JEBI pays the gas of sponsored calls' },
  { name: 'JebiPost', address: '0xdE9DeD654716D749F7EE14A613f3083623971c05', note: 'Mints an X post as an NFT, one per post' },
] as const;

/** wallet_addEthereumChain parameters for GIWA Sepolia. */
export const GIWA_ADD_CHAIN = {
  chainId: CHAIN_ID_HEX,
  chainName: 'GIWA Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://sepolia-rpc.giwa.io'],
  blockExplorerUrls: ['https://sepolia-explorer.giwa.io'],
};

export function chainName(chainId: number | undefined): string {
  if (chainId === CHAIN_ID) return 'GIWA Sepolia';
  if (chainId === SEPOLIA_ID) return 'Ethereum Sepolia';
  return chainId ? `Chain ${chainId}` : 'Unknown chain';
}

export function explorerBase(chainId: number): string {
  return chainId === SEPOLIA_ID ? 'https://sepolia.etherscan.io' : 'https://sepolia-explorer.giwa.io';
}

export function explorerAddressUrl(address: string, chainId: number = CHAIN_ID): string {
  return `${explorerBase(chainId)}/address/${address}`;
}

export function explorerTxUrlFor(hash: string, chainId: number = CHAIN_ID): string {
  return `${explorerBase(chainId)}/tx/${hash}`;
}

export function shortAddress(address: string | undefined | null): string {
  if (!address) return '';
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function cardUrl(shortId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/b/${shortId}`;
}

export function shareOnXUrl(url: string, title?: string): string {
  const text = title ? `${title} — run it in one tap on JEBI` : 'Run this card in one tap on JEBI';
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

export const CATEGORY_LABELS: Record<string, string> = {
  transfer: 'Transfer', mint: 'Mint', swap: 'Swap', bridge: 'Bridge', stake: 'Stake',
  identity: 'Name', attest: 'Stamp', other: 'Other',
};

export const POINT_REASON_LABELS: Record<string, string> = {
  execute: 'You ran a card',
  creator_execute: 'Someone ran your card',
  card_create: 'First run of your card by someone else',
  referral_inviter: 'A wallet you invited qualified',
  referral_invitee: 'Your invite qualified',
};
