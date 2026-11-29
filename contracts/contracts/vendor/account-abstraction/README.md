# Vendored: eth-infinitism account-abstraction (production subset)

Copies with licence headers intact; the single edit is listed below. Do not edit; re-vendor instead.

| Path | Source | Version | Licence |
| --- | --- | --- | --- |
| `core/BasePaymaster.sol`, `core/Helpers.sol`, `core/UserOperationLib.sol`, `interfaces/{IAggregator,IEntryPoint,INonceManager,IPaymaster,ISenderCreator,IStakeManager,PackedUserOperation}.sol` | npm `@account-abstraction/contracts` | **0.8.0** (EntryPoint v0.8, deployed on GIWA Sepolia at `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108`) | GPL-3.0 (headers) |
| `samples/VerifyingPaymaster.sol` | npm `@account-abstraction/contracts` | **0.7.0** (the canonical sample; v0.8.0 ships no samples) | GPL-3.0 |

`VerifyingPaymaster.sol` has one changed line so it compiles against the v0.8.0 `BasePaymaster` /
`UserOperationLib` (same paymaster-data layout): `userOp.getSender()` → `userOp.sender`, because
v0.8 removed that helper. The change is marked in the file.

This directory holds only what the deployed VerifyingPaymaster is built from. The test-only
EntryPoint v0.8, Simple7702Account and their dependencies (byte-identical 0.8.0 copies) live in
`contracts/test-contracts/vendor/account-abstraction/`, compiled only by `hardhat test`. The
on-chain EntryPoint and Simple7702Account (`0xe6Cae83BdE06E4c305530e199D7217f42808555B`) are the
canonical deployments. Why v0.8: the only EIP-7702 account implementation on GIWA Sepolia,
Simple7702Account, is bound to EntryPoint v0.8, and EntryPoint v0.7 has no EIP-7702 support.
