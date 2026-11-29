// SPDX-License-Identifier: MIT
// Mocks the audit's proofs of concept used (formerly compiled out of band). Test only.
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";

/// @notice Stock OpenZeppelin ERC-4626 vault (the shape of Giwater earnUSD: redeem/withdraw with an `owner`).
contract AuditVault4626 is ERC4626 {
    constructor(IERC20 asset_) ERC20("Earn USD", "earnUSD") ERC4626(asset_) {}
}

/// @notice Token whose balances can shrink (negative rebase / slashing / admin burn).
contract AuditSlashableToken is ERC20 {
    constructor() ERC20("Slashable", "SLASH") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function slash(address from, uint256 amount) external {
        _burn(from, amount);
    }
}
