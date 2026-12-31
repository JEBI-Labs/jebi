// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Test double for a KProof verifier: accepts one proof, reverts for another, like the real one.
contract MockKProofVerifier {
    function verify(bytes calldata proof, bytes32[] calldata) external pure returns (bool) {
        require(keccak256(proof) != keccak256(hex"dead"), "SumcheckFailed");
        return keccak256(proof) == keccak256(hex"600d");
    }
}
