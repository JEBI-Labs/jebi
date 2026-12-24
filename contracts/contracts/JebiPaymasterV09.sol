// SPDX-License-Identifier: GPL-3.0
pragma solidity 0.8.28;

import {BasePaymaster} from "./vendor/account-abstraction-v0.9/core/BasePaymaster.sol";
import {UserOperationLib} from "./vendor/account-abstraction-v0.9/core/UserOperationLib.sol";
import {_packValidationData} from "./vendor/account-abstraction-v0.9/core/Helpers.sol";
import {IEntryPoint} from "./vendor/account-abstraction-v0.9/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "./vendor/account-abstraction-v0.9/interfaces/PackedUserOperation.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/**
 * JebiPaymasterV09 — eth-infinitism's VerifyingPaymaster sample, ported to EntryPoint v0.9.
 *
 * It pays the gas of a UserOperation when JEBI's signer signed that operation. The signature is an
 * agreement to pay for gas; it never replaces the account's own signature.
 *
 * What is the same as the v0.8 paymaster: `getHash` (same fields, same order) and the data layout.
 *
 *   paymasterAndData[0:20]    this paymaster
 *   paymasterAndData[20:36]   paymaster verification gas limit
 *   paymasterAndData[36:52]   postOp gas limit
 *   paymasterAndData[52:116]  abi.encode(uint48 validUntil, uint48 validAfter)
 *   paymasterAndData[116:181] 65-byte ECDSA signature
 *
 * Why the layout is strict. EntryPoint v0.9 lets paymasterAndData end with
 * `signature ‖ uint16 length ‖ 0x22e325a297439656`. Such a trailing signature is left out of
 * userOpHash, so the account does not sign it and anyone who sees the operation can swap it for
 * other bytes under the same hash. This contract does not use that form and refuses it. The length
 * is exactly 181 bytes and the magic suffix is not accepted, so every byte of paymasterAndData,
 * JEBI's signature included, is inside the userOpHash the account signs. One userOpHash therefore
 * names one operation, byte for byte (apart from the account's own signature). The cost is order:
 * JEBI signs first, the account second.
 */
contract JebiPaymasterV09 is BasePaymaster {
    /// The key whose signature makes this paymaster pay. Immutable: rotating it means a new paymaster.
    address public immutable verifyingSigner;

    uint256 private constant SIGNATURE_OFFSET = PAYMASTER_DATA_OFFSET + 64;
    uint256 private constant PAYMASTER_AND_DATA_LENGTH = SIGNATURE_OFFSET + 65;

    error InvalidSigner();
    error InvalidPaymasterDataLength(uint256 length);
    /// The EntryPoint v0.9 trailing paymaster signature is outside userOpHash: refused.
    error TrailingSignatureNotAllowed();
    error RenounceDisabled();

    /**
     * @param entryPoint_ EntryPoint v0.9 (its IEntryPoint interface id is checked by BasePaymaster).
     * @param verifyingSigner_ JEBI's paymaster signer.
     * @param owner_ Owner from the first block (JEBI's admin), whoever sends the deployment.
     */
    constructor(IEntryPoint entryPoint_, address verifyingSigner_, address owner_) BasePaymaster(entryPoint_, owner_) {
        require(verifyingSigner_ != address(0), InvalidSigner());
        verifyingSigner = verifyingSigner_;
    }

    /// Without an owner nobody could withdraw the EntryPoint deposit or the stake.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    /**
     * What JEBI signs (as an EIP-191 personal message): every field of the operation except the
     * account's signature and the paymaster signature itself, plus the chain, this contract and the
     * validity window. The EntryPoint is fixed by this contract's address (immutable).
     */
    function getHash(PackedUserOperation calldata userOp, uint48 validUntil, uint48 validAfter)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                userOp.sender,
                userOp.nonce,
                keccak256(userOp.initCode),
                keccak256(userOp.callData),
                userOp.accountGasLimits,
                uint256(bytes32(userOp.paymasterAndData[PAYMASTER_VALIDATION_GAS_OFFSET:PAYMASTER_DATA_OFFSET])),
                userOp.preVerificationGas,
                userOp.gasFees,
                block.chainid,
                address(this),
                validUntil,
                validAfter
            )
        );
    }

    /// Splits paymasterAndData; reverts unless it has exactly the layout above.
    function parsePaymasterAndData(bytes calldata paymasterAndData)
        public
        pure
        returns (uint48 validUntil, uint48 validAfter, bytes calldata signature)
    {
        require(
            paymasterAndData.length == PAYMASTER_AND_DATA_LENGTH, InvalidPaymasterDataLength(paymasterAndData.length)
        );
        require(
            bytes8(paymasterAndData[PAYMASTER_AND_DATA_LENGTH - 8:]) != UserOperationLib.PAYMASTER_SIG_MAGIC,
            TrailingSignatureNotAllowed()
        );
        // abi.decode refuses a word with bits above uint48, so the window has one encoding only.
        (validUntil, validAfter) =
            abi.decode(paymasterAndData[PAYMASTER_DATA_OFFSET:SIGNATURE_OFFSET], (uint48, uint48));
        signature = paymasterAndData[SIGNATURE_OFFSET:];
    }

    /// Pays when JEBI's signer signed this operation. A wrong signature returns the failure code (no revert).
    function _validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32, uint256)
        internal
        view
        override
        returns (bytes memory context, uint256 validationData)
    {
        (uint48 validUntil, uint48 validAfter, bytes calldata signature) =
            parsePaymasterAndData(userOp.paymasterAndData);
        bytes32 hash = MessageHashUtils.toEthSignedMessageHash(getHash(userOp, validUntil, validAfter));
        // tryRecover refuses high-s and v other than 27/28; the zero address never equals the signer.
        (address recovered,,) = ECDSA.tryRecover(hash, signature);
        return ("", _packValidationData(recovered != verifyingSigner, validUntil, validAfter));
    }
}
