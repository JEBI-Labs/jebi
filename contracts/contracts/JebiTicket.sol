// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

interface IProofPass {
    function passed(bytes32 gate, address account) external view returns (bool);
}

/// @title JebiTicket: "JEBI Adult Show Ticket", a SAMPLE ticket for people who proved their age.
/// @notice One free ticket for each wallet that passed `gate` in JebiProofPass. That contract gives a
/// person one wallet per gate, so this is one ticket per person. A ticket cannot be transferred. It
/// admits to nothing and carries no value: it shows what an age-gated card can do.
contract JebiTicket is ERC721 {
    IProofPass public immutable pass;
    /// @notice The question a holder answered (JebiProofPass gate).
    bytes32 public immutable gate;
    uint256 public totalMinted;

    /// @dev ERC-5192: every token is locked.
    event Locked(uint256 tokenId);

    error AgeNotProven();
    error AlreadyHasTicket();
    error NotTransferable();

    constructor(address pass_, bytes32 gate_) ERC721("JEBI Adult Show Ticket", "JTICKET") {
        pass = IProofPass(pass_);
        gate = gate_;
    }

    /// @notice Take the ticket for msg.sender.
    function claim() external returns (uint256 tokenId) {
        if (balanceOf(msg.sender) != 0) revert AlreadyHasTicket();
        if (!pass.passed(gate, msg.sender)) revert AgeNotProven();
        tokenId = ++totalMinted;
        _mint(msg.sender, tokenId);
        emit Locked(tokenId);
    }

    /// @notice ERC-5192.
    function locked(uint256 tokenId) external view returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        string memory n = Strings.toString(tokenId);
        bytes memory svg = abi.encodePacked(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 340"><rect width="600" height="340" rx="24" fill="#141210"/>'
            '<path d="M430 24v292" stroke="#F5F2EA" stroke-width="2" stroke-dasharray="4 10" opacity=".5"/>'
            '<g fill="#F5F2EA" font-family="sans-serif"><text x="40" y="70" font-size="22">JEBI</text>'
            '<text x="40" y="170" font-size="44" font-weight="700">Adult Show</text>'
            '<text x="40" y="214" font-size="22" opacity=".75">Sample ticket, GIWA Sepolia</text>'
            '<text x="40" y="296" font-size="18" opacity=".75">Age proven with KProof. Not transferable.</text>'
            '<text x="515" y="182" font-size="36" font-weight="700" text-anchor="middle">#',
            n,
            "</text></g></svg>"
        );
        return string.concat(
            "data:application/json;base64,",
            Base64.encode(
                abi.encodePacked(
                    '{"name":"JEBI Adult Show Ticket #',
                    n,
                    '","description":"A sample ticket for people who proved their age with KProof. It cannot be transferred and admits to nothing.","image":"data:image/svg+xml;base64,',
                    Base64.encode(svg),
                    '"}'
                )
            )
        );
    }

    function supportsInterface(bytes4 id) public view override returns (bool) {
        return id == 0xb45a3c0e || super.supportsInterface(id); // ERC-5192
    }

    /// @dev Mint only.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        if (_ownerOf(tokenId) != address(0)) revert NotTransferable();
        return super._update(to, tokenId, auth);
    }
}
