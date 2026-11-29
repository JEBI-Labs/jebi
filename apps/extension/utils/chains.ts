/** Chain facts the extension needs: names, wallet parameters, explorers, faucets, RPCs. */

export const GIWA_ID = 91342;
export const SEPOLIA_ID = 11155111;

export const toHexChainId = (id: number) => `0x${id.toString(16)}`;

/** wallet_addEthereumChain parameters for chains a wallet may not know. Sepolia ships with MetaMask. */
export const ADD_CHAIN_PARAMS: Record<number, unknown> = {
  [GIWA_ID]: {
    chainId: toHexChainId(GIWA_ID),
    chainName: 'GIWA Sepolia',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: ['https://sepolia-rpc.giwa.io/'],
    blockExplorerUrls: ['https://sepolia-explorer.giwa.io'],
  },
};

/** Read-only RPCs the background worker polls, first one preferred. */
export const RPC_URLS: Record<number, string[]> = {
  [GIWA_ID]: ['https://sepolia-rpc.giwa.io/'],
  [SEPOLIA_ID]: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://11155111.rpc.thirdweb.com'],
};

export function chainName(chainId: number | null | undefined): string {
  if (chainId === GIWA_ID) return 'GIWA Sepolia';
  if (chainId === SEPOLIA_ID) return 'Ethereum Sepolia';
  if (chainId === 1) return 'Ethereum mainnet';
  return chainId ? `Chain ${chainId}` : 'Unknown network';
}

export function explorerBase(chainId: number): string {
  return chainId === SEPOLIA_ID ? 'https://sepolia.etherscan.io' : 'https://sepolia-explorer.giwa.io';
}

export const explorerTxUrl = (hash: string, chainId: number = GIWA_ID) => `${explorerBase(chainId)}/tx/${hash}`;
export const explorerAddressUrl = (address: string, chainId: number = GIWA_ID) =>
  `${explorerBase(chainId)}/address/${address}`;

export const GIWA_FAUCETS = [
  { name: 'GIWA faucet', url: 'https://faucet.giwa.io/' },
  { name: 'Lambda256 faucet', url: 'https://faucet.lambda256.io/giwa-sepolia' },
] as const;

export const SEPOLIA_FAUCETS = [
  { name: 'Google Cloud Sepolia faucet', url: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia' },
] as const;

export const faucetsFor = (chainId: number) => (chainId === SEPOLIA_ID ? SEPOLIA_FAUCETS : GIWA_FAUCETS);

export const METAMASK_URL = 'https://metamask.io/download/';

export function shortAddress(address: string | null | undefined): string {
  if (!address) return '';
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
