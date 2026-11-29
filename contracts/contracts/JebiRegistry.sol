// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title JebiRegistry — the on-chain record of which contract calls are JEBI blocks.
/// @notice A block is one contract function a JEBI card may be composed from. Its full definition
/// lives off chain (packages/core seed, or a JSON document at `uri`); this registry pins it with a
/// `specHash` = keccak256 of the definition's canonical JSON, so anyone can check that the
/// definition a server uses is the one JEBI verified.
///
/// Two ways in, in two id spaces that cannot collide:
///  - JEBI curation: the owner `register`s blocks straight to Verified under
///    `blockId = keccak256(bytes(slug))` (the slugs of the JEBI seed, e.g. "sae.launchpad.buy").
///  - Self-registration: anyone who controls a contract on this chain (`owner()` of an Ownable
///    target, or AccessControl's DEFAULT_ADMIN_ROLE) may `propose` a block for it under
///    `blockId = keccak256(abi.encode(slug, registrant))`. A proposal therefore never occupies a
///    curated slug. It stays Proposed until the owner `verify`s (control is re-checked) or
///    `reject`s it. Each registrant may have at most MAX_OPEN_PROPOSALS open at once.
///
/// Readers enumerate per status with `blockIds` / `blocksPage`; curated trust only ever comes from
/// curated ids. Slugs are canonical: [a-z0-9] groups joined by single '.' or '-'.
/// No upgradeability; the owner can change statuses and specs, remove non-Verified entries, but
/// cannot impersonate a registrant.
contract JebiRegistry is Ownable2Step {
    enum Status {
        None,
        Proposed,
        Verified,
        Revoked
    }

    struct Block {
        string slug;
        address target; // address(0) when the card creator picks the target
        bytes4 selector; // 0x00000000 only for a plain ETH send or a creator-chosen target
        bool ethSend; // true: a plain ETH send to `target` (selector must be zero)
        uint64 chainId;
        Status status;
        address registrant;
        bytes32 specHash;
        string uri;
    }

    /// @notice Input for `register` / `registerMany`.
    struct Entry {
        string slug;
        address target;
        bytes4 selector;
        bool ethSend;
        uint64 chainId;
        bytes32 specHash;
        string uri;
    }

    uint256 public constant MIN_SLUG_LENGTH = 3;
    uint256 public constant MAX_SLUG_LENGTH = 64;
    uint256 public constant MAX_URI_LENGTH = 256;
    /// @notice Most Proposed entries one registrant may have at once.
    uint256 public constant MAX_OPEN_PROPOSALS = 5;
    /// @notice Largest page `blockIds` / `blocksPage` return.
    uint256 public constant MAX_PAGE = 100;

    mapping(bytes32 => Block) private _blocks;
    /// @dev Ids per status, and each id's 1-based position in its status list.
    mapping(Status => bytes32[]) private _idsByStatus;
    mapping(bytes32 => uint256) private _position;
    /// @dev keccak256(target, selector) => number of Verified blocks on this chain with that call.
    mapping(bytes32 => uint256) private _verifiedCalls;
    /// @notice Open (Proposed) entries per registrant.
    mapping(address => uint256) public openProposals;

    event BlockRegistered(
        bytes32 indexed blockId,
        string slug,
        address indexed target,
        bytes4 selector,
        bool ethSend,
        uint64 chainId,
        bytes32 specHash,
        string uri
    );
    event BlockProposed(
        bytes32 indexed blockId,
        string slug,
        address indexed target,
        bytes4 selector,
        address indexed registrant,
        bytes32 specHash,
        string uri
    );
    event BlockStatusChanged(bytes32 indexed blockId, Status from, Status to);
    event BlockSpecUpdated(bytes32 indexed blockId, bytes32 specHash, string uri);
    event BlockRemoved(bytes32 indexed blockId, Status from);

    error AlreadyExists(bytes32 blockId);
    error UnknownBlock(bytes32 blockId);
    error InvalidSlug();
    error UriTooLong();
    error WrongChain(uint64 chainId);
    error NotAContract(address target);
    error NotTargetOwner(address target, address account);
    error InvalidTransition(Status from, Status to);
    error InvalidSelector();
    error ZeroSpecHash();
    error TooManyOpenProposals(address registrant);
    error NotRegistrant(address caller);
    error RenounceDisabled();

    constructor(address owner_) Ownable(owner_) {}

    // ---------------------------------------------------------------- curation (owner)

    /// @notice Register a block as Verified under its curated id (JEBI curation). A Revoked curated
    /// entry is replaced; a Verified one reverts `AlreadyExists` (use `setSpec` or `revoke`).
    function register(Entry calldata e) external onlyOwner returns (bytes32 blockId) {
        blockId = _register(e);
    }

    /// @notice Batch `register`.
    function registerMany(Entry[] calldata entries) external onlyOwner {
        for (uint256 i = 0; i < entries.length; i++) {
            _register(entries[i]);
        }
    }

    /// @notice Proposed or Revoked → Verified. For a proposal, the registrant must still control
    /// the target.
    function verify(bytes32 blockId) external onlyOwner {
        Block storage b = _get(blockId);
        if (b.status != Status.Proposed && b.status != Status.Revoked) revert InvalidTransition(b.status, Status.Verified);
        if (_isProposalId(blockId, b) && !controls(b.target, b.registrant)) revert NotTargetOwner(b.target, b.registrant);
        _setStatus(blockId, b, Status.Verified);
    }

    /// @notice Proposed → Revoked (a proposal JEBI does not accept).
    function reject(bytes32 blockId) external onlyOwner {
        Block storage b = _get(blockId);
        if (b.status != Status.Proposed) revert InvalidTransition(b.status, Status.Revoked);
        _setStatus(blockId, b, Status.Revoked);
    }

    /// @notice Verified → Revoked.
    function revoke(bytes32 blockId) external onlyOwner {
        Block storage b = _get(blockId);
        if (b.status != Status.Verified) revert InvalidTransition(b.status, Status.Revoked);
        _setStatus(blockId, b, Status.Revoked);
    }

    /// @notice Delete a Proposed or Revoked entry (spam, squatting, a mistake). Verified entries
    /// must be revoked first.
    function remove(bytes32 blockId) external onlyOwner {
        _remove(blockId);
    }

    /// @notice Replace a block's spec hash and uri (its definition changed; re-check before calling).
    function setSpec(bytes32 blockId, bytes32 specHash, string calldata uri) external onlyOwner {
        Block storage b = _get(blockId);
        if (specHash == bytes32(0)) revert ZeroSpecHash();
        if (bytes(uri).length > MAX_URI_LENGTH) revert UriTooLong();
        b.specHash = specHash;
        b.uri = uri;
        emit BlockSpecUpdated(blockId, specHash, uri);
    }

    /// @notice Disabled: curation always needs an owner.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    // ---------------------------------------------------------------- self-registration

    /// @notice Propose a block for a contract you control on this chain. Accepted if `target` is a
    /// contract and `target.owner() == msg.sender`, or `target.hasRole(0x00, msg.sender)` is true.
    /// Recorded as Proposed under `proposalIdOf(slug, msg.sender)` until JEBI reviews it.
    /// @dev A proposal always names a function: `selector` must be non-zero.
    function propose(
        string calldata slug,
        address target,
        bytes4 selector,
        uint64 chainId,
        bytes32 specHash,
        string calldata uri
    ) external returns (bytes32 blockId) {
        if (chainId != block.chainid) revert WrongChain(chainId);
        if (target.code.length == 0) revert NotAContract(target);
        if (selector == bytes4(0)) revert InvalidSelector();
        if (!controls(target, msg.sender)) revert NotTargetOwner(target, msg.sender);
        if (openProposals[msg.sender] >= MAX_OPEN_PROPOSALS) revert TooManyOpenProposals(msg.sender);
        blockId = proposalIdOf(slug, msg.sender);
        _create(blockId, Entry(slug, target, selector, false, chainId, specHash, uri), Status.Proposed, msg.sender);
        emit BlockProposed(blockId, slug, target, selector, msg.sender, specHash, uri);
    }

    /// @notice A registrant withdraws its own open proposal.
    function cancel(bytes32 blockId) external {
        Block storage b = _get(blockId);
        if (!_isProposalId(blockId, b) || b.registrant != msg.sender) revert NotRegistrant(msg.sender);
        if (b.status != Status.Proposed) revert InvalidTransition(b.status, Status.None);
        _remove(blockId);
    }

    /// @notice Whether `account` controls `target`: Ownable owner() or AccessControl default admin.
    /// @dev Raw staticcalls with length checks and a gas cap, so a target without these functions
    /// (or an EOA) returns false instead of reverting. It is only as honest as the target: a
    /// contract the caller wrote can claim anything, which is why proposals are reviewed.
    function controls(address target, address account) public view returns (bool) {
        if (target.code.length == 0 || account == address(0)) return false;
        (bool ok, bytes memory ret) = target.staticcall{gas: 50_000}(abi.encodeWithSignature("owner()"));
        if (ok && ret.length >= 32 && abi.decode(ret, (uint256)) == uint256(uint160(account))) return true;
        (ok, ret) = target.staticcall{gas: 50_000}(abi.encodeWithSignature("hasRole(bytes32,address)", bytes32(0), account));
        return ok && ret.length >= 32 && abi.decode(ret, (uint256)) == 1;
    }

    // ---------------------------------------------------------------- views

    /// @notice The curated id of `slug`.
    function idOf(string calldata slug) external pure returns (bytes32) {
        return keccak256(bytes(slug));
    }

    /// @notice The id a proposal of `slug` by `registrant` gets.
    function proposalIdOf(string calldata slug, address registrant) public pure returns (bytes32) {
        return keccak256(abi.encode(slug, registrant));
    }

    function getBlock(bytes32 blockId) external view returns (Block memory) {
        return _blocks[blockId];
    }

    function isVerified(bytes32 blockId) external view returns (bool) {
        return _blocks[blockId].status == Status.Verified;
    }

    /// @notice Whether some Verified block on this chain calls `selector` on `target`.
    function isVerifiedCall(address target, bytes4 selector) external view returns (bool) {
        return _verifiedCalls[_callKey(target, selector)] > 0;
    }

    /// @notice Number of entries with `status` (None is always 0).
    function blockCount(Status status) public view returns (uint256) {
        return _idsByStatus[status].length;
    }

    function verifiedCount() external view returns (uint256) {
        return blockCount(Status.Verified);
    }

    function proposedCount() external view returns (uint256) {
        return blockCount(Status.Proposed);
    }

    /// @notice Up to `limit` (<= MAX_PAGE) ids with `status`, starting at `offset`. Order is not
    /// stable across status changes (swap-and-pop).
    function blockIds(Status status, uint256 offset, uint256 limit) public view returns (bytes32[] memory ids) {
        bytes32[] storage all = _idsByStatus[status];
        if (limit > MAX_PAGE) limit = MAX_PAGE;
        if (offset >= all.length) return new bytes32[](0);
        uint256 end = offset + limit > all.length ? all.length : offset + limit;
        ids = new bytes32[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            ids[i - offset] = all[i];
        }
    }

    /// @notice `blockIds` plus the records, in one call.
    function blocksPage(Status status, uint256 offset, uint256 limit)
        external
        view
        returns (bytes32[] memory ids, Block[] memory blocks)
    {
        ids = blockIds(status, offset, limit);
        blocks = new Block[](ids.length);
        for (uint256 i = 0; i < ids.length; i++) {
            blocks[i] = _blocks[ids[i]];
        }
    }

    // ---------------------------------------------------------------- internals

    function _register(Entry calldata e) private returns (bytes32 blockId) {
        blockId = keccak256(bytes(e.slug));
        Status prev = _blocks[blockId].status;
        if (prev == Status.Verified) revert AlreadyExists(blockId);
        if (prev != Status.None) _remove(blockId);
        _create(blockId, e, Status.Verified, msg.sender);
        emit BlockRegistered(blockId, e.slug, e.target, e.selector, e.ethSend, e.chainId, e.specHash, e.uri);
    }

    function _create(bytes32 blockId, Entry memory e, Status status, address registrant) private {
        if (!_isCanonicalSlug(bytes(e.slug))) revert InvalidSlug();
        if (bytes(e.uri).length > MAX_URI_LENGTH) revert UriTooLong();
        if (e.specHash == bytes32(0)) revert ZeroSpecHash();
        // A zero selector means "plain ETH send" (flagged) or "creator-chosen target" (target 0).
        if (e.ethSend ? e.selector != bytes4(0) : (e.selector == bytes4(0) && e.target != address(0))) {
            revert InvalidSelector();
        }
        if (_blocks[blockId].status != Status.None) revert AlreadyExists(blockId);
        _blocks[blockId] =
            Block(e.slug, e.target, e.selector, e.ethSend, e.chainId, status, registrant, e.specHash, e.uri);
        _push(status, blockId);
        if (status == Status.Verified) _countCall(_blocks[blockId], true);
        if (status == Status.Proposed) openProposals[registrant] += 1;
        emit BlockStatusChanged(blockId, Status.None, status);
    }

    function _remove(bytes32 blockId) private {
        Block storage b = _get(blockId);
        Status from = b.status;
        if (from == Status.Verified) revert InvalidTransition(from, Status.None);
        if (from == Status.Proposed) openProposals[b.registrant] -= 1;
        _pop(from, blockId);
        delete _blocks[blockId];
        emit BlockRemoved(blockId, from);
    }

    function _setStatus(bytes32 blockId, Block storage b, Status to) private {
        Status from = b.status;
        if (from == Status.Verified) _countCall(b, false);
        if (from == Status.Proposed) openProposals[b.registrant] -= 1;
        _pop(from, blockId);
        b.status = to;
        _push(to, blockId);
        if (to == Status.Verified) _countCall(b, true);
        emit BlockStatusChanged(blockId, from, to);
    }

    function _push(Status status, bytes32 blockId) private {
        _idsByStatus[status].push(blockId);
        _position[blockId] = _idsByStatus[status].length;
    }

    function _pop(Status status, bytes32 blockId) private {
        bytes32[] storage list = _idsByStatus[status];
        uint256 i = _position[blockId] - 1;
        bytes32 last = list[list.length - 1];
        list[i] = last;
        _position[last] = i + 1;
        list.pop();
        delete _position[blockId];
    }

    function _countCall(Block storage b, bool add) private {
        if (b.chainId != block.chainid || b.target == address(0)) return;
        bytes32 k = _callKey(b.target, b.selector);
        if (add) _verifiedCalls[k] += 1;
        else _verifiedCalls[k] -= 1;
    }

    function _get(bytes32 blockId) private view returns (Block storage b) {
        b = _blocks[blockId];
        if (b.status == Status.None) revert UnknownBlock(blockId);
    }

    function _isProposalId(bytes32 blockId, Block storage b) private view returns (bool) {
        return blockId != keccak256(bytes(b.slug));
    }

    function _callKey(address target, bytes4 selector) private pure returns (bytes32) {
        return keccak256(abi.encode(target, selector));
    }

    /// @dev MIN..MAX bytes of [a-z0-9] groups joined by single '.' or '-' (the seed's id rule).
    function _isCanonicalSlug(bytes memory s) private pure returns (bool) {
        if (s.length < MIN_SLUG_LENGTH || s.length > MAX_SLUG_LENGTH) return false;
        bool prevSep = true; // a leading separator is invalid
        for (uint256 i = 0; i < s.length; i++) {
            bytes1 c = s[i];
            bool alnum = (c >= "a" && c <= "z") || (c >= "0" && c <= "9");
            if (alnum) {
                prevSep = false;
            } else if (c == "." || c == "-") {
                if (prevSep) return false;
                prevSep = true;
            } else {
                return false;
            }
        }
        return !prevSep;
    }
}
