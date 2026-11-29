// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @notice GIWA's DojangScroll: whether `subject` holds a valid (unrevoked, unexpired) Dojang
/// verification issued by the attester `attesterId`.
interface IDojangScroll {
    function isVerified(address subject, bytes32 attesterId) external view returns (bool);
}

/// @title JebiNames — Dojang-gated, soulbound `.jebi` names.
/// @notice A wallet that GIWA Dojang reports as verified by one of the accepted attesters (Upbit
/// Korea KYC, or GIWA's testnet faucet verification) may claim one name: 3..32 bytes of
/// [a-z0-9-], no leading or trailing hyphen. Names are soulbound by construction: there is no
/// transfer, burn or update function, so a claimed name stays with the claiming wallet even after
/// its Dojang verification expires.
///
/// The owner can only change which Dojang attester ids are accepted (`setAttesterId`). It cannot
/// take, move or assign names.
///
/// Testnet registrar, not audited by a third party. Known limitation: claims are first come,
/// first served and can be front-run in the public mempool (a production registrar would use
/// commit-reveal).
contract JebiNames is Ownable2Step {
    /// @notice Most attester ids that may be accepted at once (bounds the claim's gas).
    uint256 public constant MAX_ATTESTERS = 8;

    /// @notice The DojangScroll read on every claim.
    IDojangScroll public immutable dojangScroll;
    /// @notice Accepted Dojang attester ids.
    bytes32[] private _attesterIds;

    /// @notice keccak256(name) => owner.
    mapping(bytes32 => address) public ownerOfName;
    /// @notice owner => the single name that wallet claimed.
    mapping(address => string) public nameOf;

    event NameClaimed(address indexed owner, string name);
    event AttesterIdSet(bytes32 indexed attesterId, bool accepted);

    error InvalidName();
    error AlreadyHasName(address account);
    error NameTaken(string name);
    error NotVerified(address account);
    error ZeroAddress();
    error TooManyAttesters();
    error RenounceDisabled();

    /// @param dojangScroll_ GIWA's DojangScroll (0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9 on GIWA Sepolia).
    /// @param owner_ May change the accepted attester ids, nothing else.
    constructor(address dojangScroll_, address owner_) Ownable(owner_) {
        if (dojangScroll_ == address(0)) revert ZeroAddress();
        dojangScroll = IDojangScroll(dojangScroll_);
    }

    /// @notice Claim `name` for msg.sender. Requires a current Dojang verification from an
    /// accepted attester; one name per wallet; first come, first served.
    function claim(string calldata name) external {
        if (!_isValidName(name)) revert InvalidName();
        if (bytes(nameOf[msg.sender]).length != 0) revert AlreadyHasName(msg.sender);
        bytes32 nameHash = keccak256(bytes(name));
        if (ownerOfName[nameHash] != address(0)) revert NameTaken(name);
        if (!isVerified(msg.sender)) revert NotVerified(msg.sender);

        ownerOfName[nameHash] = msg.sender;
        nameOf[msg.sender] = name;
        emit NameClaimed(msg.sender, name);
    }

    /// @notice Owner of `name`, or the zero address when unclaimed.
    function resolve(string calldata name) external view returns (address) {
        return ownerOfName[keccak256(bytes(name))];
    }

    /// @notice Whether DojangScroll reports `account` verified by any accepted attester. A
    /// reverting lookup counts as not verified.
    function isVerified(address account) public view returns (bool) {
        for (uint256 i = 0; i < _attesterIds.length; i++) {
            try dojangScroll.isVerified(account, _attesterIds[i]) returns (bool ok) {
                if (ok) return true;
            } catch {}
        }
        return false;
    }

    /// @notice The accepted attester ids.
    function attesterIds() external view returns (bytes32[] memory) {
        return _attesterIds;
    }

    /// @notice Accept or stop accepting a Dojang attester id. Idempotent.
    function setAttesterId(bytes32 attesterId, bool accepted) external onlyOwner {
        uint256 n = _attesterIds.length;
        for (uint256 i = 0; i < n; i++) {
            if (_attesterIds[i] == attesterId) {
                if (!accepted) {
                    _attesterIds[i] = _attesterIds[n - 1];
                    _attesterIds.pop();
                    emit AttesterIdSet(attesterId, false);
                }
                return;
            }
        }
        if (!accepted) return;
        if (n >= MAX_ATTESTERS) revert TooManyAttesters();
        _attesterIds.push(attesterId);
        emit AttesterIdSet(attesterId, true);
    }

    /// @notice Disabled: keeps the attester set manageable.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    /// @dev 3..32 bytes of [a-z0-9-], with no leading or trailing hyphen.
    function _isValidName(string calldata name) private pure returns (bool) {
        bytes calldata b = bytes(name);
        if (b.length < 3 || b.length > 32) return false;
        if (b[0] == "-" || b[b.length - 1] == "-") return false;
        for (uint256 i = 0; i < b.length; i++) {
            bytes1 c = b[i];
            bool ok = (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c == "-";
            if (!ok) return false;
        }
        return true;
    }
}
