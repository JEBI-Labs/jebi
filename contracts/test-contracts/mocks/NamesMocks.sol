// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Test double for GIWA's DojangScroll: verification per (subject, attesterId).
contract MockDojangScroll {
    mapping(address => mapping(bytes32 => bool)) private _verified;
    bytes32 public revertingId;

    function setVerified(address subject, bytes32 attesterId, bool verified) external {
        _verified[subject][attesterId] = verified;
    }

    /// @dev Lookups for this attester id revert (a broken or upgraded scroll).
    function setRevertingId(bytes32 attesterId) external {
        revertingId = attesterId;
    }

    function isVerified(address subject, bytes32 attesterId) external view returns (bool) {
        require(attesterId != revertingId || revertingId == bytes32(0), "scroll down");
        return _verified[subject][attesterId];
    }
}
