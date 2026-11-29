import { defineChain } from 'viem';

export const giwaSepolia = defineChain({
  id: 91342,
  name: 'GIWA Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia-rpc.giwa.io/'] } },
  blockExplorers: { default: { name: 'GIWA Explorer', url: 'https://sepolia-explorer.giwa.io' } },
  testnet: true,
});

export const CHAIN_ID = 91342 as const;
export const CHAIN_ID_HEX = '0x164ce' as const;
export const ADDRESSES = {
  eas: '0x4200000000000000000000000000000000000021',
  schemaRegistry: '0x4200000000000000000000000000000000000020',
  dojangScroll: '0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9',
} as const;
export const UPBIT_ATTESTER_ID =
  '0xd99b42e778498aa3c9c1f6a012359130252780511687a35982e8e52735453034' as const;
// Dojang attester used by GIWA's own testnet verification (GIWAFaucetExtension.payAndIssueEAS).
export const GIWA_TESTNET_ATTESTER_ID =
  '0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678' as const;
/** The Dojang attester ids JebiNames accepts at deployment (owner-configurable on chain). */
export const DOJANG_ATTESTER_IDS = [UPBIT_ATTESTER_ID, GIWA_TESTNET_ATTESTER_ID] as const;
export const VERIFIED_ADDRESS_SCHEMA_UID =
  '0x072d75e18b2be4f89a13a7147240477481c4b526d5795802acba59046b426e08' as const;
export const explorerTxUrl = (hash: string) => `https://sepolia-explorer.giwa.io/tx/${hash}`;
