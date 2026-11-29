// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @title JebiNFT — "JEBI Gourd" (GOURD), the sample collection behind the mint block.
/// @notice An explicitly labelled SAMPLE collection: open, free, uncapped and ownerless on
/// purpose, so a card can show a mint (and JEBI can sponsor its gas) without anyone's permission.
/// It carries no value and grants nothing.
/// @dev `_mint`, not `_safeMint`: the recipient's code is never called, so a sponsored mint costs
/// a fixed amount of gas whoever the recipient is (web audit S-1). A contract recipient that
/// cannot handle ERC-721s still receives the token; it is a sample, nothing is lost.
contract JebiNFT is ERC721 {
    uint256 public totalMinted;

    event Minted(address indexed to, uint256 indexed tokenId);

    constructor() ERC721("JEBI Gourd", "GOURD") {}

    /// @notice Mint the next token to `to`. Anyone may call it, for anyone.
    function mint(address to) external returns (uint256 tokenId) {
        tokenId = ++totalMinted;
        _mint(to, tokenId);
        emit Minted(to, tokenId);
    }
}
