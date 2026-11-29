// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @notice A partner contract with an owner().
contract OwnedTarget is Ownable {
    constructor(address owner_) Ownable(owner_) {}

    function act(uint256) external {}
}

/// @notice A partner contract governed by AccessControl.
contract RoleTarget is AccessControl {
    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }
}

/// @notice A contract with neither owner() nor hasRole().
contract BareTarget {
    function act() external {}
}

/// @notice owner() exists but reverts; hasRole returns garbage-length data.
contract WeirdTarget {
    function owner() external pure returns (address) {
        revert("no");
    }

    fallback(bytes calldata) external returns (bytes memory) {
        return hex"01";
    }
}
