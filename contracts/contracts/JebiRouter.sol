// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";

/// @notice The subset of Uniswap's Permit2 SignatureTransfer used by `routeTokenPermit2`.
interface ISignatureTransfer {
    struct TokenPermissions {
        address token;
        uint256 amount;
    }

    struct PermitTransferFrom {
        TokenPermissions permitted;
        uint256 nonce;
        uint256 deadline;
    }

    struct SignatureTransferDetails {
        address to;
        uint256 requestedAmount;
    }

    function permitTransferFrom(
        PermitTransferFrom calldata permit,
        SignatureTransferDetails calldata transferDetails,
        address owner,
        bytes calldata signature
    ) external;
}

/// @title JebiFeeVault — holds JebiRouter's token fees, outside the router.
/// @notice Created by the router in its constructor; only the router can credit or release.
/// @dev Token fees live here and not on the router, so no allowed target can ever reach them:
/// some partner contracts pull tokens from msg.sender without an allowance (SAE's launchpad does
/// this with its tETH), and the router is msg.sender for every routed call.
///
/// Rebasing, slashable or otherwise self-shrinking tokens are NOT supported: if the vault's
/// balance of a token falls below what it owes (`accounted`), the shortfall is borne by whoever
/// withdraws last. Credits are measured per transfer, so a shortfall is never charged to the
/// creators and treasury of later routes, and routing in that token keeps working.
contract JebiFeeVault {
    using SafeERC20 for IERC20;

    uint16 private constant BPS = 10_000;

    /// @notice The router that created this vault.
    address public immutable router;
    /// @notice Withdrawable fee balance: token => account => amount.
    mapping(address => mapping(address => uint256)) public claimable;
    /// @notice Sum of `claimable` per token (what the vault owes).
    mapping(address => uint256) public accounted;

    error OnlyRouter();

    constructor() {
        router = msg.sender;
    }

    modifier onlyRouter() {
        if (msg.sender != router) revert OnlyRouter();
        _;
    }

    /// @notice Credits what arrived since the router read `balanceBefore` (the fee it just sent)
    /// to `creator` (its share) and `treasury` (the rest). Measured, so fee-on-transfer tokens work;
    /// saturating, so a vault balance that shrank cannot make it revert.
    /// @return received Amount credited in total.
    /// @return creatorCut Part of it credited to `creator`.
    function credit(address token, uint256 balanceBefore, address creator, uint16 creatorShareBps, address treasury)
        external
        onlyRouter
        returns (uint256 received, uint256 creatorCut)
    {
        uint256 bal = IERC20(token).balanceOf(address(this));
        received = bal > balanceBefore ? bal - balanceBefore : 0;
        if (received == 0) return (0, 0);
        accounted[token] += received;
        if (creator != address(0)) {
            creatorCut = (received * creatorShareBps) / BPS;
            claimable[token][creator] += creatorCut;
        }
        claimable[token][treasury] += received - creatorCut;
    }

    /// @notice Sends `account` its whole balance of `token`. Returns the amount (0 if none).
    function release(address token, address account) external onlyRouter returns (uint256 amount) {
        amount = claimable[token][account];
        if (amount == 0) return 0;
        claimable[token][account] = 0;
        accounted[token] -= amount;
        IERC20(token).safeTransfer(account, amount);
    }
}

