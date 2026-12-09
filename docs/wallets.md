# Test wallets

JEBI runs on **GIWA Sepolia** (chain 91342), a testnet. You do not need any of the wallets below to
try JEBI or to run it locally: use your own test wallet (see [Make your own test wallet](#make-your-own-test-wallet)).

## Wallets that appear on chain

| Address | Role |
| --- | --- |
| `0x5e0a8dd83080334553769f4CD6fBD67FD736C1d9` | **Admin.** Owns JebiRouter, JebiRegistry, JebiNames (attester ids only), and VerifyingPaymaster. |
| `0x3dac4B67d30B75fbb60DE29e1512FD6e953Ca00d` | **Router treasury.** Receives the treasury share and was the original contract owner. |
| `0x0a1301df431cC9B855620149B865a3aC62d35A75` | **Deployer / demo wallet 1.** Paid deployment gas, created the showcase cards (so it is the "creator" of those cards and receives their creator share), holds the `.jebi` name `jebi`. It owns only the **retired** contracts listed in [contracts.md](contracts.md#legacy). |
| `0x664bB672e306DC304ADAE5F0d0663844fEB74984` | **Demo wallet 2.** A second test wallet used in demos; holds the `.jebi` name `jameskim-cp`. |
| `0xe9C76924E9aD08Ea1d85c6bA6343F727bb8afF8D` | **Relayer.** Sends sponsored (gas-free) calls for eligible wallets. |
| `0x6a942A5a82b065Dd14010794BB5fd3F1b17Ca675` | **Paymaster signer.** Approves sponsored ERC-4337 user operations for the VerifyingPaymaster. |

> **Treat demo wallets 1 and 2 as public.** Their private keys were shared during development, so
> anyone may control them. Never send anything of value to them, on any network.

## Make your own test wallet

1. Install [MetaMask](https://metamask.io/download) or [OKX Wallet](https://www.okx.com/web3) and
   create a **new** account (or a separate browser profile) used only for testnets.
2. Add GIWA Sepolia (the site's *Docs* page has a one-click *Add GIWA Sepolia to wallet* button):
   RPC `https://sepolia-rpc.giwa.io`, chain ID `91342`, currency `ETH`, explorer
   `https://sepolia-explorer.giwa.io`.
3. Get test ETH from a GIWA Sepolia faucet (links on the site's *Docs* page and in
   <https://docs.giwa.io/get-started/faucets.md>).

For scripts (for example `apps/web/scripts/seed-showcase.mjs`, which signs cards as their creator), a
throwaway key is enough:

```bash
cd apps/web && node -e "console.log(require('viem/accounts').generatePrivateKey())"
```

Keep such keys in your shell or in a gitignored `.env`, never in a file you commit.
