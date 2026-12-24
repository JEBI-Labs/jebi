# Vendored: eth-infinitism account-abstraction v0.9 (production subset)

Byte-identical copies with licence headers intact. Do not edit; re-vendor instead.

| Path | Source | Version | Licence |
| --- | --- | --- | --- |
| `core/{BasePaymaster,Stakeable,Helpers,UserOperationLib}.sol`, `interfaces/{IAggregator,IEntryPoint,INonceManager,IPaymaster,ISenderCreator,IStakeManager,PackedUserOperation}.sol` | GitHub `eth-infinitism/account-abstraction`, `contracts/` | tag **v0.9.0** (npm has only `0.9.0-rc.1`) | headers in each file |

Every file except `BasePaymaster.sol` and `Stakeable.sol` was also compared with the
explorer-verified source of the EntryPoint v0.9 on GIWA Sepolia
(`0x433709009B8330FDa32311DF1C2AFA402eD8D009`): identical. That EntryPoint does not import the other two.

Used by `contracts/JebiPaymasterV09.sol` only. The v0.8 files in `../account-abstraction/` build the
deployed v0.8 VerifyingPaymaster and stay as they are.

The tests run the real on-chain bytecode instead of a compiled copy:
`contracts/test/fixtures/entrypoint-v09.runtime.json` holds the runtime code of EntryPoint v0.9, its
SenderCreator, GIWASmartAccountFactory and GIWASmartAccount, read from GIWA Sepolia.