/// @title JebiRouter — commission router for JEBI cards that move ETH or ERC-20 tokens.
/// @notice A card executed "through JEBI" is sent here. The router calls the card's target as
/// msg.sender, charges a commission (`feeBps`, at most 5%) on what the target actually received,
/// and credits it as pull-payment balances to the card's creator (`creatorShareBps` of the fee)
/// and the JEBI treasury (the rest).
///
///  - `route`: an ETH (or zero-value) call to an allowed (target, selector).
///  - `pay`: a plain ETH send to any recipient (tips, transfers).
///  - `routeToken` / `routeTokenPermit2`: a call that spends an ERC-20; the fee is taken in it.
///
/// Trust model: the owner decides which (target, selector) pairs may be called. Never allow a
/// selector that lets the router spend or move a third party's tokens: on a token-like target
/// (ERC-20, ERC-4626, ERC-721…) only functions that act on the caller's own in-flight funds and
/// pay an explicit recipient. The router refuses to allow the standard transfer / approval /
/// permit / ERC-4626 withdraw-redeem selectors, but the allowlist is the trust boundary.
///
/// Every user-facing entry point takes `maxFeeBps` and reverts if the configured fee is higher,
/// so a fee change cannot be slipped in front of a signed transaction. The fee is charged on the
/// amount spent: ETH refunded by the target and unspent `tokenIn` come back to the caller with
/// the unearned part of the fee. No upgradeability.
contract JebiRouter is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Hard cap on the commission: 5% of the amount spent.
    uint16 public constant MAX_FEE_BPS = 500;
    /// @notice Most tokens one token route may sweep back to the sender.
    uint256 public constant MAX_SWEEP = 8;
    /// @notice Canonical Permit2 (same address on every chain, deployed on GIWA Sepolia).
    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    uint16 private constant BPS = 10_000;

    /// @notice Commission in basis points of the amount spent (<= MAX_FEE_BPS). ETH and tokens alike.
    uint16 public feeBps;
    /// @notice Creator's share of each fee, in basis points of the fee (<= 10000).
    uint16 public creatorShareBps;
    /// @notice Receives the non-creator part of every fee.
    address public treasury;

    /// @notice (target, selector) pairs `route` / `routeToken` may call.
    mapping(address => mapping(bytes4 => bool)) public allowedCall;
    /// @notice Per target, an extra token whose router balance a call to that target may never
    /// reduce: the payment token of a target that pulls from msg.sender without an allowance.
    mapping(address => address) public watchToken;
    /// @notice Accrued, withdrawable ETH fee balances of creators and the treasury.
    mapping(address => uint256) public claimable;
    /// @notice Sum of `claimable` (the ETH the router owes; anything above it is rescuable).
    uint256 public totalClaimable;
    /// @notice Holds every token fee (see JebiFeeVault). Created in the constructor.
    JebiFeeVault public immutable feeVault;

    /// @notice A (target, selector) pair was allowed or disallowed.
    event CallAllowed(address indexed target, bytes4 indexed selector, bool allowed);
    /// @notice `token` is now the extra watched token of `target` (address(0): none).
    event WatchTokenSet(address indexed target, address indexed token);
    /// @notice An ETH or zero-value call went through.
    /// @param sender The caller (the user).
    /// @param target The contract called.
    /// @param creator Card creator credited with `creatorCut` (address(0): none).
    /// @param cardId Opaque card id (first data word, so log scans can bind a run to a card).
    /// @param selector The function called on `target`.
    /// @param spent ETH the target kept: forwarded minus what it sent back.
    /// @param fee ETH commission charged on `spent` (<= the fee quoted for msg.value).
    /// @param creatorCut Part of `fee` credited to `creator`.
    event CallRouted(
        address indexed sender,
        address indexed target,
        address indexed creator,
        bytes32 cardId,
        bytes4 selector,
        uint256 spent,
        uint256 fee,
        uint256 creatorCut
    );
    /// @notice A plain ETH payment went through: `recipient` got `forwarded`, the router kept `fee`.
    event Paid(
        address indexed sender,
        address indexed recipient,
        address indexed creator,
        bytes32 cardId,
        uint256 forwarded,
        uint256 fee,
        uint256 creatorCut
    );
    /// @notice A token call went through. Token amounts are raw units of `tokenIn`.
    /// @param cardId First data word, as in `CallRouted`.
    /// @param selector The function called on `target`.
    /// @param tokenIn The token the call spent and the commission was taken in.
    /// @param spent Amount of `tokenIn` the target actually took (approved amount minus leftover).
    /// @param fee Commission charged on `spent`, sent to the fee vault.
    /// @param creatorCut Part of the fee credited to `creator` (measured at the vault).
    /// @param ethSpent ETH the target kept (zero for a token-only call).
    /// @param ethFee ETH commission charged on `ethSpent`.
    event TokenCallRouted(
        address indexed sender,
        address indexed target,
        address indexed creator,
        bytes32 cardId,
        bytes4 selector,
        address tokenIn,
        uint256 spent,
        uint256 fee,
        uint256 creatorCut,
        uint256 ethSpent,
        uint256 ethFee
    );
    /// @notice A watched balance grew during a token route and was returned to the sender
    /// (leftover `tokenIn`, including the unearned fee, or an output token listed in `sweep`).
    event Swept(address indexed sender, address indexed token, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);
    event TokenWithdrawn(address indexed token, address indexed account, uint256 amount);
    event Rescued(address indexed token, address indexed to, uint256 amount);
    event RescuedERC721(address indexed token, address indexed to, uint256 tokenId);
    event RescuedETH(address indexed to, uint256 amount);
    event FeeUpdated(uint16 feeBps, uint16 creatorShareBps);
    event TreasuryUpdated(address indexed treasury);

    error FeeTooHigh(uint16 feeBps);
    error CreatorShareTooHigh(uint16 creatorShareBps);
    error FeeAboveMax(uint16 feeBps, uint16 maxFeeBps);
    error ZeroAddress();
    error CallNotAllowed(address target, bytes4 selector);
    error MissingSelector();
    error ForbiddenSelector(bytes4 selector);
    error TargetNotAllowed(address target);
    error NotAContract(address target);
    error InvalidRecipient(address recipient);
    error InvalidCreator(address creator);
    error InvalidTreasury(address treasury);
    error NothingToWithdraw();
    error NothingToRescue();
    error UnexpectedEther();
    error ZeroAmount();
    error InvalidToken(address token);
    error TooManySweepTokens(uint256 count);
    error LengthMismatch();
    error ReceivedTooLittle(uint256 received, uint256 fee);
    error SpentTooMuch(uint256 spent, uint256 approved);
    error BalanceDecreased(address token);
    error PermitAmountTooLow(uint256 permitted, uint256 required);
    error RenounceDisabled();

    /// @dev Per-call bookkeeping for token routes, kept in memory to stay under the stack limit.
    struct Route {
        address target;
        bytes4 selector;
        address tokenIn;
        address creator;
        bytes32 cardId;
        uint256 maxFee; // token fee on the full amountIn (what was pulled on top)
        uint256 inBase; // router's tokenIn balance before the pull (never touched)
        uint256 received; // tokenIn that arrived from the pull
        uint256 spent; // tokenIn the target took
        uint256 fee; // token fee charged on `spent`
        uint256 creatorCut;
        EthLeg eth;
    }

    /// @dev The ETH side of a call: msg.value split into what is forwarded and the most fee it
    /// carries, then what the target kept and the fee actually charged.
    struct EthLeg {
        uint256 base; // router's ETH balance excluding this call's msg.value
        uint256 forwarded;
        uint256 maxFee;
        uint256 spent;
        uint256 fee;
        uint256 creatorCut;
    }

    /// @param owner_ Admin allowed to manage allowed calls, fees, the treasury and the pause.
    /// @param treasury_ Recipient of the treasury share of fees.
    /// @param feeBps_ Commission in bps of the amount spent (<= 500).
    /// @param creatorShareBps_ Creator's share of the fee in bps (<= 10000).
    constructor(address owner_, address treasury_, uint16 feeBps_, uint16 creatorShareBps_) Ownable(owner_) {
        feeVault = new JebiFeeVault();
        _setTreasury(treasury_);
        _setFee(feeBps_, creatorShareBps_);
    }

    /// @dev Accepts ETH only while a call is in progress (a target's refund or output). Stray
    /// transfers revert instead of getting stuck.
    receive() external payable {
        if (!_reentrancyGuardEntered()) revert UnexpectedEther();
    }

    // ---------------------------------------------------------------- views

    /// @notice Withdrawable token fee balance of `account` (held by `feeVault`).
    function claimableToken(address token, address account) external view returns (uint256) {
        return feeVault.claimable(token, account);
    }

    /// @notice ETH: the msg.value for `route` / `pay` so the target or recipient gets exactly `amount`.
    /// @dev Worst case for `route`: the fee is charged on what the target keeps, so a target that
    /// refunds part of the value also refunds the matching part of the fee. Rounded down, which
    /// keeps `quote(amount).total` forwarding exactly `amount` (dust below 1/feeBps wei pays no fee).
    /// @return fee Commission on top of `amount`.
    /// @return total `amount + fee`.
    function quote(uint256 amount) public view returns (uint256 fee, uint256 total) {
        fee = (amount * feeBps) / BPS;
        total = amount + fee;
    }

    /// @notice Tokens: what `routeToken` pulls so the target may spend up to `amount`.
    /// @dev Worst case: the fee is charged on what the target actually spends and the rest comes
    /// back. Rounded up (any non-zero spend pays at least 1 unit while `feeBps > 0`), so approve
    /// the router for exactly this `total`.
    function quoteToken(uint256 amount) public view returns (uint256 fee, uint256 total) {
        fee = _feeUp(amount);
        total = amount + fee;
    }

    // ---------------------------------------------------------------- ETH entry points

    /// @notice Call allowed (`target`, selector of `data`) with `msg.value` minus the quoted fee.
    /// @dev The fee is `min(quoted, ceil(spent * feeBps / 10000))` where `spent` is the value the
    /// target did not send back; ETH the target sends back is refunded with the unearned fee. A
    /// zero-value call is valid and charges nothing (free mints). Empty calldata is refused: plain
    /// ETH sends go through `pay`. Reverts bubble up the target's revert data.
    /// @param target Contract to call; (target, selector) must be allowed.
    /// @param data Calldata for `target` (at least a selector).
    /// @param creator Card creator credited with their share of the fee; address(0) for none.
    /// @param cardId Opaque card identifier, echoed in `CallRouted`.
    /// @param maxFeeBps Reverts if `feeBps` is above this (pass the fee you quoted).
    /// @return result The target's return data.
    function route(address target, bytes calldata data, address creator, bytes32 cardId, uint16 maxFeeBps)
        external
        payable
        nonReentrant
        whenNotPaused
        returns (bytes memory result)
    {
        bytes4 selector = _checkCall(target, data);
        _checkFeeAndCreator(maxFeeBps, creator);
        EthLeg memory e = _ethLeg();
        (address watch, uint256 watchBase) = _snapshotWatch(target, address(0));

        result = Address.functionCallWithValue(target, data, e.forwarded);

        _checkWatch(watch, watchBase);
        _settleEth(e, creator);
        emit CallRouted(msg.sender, target, creator, cardId, selector, e.spent, e.fee, e.creatorCut);
    }

    /// @notice Send `msg.value - fee` of plain ETH to `recipient`, charging the commission.
    /// @param recipient Any address except zero, the router and its fee vault.
    /// @param creator Card creator credited with their share of the fee; address(0) for none.
    /// @param cardId Opaque card identifier, echoed in `Paid`.
    /// @param maxFeeBps Reverts if `feeBps` is above this.
    function pay(address recipient, address creator, bytes32 cardId, uint16 maxFeeBps)
        external
        payable
        nonReentrant
        whenNotPaused
    {
        if (recipient == address(0) || recipient == address(this) || recipient == address(feeVault)) {
            revert InvalidRecipient(recipient);
        }
        if (msg.value == 0) revert ZeroAmount();
        _checkFeeAndCreator(maxFeeBps, creator);
        (uint256 forwarded, uint256 fee) = _ethSplit(msg.value);
        uint256 creatorCut = _creditEth(fee, creator);
        emit Paid(msg.sender, recipient, creator, cardId, forwarded, fee, creatorCut);
        Address.sendValue(payable(recipient), forwarded);
    }

    // ---------------------------------------------------------------- token entry points

    /// @notice Execute a token-spending call on allowed (`target`, selector of `data`), charging
    /// the commission in `tokenIn` on the amount the target actually spends.
    /// @dev Approve this router (not the target) for `quoteToken(amountIn).total`. The router pulls
    /// that, approves the target for what arrived minus the fee, calls it, resets the approval, and
    /// returns to msg.sender: leftover `tokenIn` plus the unearned fee, the balance gain of every
    /// token in `sweep` (outputs the target sent to the router as msg.sender), and any ETH that
    /// came back. A call that leaves a watched balance below its snapshot reverts.
    /// @param target Contract to call; must not be `tokenIn`, a sweep token, Permit2, the router or its vault.
    /// @param data Calldata for `target`; (target, selector) must be allowed.
    /// @param tokenIn ERC-20 the call spends.
    /// @param amountIn Most `tokenIn` the target may spend (the fee is pulled on top).
    /// @param sweep Up to MAX_SWEEP output tokens to return to msg.sender (balance delta).
    /// @param creator Card creator credited with their share of the fee; address(0) for none.
    /// @param cardId Opaque card identifier, echoed in `TokenCallRouted`.
    /// @param maxFeeBps Reverts if `feeBps` is above this.
    /// @return result The target's return data.
    function routeToken(
        address target,
        bytes calldata data,
        address tokenIn,
        uint256 amountIn,
        address[] calldata sweep,
        address creator,
        bytes32 cardId,
        uint16 maxFeeBps
    ) external payable nonReentrant whenNotPaused returns (bytes memory result) {
        Route memory r = _newRoute(target, data, tokenIn, amountIn, sweep, creator, cardId, maxFeeBps);
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn + r.maxFee);
        result = _execute(r, data, sweep);
    }

    /// @notice `routeToken` funded by a Permit2 signature instead of an allowance to the router.
    /// @dev The user signs a Permit2 `PermitTransferFrom` with spender = this router, token =
    /// `tokenIn` and amount >= `quoteToken(amountIn).total` (the router requests exactly the total).
    /// Permit2 verifies the signature against msg.sender as owner, so a signature can only be used
    /// by its signer, through this router, once (Permit2 nonce). Requires the one-time
    /// `token.approve(PERMIT2, …)` that Permit2 itself needs.
    function routeTokenPermit2(
        address target,
        bytes calldata data,
        uint256 amountIn,
        ISignatureTransfer.PermitTransferFrom calldata permit,
        bytes calldata signature,
        address[] calldata sweep,
        address creator,
        bytes32 cardId,
        uint16 maxFeeBps
    ) external payable nonReentrant whenNotPaused returns (bytes memory result) {
        Route memory r = _newRoute(target, data, permit.permitted.token, amountIn, sweep, creator, cardId, maxFeeBps);
        uint256 total = amountIn + r.maxFee;
        if (permit.permitted.amount < total) revert PermitAmountTooLow(permit.permitted.amount, total);
        ISignatureTransfer(PERMIT2).permitTransferFrom(
            permit,
            ISignatureTransfer.SignatureTransferDetails({to: address(this), requestedAmount: total}),
            msg.sender,
            signature
        );
        result = _execute(r, data, sweep);
    }

    // ---------------------------------------------------------------- withdrawals (never paused)

    /// @notice Pull the caller's entire claimable ETH fee balance.
    function withdraw() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        claimable[msg.sender] = 0;
        totalClaimable -= amount;
        emit Withdrawn(msg.sender, amount);
        Address.sendValue(payable(msg.sender), amount);
    }

    /// @notice Pull the caller's entire claimable balance of `token` (paid out by `feeVault`).
    function withdrawToken(address token) external nonReentrant {
        uint256 amount = feeVault.release(token, msg.sender);
        if (amount == 0) revert NothingToWithdraw();
        emit TokenWithdrawn(token, msg.sender, amount);
    }

    // ---------------------------------------------------------------- owner

    /// @notice Allow or disallow calling `selector` on `target`.
    /// @dev Allowing requires a contract other than the router, its vault and Permit2, a non-zero
    /// selector, and a selector outside the token transfer/approval/permit/withdraw family.
    function setCall(address target, bytes4 selector, bool allowed) external onlyOwner {
        _setCall(target, selector, allowed);
    }

    /// @notice Batch `setCall`: `targets[i]` with `selectors[i]`.
    function setCalls(address[] calldata targets, bytes4[] calldata selectors, bool allowed) external onlyOwner {
        if (targets.length != selectors.length) revert LengthMismatch();
        for (uint256 i = 0; i < targets.length; i++) {
            _setCall(targets[i], selectors[i], allowed);
        }
    }

    /// @notice Set the extra watched token of `target` (address(0) clears it). Use it for targets
    /// that pull a payment token from msg.sender without an allowance, so no call can make them
    /// spend a balance of that token stranded on the router.
    function setWatchToken(address target, address token) external onlyOwner {
        if (target == address(0)) revert ZeroAddress();
        if (token != address(0) && token.code.length == 0) revert InvalidToken(token);
        watchToken[target] = token;
        emit WatchTokenSet(target, token);
    }

    /// @notice Update the commission (<= 500 bps) and the creator's share of it (<= 10000 bps).
    /// Signed transactions carry `maxFeeBps`, so a raise only applies to transactions built after it.
    function setFee(uint16 feeBps_, uint16 creatorShareBps_) external onlyOwner {
        _setFee(feeBps_, creatorShareBps_);
    }

    /// @notice Update the treasury. Balances already credited to the old treasury stay claimable by it.
    function setTreasury(address treasury_) external onlyOwner {
        _setTreasury(treasury_);
    }

    /// @notice Stop `route`, `pay` and the token routes. Withdrawals keep working.
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Resume routing.
    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Move an ERC-20 stranded on the router (e.g. an output of a `route` call sent to
    /// msg.sender). The router holds no fees (the vault does), so this cannot touch them.
    function rescueERC20(address token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        IERC20(token).safeTransfer(to, amount);
        emit Rescued(token, to, amount);
    }

    /// @notice Move an ERC-721 that landed on the router with a plain `transferFrom`.
    function rescueERC721(address token, uint256 tokenId, address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        IERC721(token).transferFrom(address(this), to, tokenId);
        emit RescuedERC721(token, to, tokenId);
    }

    /// @notice Send ETH held above the sum of `claimable` (forced transfers) to `to`.
    function rescueETH(address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 bal = address(this).balance;
        if (bal <= totalClaimable) revert NothingToRescue();
        uint256 amount = bal - totalClaimable;
        emit RescuedETH(to, amount);
        Address.sendValue(payable(to), amount);
    }

    /// @notice Disabled: the router must always have an owner (allowed calls, pause).
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    // ---------------------------------------------------------------- internals: token routes

    function _newRoute(
        address target,
        bytes calldata data,
        address tokenIn,
        uint256 amountIn,
        address[] calldata sweep,
        address creator,
        bytes32 cardId,
        uint16 maxFeeBps
    ) private view returns (Route memory r) {
        r.selector = _checkCall(target, data);
        _checkFeeAndCreator(maxFeeBps, creator);
        if (amountIn == 0) revert ZeroAmount();
        if (
            tokenIn == address(0) || tokenIn == address(this) || tokenIn == address(feeVault)
                || tokenIn.code.length == 0
        ) revert InvalidToken(tokenIn);
        if (tokenIn == target) revert TargetNotAllowed(target);
        if (sweep.length > MAX_SWEEP) revert TooManySweepTokens(sweep.length);
        for (uint256 i = 0; i < sweep.length; i++) {
            address t = sweep[i];
            if (t == target) revert TargetNotAllowed(target);
            if (t == address(0) || t == address(this) || t.code.length == 0) revert InvalidToken(t);
        }
        r.target = target;
        r.tokenIn = tokenIn;
        r.creator = creator;
        r.cardId = cardId;
        r.maxFee = _feeUp(amountIn);
        r.inBase = IERC20(tokenIn).balanceOf(address(this));
    }

    /// @dev Runs after the pull.
    function _execute(Route memory r, bytes calldata data, address[] calldata sweep)
        private
        returns (bytes memory result)
    {
        // Measure what arrived: a fee-on-transfer token delivers less; the fee is held back from it.
        uint256 bal = IERC20(r.tokenIn).balanceOf(address(this));
        r.received = bal > r.inBase ? bal - r.inBase : 0;
        if (r.received <= r.maxFee) revert ReceivedTooLittle(r.received, r.maxFee);
        uint256 approved = r.received - r.maxFee;

        r.eth = _ethLeg();

        // Snapshots, taken after the pull: outputs to sweep, and the target's watched token
        // (unless it is tokenIn, whose balance is checked below anyway).
        uint256[] memory snaps = new uint256[](sweep.length);
        for (uint256 i = 0; i < sweep.length; i++) {
            snaps[i] = IERC20(sweep[i]).balanceOf(address(this));
        }
        (address watch, uint256 watchBase) = _snapshotWatch(r.target, r.tokenIn);

        IERC20(r.tokenIn).forceApprove(r.target, approved);
        result = Address.functionCallWithValue(r.target, data, r.eth.forwarded);
        IERC20(r.tokenIn).forceApprove(r.target, 0);

        _checkWatch(watch, watchBase);
        _settleToken(r, approved);
        for (uint256 i = 0; i < sweep.length; i++) {
            if (sweep[i] == r.tokenIn || _seenBefore(sweep, i)) continue;
            _sendDelta(sweep[i], snaps[i]);
        }
        _settleEth(r.eth, r.creator);
        _emitTokenCallRouted(r);
    }

    /// @dev Charges the token fee on what the target spent and returns the rest of tokenIn.
    function _settleToken(Route memory r, uint256 approved) private {
        uint256 bal = IERC20(r.tokenIn).balanceOf(address(this));
        if (bal < r.inBase) revert BalanceDecreased(r.tokenIn);
        uint256 avail = bal - r.inBase;
        r.spent = r.received > avail ? r.received - avail : 0;
        // A target that pulls without an allowance must not take more than was approved.
        if (r.spent > approved) revert SpentTooMuch(r.spent, approved);
        r.fee = Math.min(r.maxFee, _feeUp(r.spent));
        if (r.fee > 0) {
            uint256 vaultBefore = IERC20(r.tokenIn).balanceOf(address(feeVault));
            IERC20(r.tokenIn).safeTransfer(address(feeVault), r.fee);
            (, r.creatorCut) = feeVault.credit(r.tokenIn, vaultBefore, r.creator, creatorShareBps, treasury);
        }
        uint256 refund = avail - r.fee;
        if (refund > 0) {
            IERC20(r.tokenIn).safeTransfer(msg.sender, refund);
            emit Swept(msg.sender, r.tokenIn, refund);
        }
    }

    function _emitTokenCallRouted(Route memory r) private {
        emit TokenCallRouted(
            msg.sender,
            r.target,
            r.creator,
            r.cardId,
            r.selector,
            r.tokenIn,
            r.spent,
            r.fee,
            r.creatorCut,
            r.eth.spent,
            r.eth.fee
        );
    }

    function _sendDelta(address token, uint256 base) private {
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal < base) revert BalanceDecreased(token);
        if (bal > base) {
            uint256 amount = bal - base;
            IERC20(token).safeTransfer(msg.sender, amount);
            emit Swept(msg.sender, token, amount);
        }
    }

    function _seenBefore(address[] calldata list, uint256 i) private pure returns (bool) {
        for (uint256 j = 0; j < i; j++) {
            if (list[j] == list[i]) return true;
        }
        return false;
    }

    // ---------------------------------------------------------------- internals: checks

    function _checkCall(address target, bytes calldata data) private view returns (bytes4 selector) {
        if (data.length < 4) revert MissingSelector();
        selector = bytes4(data[:4]);
        if (
            target == address(this) || target == PERMIT2 || target == address(feeVault)
                || !allowedCall[target][selector]
        ) revert CallNotAllowed(target, selector);
        if (target.code.length == 0) revert NotAContract(target);
    }

    function _checkFeeAndCreator(uint16 maxFeeBps, address creator) private view {
        if (feeBps > maxFeeBps) revert FeeAboveMax(feeBps, maxFeeBps);
        if (creator == address(this) || creator == address(feeVault)) revert InvalidCreator(creator);
    }

    function _snapshotWatch(address target, address skip) private view returns (address watch, uint256 base) {
        watch = watchToken[target];
        if (watch == address(0) || watch == skip) return (address(0), 0);
        base = IERC20(watch).balanceOf(address(this));
    }

    function _checkWatch(address watch, uint256 base) private view {
        if (watch != address(0) && IERC20(watch).balanceOf(address(this)) < base) revert BalanceDecreased(watch);
    }

    /// @dev Token selectors that move or approve a holder's assets, and helpers that can chain
    /// them. Never allowable: through the router they would act on allowances given to it.
    function _isForbiddenSelector(bytes4 s) private pure returns (bool) {
        return s == 0x095ea7b3 // approve(address,uint256)
            || s == 0xa9059cbb // transfer(address,uint256)
            || s == 0x23b872dd // transferFrom(address,address,uint256)
            || s == 0x39509351 // increaseAllowance(address,uint256)
            || s == 0xd505accf // permit(address,address,uint256,uint256,uint8,bytes32,bytes32) (EIP-2612)
            || s == 0x79cc6790 // burnFrom(address,uint256)
            || s == 0x4000aea0 // transferAndCall(address,uint256,bytes) (ERC-677)
            || s == 0x9bd9bbc6 // send(address,uint256,bytes) (ERC-777)
            || s == 0x62ad1b83 // operatorSend(address,address,uint256,bytes,bytes) (ERC-777)
            || s == 0x959b8c3f // authorizeOperator(address) (ERC-777)
            || s == 0xa22cb465 // setApprovalForAll(address,bool)
            || s == 0x42842e0e // safeTransferFrom(address,address,uint256)
            || s == 0xb88d4fde // safeTransferFrom(address,address,uint256,bytes)
            || s == 0xf242432a // safeTransferFrom(address,address,uint256,uint256,bytes) (ERC-1155)
            || s == 0x2eb2c2d6 // safeBatchTransferFrom(address,address,uint256[],uint256[],bytes) (ERC-1155)
            || s == 0xb460af94 // withdraw(uint256,address,address) (ERC-4626)
            || s == 0xba087652 // redeem(uint256,address,address) (ERC-4626)
            || s == 0xac9650d8; // multicall(bytes[])
    }

    // ---------------------------------------------------------------- internals: fees

    /// @dev Token fee on `amount`, rounded up.
    function _feeUp(uint256 amount) private view returns (uint256) {
        if (amount == 0 || feeBps == 0) return 0;
        return Math.ceilDiv(amount * feeBps, BPS);
    }

    /// @dev Splits msg.value into the forwarded amount and the most fee it can carry
    /// (`value = forwarded + floor(forwarded * feeBps / 10000)`, the inverse of `quote`).
    function _ethSplit(uint256 value) private view returns (uint256 forwarded, uint256 maxFee) {
        uint256 bps = feeBps;
        maxFee = (value * bps) / (BPS + bps);
        forwarded = value - maxFee;
    }

    /// @dev Opens the ETH leg of this call (msg.value) before the target is called.
    function _ethLeg() private view returns (EthLeg memory e) {
        e.base = address(this).balance - msg.value;
        (e.forwarded, e.maxFee) = _ethSplit(msg.value);
    }

    /// @dev After an ETH-forwarding call: charges the fee on what the target kept and returns
    /// everything else that arrived for this call (refund, unearned fee, ETH outputs) to msg.sender.
    /// `ceil(forwarded * feeBps / 10000) >= maxFee` always holds, so a target that keeps all of
    /// `forwarded` pays exactly `maxFee` (V1 parity).
    function _settleEth(EthLeg memory e, address creator) private {
        uint256 bal = address(this).balance;
        uint256 kept = e.base + e.maxFee;
        if (bal < kept) revert BalanceDecreased(address(0));
        uint256 returned = bal - kept;
        e.spent = e.forwarded > returned ? e.forwarded - returned : 0;
        e.fee = Math.min(e.maxFee, _feeUp(e.spent));
        e.creatorCut = _creditEth(e.fee, creator);
        uint256 payout = bal - e.base - e.fee;
        if (payout > 0) Address.sendValue(payable(msg.sender), payout);
    }

    function _creditEth(uint256 fee, address creator) private returns (uint256 creatorCut) {
        if (fee == 0) return 0;
        if (creator != address(0)) {
            creatorCut = (fee * creatorShareBps) / BPS;
            claimable[creator] += creatorCut;
        }
        claimable[treasury] += fee - creatorCut;
        totalClaimable += fee;
    }

    // ---------------------------------------------------------------- internals: config

    function _setCall(address target, bytes4 selector, bool allowed) private {
        if (allowed) {
            if (target == address(this) || target == PERMIT2 || target == address(feeVault)) {
                revert TargetNotAllowed(target);
            }
            if (target.code.length == 0) revert NotAContract(target);
            if (selector == bytes4(0) || _isForbiddenSelector(selector)) revert ForbiddenSelector(selector);
        }
        allowedCall[target][selector] = allowed;
        emit CallAllowed(target, selector, allowed);
    }

    function _setFee(uint16 feeBps_, uint16 creatorShareBps_) private {
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh(feeBps_);
        if (creatorShareBps_ > BPS) revert CreatorShareTooHigh(creatorShareBps_);
        feeBps = feeBps_;
        creatorShareBps = creatorShareBps_;
        emit FeeUpdated(feeBps_, creatorShareBps_);
    }

    function _setTreasury(address treasury_) private {
        if (treasury_ == address(0)) revert ZeroAddress();
        if (treasury_ == address(this) || treasury_ == address(feeVault)) revert InvalidTreasury(treasury_);
        treasury = treasury_;
        emit TreasuryUpdated(treasury_);
    }
}
