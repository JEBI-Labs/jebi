// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// @notice The Genesis season's ranked rewards, claimed by eligible wallets within 30 days.
contract JebiGenesisSBT is ERC721 {
    uint256 public constant MAX_RANK = 1_000;
    bytes32 public immutable merkleRoot;
    uint64 public immutable claimDeadline;
    mapping(address => uint256) public claimedRank;

    error InvalidRoot();
    error InvalidRank();
    error InvalidProof();
    error ClaimClosed();
    error AlreadyClaimed();
    error Soulbound();

    event Locked(uint256 tokenId);

    constructor(bytes32 root) ERC721("JEBI Genesis", "JEBI-GENESIS") {
        if (root == bytes32(0)) revert InvalidRoot();
        merkleRoot = root;
        claimDeadline = uint64(block.timestamp + 30 days);
    }

    function leaf(address account, uint256 rank) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(account, rank))));
    }

    function claim(uint256 rank, bytes32[] calldata proof) external {
        if (block.timestamp >= claimDeadline) revert ClaimClosed();
        if (rank == 0 || rank > MAX_RANK) revert InvalidRank();
        if (claimedRank[msg.sender] != 0) revert AlreadyClaimed();
        if (!MerkleProof.verifyCalldata(proof, merkleRoot, leaf(msg.sender, rank))) revert InvalidProof();

        claimedRank[msg.sender] = rank;
        _mint(msg.sender, rank);
        emit Locked(rank);
    }

    function locked(uint256 tokenId) external view returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == 0xb45a3c0e || super.supportsInterface(interfaceId);
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return string.concat(
            "data:application/json;base64,",
            Base64.encode(bytes(string.concat(
                '{"name":"JEBI Genesis #', Strings.toString(tokenId),
                '","description":"Genesis season leaderboard award on GIWA Sepolia.",',
                '"image":"https://jebi.app/img/hero.jpg","attributes":[{"trait_type":"Genesis rank","value":',
                Strings.toString(tokenId), '}]}'
            )))
        );
    }

    function approve(address, uint256) public pure override {
        revert Soulbound();
    }

    function setApprovalForAll(address, bool) public pure override {
        revert Soulbound();
    }

    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        if (_ownerOf(tokenId) != address(0)) revert Soulbound();
        return super._update(to, tokenId, auth);
    }
}
