// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

interface IProofPassed {
    function passed(bytes32 gate, address account) external view returns (bool);
}

/// @title JebiEventPass: a limited DEMO pass for people who proved every condition of an event.
/// @notice One deployment per event (a running crew meet-up, a whisky sale). A wallet needs all of
/// `gates()` in JebiProofPass, which gives a person one wallet per gate, so this is one pass per
/// person. A pass cannot be transferred: whoever holds it met the conditions. With a price, the
/// buyer pays it in `currency`: the card's creator gets `commissionBps` of it, the host the rest.
///
/// An event with `checkIn` is for people who are really there: the host opens it with the hash of a
/// code, shows the code at the venue, and `claim` needs that code while the check-in is open. The
/// code is public on chain after its first use, so the host keeps the window short and can set
/// another code at any time. It shows that someone knew the code, not where they stood.
/// A demo: the pass admits to nothing and no goods are shipped. Not audited by a third party.
contract JebiEventPass is ERC721 {
    using SafeERC20 for IERC20;

    struct Terms {
        IERC20 currency;
        uint256 price;
        uint16 commissionBps;
        /// Receives the price and opens the check-in.
        address host;
        uint256 maxSupply;
        /// Whether a pass needs the code shown at the venue.
        bool checkIn;
        /// One line under the name in the token's picture.
        string line;
    }

    IProofPassed public immutable pass;
    Terms public terms;
    bytes32[] private _gates;
    uint256 public totalMinted;
    /// @notice keccak256 of the code shown at the venue, and when it works (unix seconds).
    bytes32 public codeHash;
    uint64 public opensAt;
    uint64 public closesAt;

    event Sold(address indexed to, address indexed referrer, uint256 tokenId, uint256 price, uint256 commission);
    event CheckInSet(bytes32 codeHash, uint64 opensAt, uint64 closesAt);
    /// @dev ERC-5192: every token is locked.
    event Locked(uint256 tokenId);

    error BadTerms();
    error NotProven(bytes32 gate);
    error AlreadyHasPass();
    error SoldOut();
    error OnlyHost();
    error CheckInClosed();
    error WrongCode();
    error NotTransferable();

    constructor(string memory name_, string memory symbol_, address pass_, bytes32[] memory gates_, Terms memory terms_)
        ERC721(name_, symbol_)
    {
        if (
            gates_.length == 0 || terms_.host == address(0) || terms_.maxSupply == 0 || terms_.commissionBps > 10_000
                || (terms_.price != 0 && address(terms_.currency) == address(0))
        ) revert BadTerms();
        pass = IProofPassed(pass_);
        _gates = gates_;
        terms = terms_;
    }

    /// @notice Every question a holder answered.
    function gates() external view returns (bytes32[] memory) {
        return _gates;
    }

    /// @notice Open the check-in with a new code (its hash), or close it with an end in the past.
    function setCheckIn(bytes32 codeHash_, uint64 opensAt_, uint64 closesAt_) external {
        if (msg.sender != terms.host) revert OnlyHost();
        (codeHash, opensAt, closesAt) = (codeHash_, opensAt_, closesAt_);
        emit CheckInSet(codeHash_, opensAt_, closesAt_);
    }

    /// @notice Take the pass for msg.sender, paying the price if there is one.
    /// @param referrer The card's creator. No commission for zero or for the buyer.
    /// @param code The code shown at the venue; ignored when the event has no check-in.
    function claim(address referrer, string calldata code) external returns (uint256 tokenId) {
        if (balanceOf(msg.sender) != 0) revert AlreadyHasPass();
        if (totalMinted == terms.maxSupply) revert SoldOut();
        if (terms.checkIn) {
            if (block.timestamp < opensAt || block.timestamp >= closesAt) revert CheckInClosed();
            if (keccak256(bytes(code)) != codeHash) revert WrongCode();
        }
        for (uint256 i = 0; i < _gates.length; i++) {
            if (!pass.passed(_gates[i], msg.sender)) revert NotProven(_gates[i]);
        }
        tokenId = ++totalMinted;
        _mint(msg.sender, tokenId);
        emit Locked(tokenId);

        uint256 price = terms.price;
        uint256 commission;
        if (price != 0) {
            if (referrer != address(0) && referrer != msg.sender) commission = (price * terms.commissionBps) / 10_000;
            if (commission != 0) terms.currency.safeTransferFrom(msg.sender, referrer, commission);
            terms.currency.safeTransferFrom(msg.sender, terms.host, price - commission);
        }
        emit Sold(msg.sender, referrer, tokenId, price, commission);
    }

    /// @notice ERC-5192.
    function locked(uint256 tokenId) external view returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        string memory n = Strings.toString(tokenId);
        string memory of_ = Strings.toString(terms.maxSupply);
        bytes memory svg = abi.encodePacked(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 340"><rect width="600" height="340" rx="24" fill="#141210"/>'
            '<path d="M430 24v292" stroke="#F5F2EA" stroke-width="2" stroke-dasharray="4 10" opacity=".5"/>'
            '<g fill="#F5F2EA" font-family="sans-serif"><text x="40" y="70" font-size="22">JEBI</text><text x="40" y="170" font-size="34" font-weight="700">',
            name(),
            '</text><text x="40" y="212" font-size="19" opacity=".75">',
            terms.line,
            '</text><text x="40" y="296" font-size="18" opacity=".75">Demo on GIWA Sepolia. Not transferable.</text>'
            '<text x="515" y="172" font-size="36" font-weight="700" text-anchor="middle">#',
            n,
            '</text><text x="515" y="204" font-size="18" opacity=".75" text-anchor="middle">of ',
            of_,
            "</text></g></svg>"
        );
        return string.concat(
            "data:application/json;base64,",
            Base64.encode(
                abi.encodePacked(
                    '{"name":"',
                    name(),
                    " #",
                    n,
                    '","description":"A demo pass for people who proved the event\'s conditions with KProof. It cannot be transferred, admits to nothing and ships no goods.","image":"data:image/svg+xml;base64,',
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
