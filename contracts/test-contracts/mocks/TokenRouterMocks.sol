// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Plain mintable ERC-20 with configurable decimals.
contract MockERC20 is ERC20 {
    uint8 private immutable _dec;

    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        _dec = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Burns 1% of every transfer (fee-on-transfer).
contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Fee Token", "FOT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 burn = value / 100;
            super._update(from, address(0), burn);
            value -= burn;
        }
        super._update(from, to, value);
    }
}

/// @notice USDT-style token: no return values, and approve() from non-zero to non-zero reverts.
contract NoReturnToken {
    string public constant name = "No Return";
    string public constant symbol = "NRT";
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function transfer(address to, uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }

    function transferFrom(address from, address to, uint256 amount) external {
        require(balanceOf[from] >= amount, "balance");
        require(allowance[from][msg.sender] >= amount, "allowance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external {
        require(amount == 0 || allowance[msg.sender][spender] == 0, "USDT approve");
        allowance[msg.sender][spender] = amount;
    }
}

interface IRouterV2 {
    function routeToken(
        address target,
        bytes calldata data,
        address tokenIn,
        uint256 amountIn,
        address[] calldata sweep,
        address creator,
        bytes32 cardId,
        uint16 maxFeeBps
    ) external payable returns (bytes memory);
    function withdrawToken(address token) external;
    function withdraw() external;
}

/// @notice ERC-20 whose transferFrom tries to re-enter the router (mode 0 = routeToken, 1 = withdrawToken).
contract ReentrantToken is ERC20 {
    IRouterV2 public router;
    address public target;
    bool public armed;
    uint8 public mode;

    constructor() ERC20("Reentrant", "RE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(address router_, address target_, uint8 mode_) external {
        router = IRouterV2(router_);
        target = target_;
        mode = mode_;
        armed = true;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (armed) {
            armed = false;
            if (mode == 0) {
                router.routeToken(target, abi.encodeWithSelector(MockTokenTarget.fail.selector), address(this), 1, new address[](0), address(0), bytes32(0), 500);
            } else {
                router.withdrawToken(address(this));
            }
        }
        return super.transferFrom(from, to, value);
    }
}

/// @notice A token-spending target in the shape of a swap / launchpad / vault.
contract MockTokenTarget {
    /// @dev Allowance the target had from msg.sender at the moment it was called.
    uint256 public lastAllowance;
    uint256 public lastValue;
    address public lastCaller;

    /// @dev Pull `amountIn` of `tokenIn` from msg.sender and pay `amountOut` of `tokenOut` to msg.sender
    /// (outputs to the caller: needs a sweep when routed).
    function buy(IERC20 tokenIn, uint256 amountIn, MockERC20 tokenOut, uint256 amountOut) external payable {
        lastAllowance = tokenIn.allowance(msg.sender, address(this));
        lastValue = msg.value;
        lastCaller = msg.sender;
        require(tokenIn.transferFrom(msg.sender, address(this), amountIn), "pull");
        tokenOut.mint(msg.sender, amountOut);
    }

    /// @dev Same, but the output goes to an explicit recipient (no sweep needed).
    function buyFor(IERC20 tokenIn, uint256 amountIn, MockERC20 tokenOut, uint256 amountOut, address recipient)
        external
    {
        lastAllowance = tokenIn.allowance(msg.sender, address(this));
        require(tokenIn.transferFrom(msg.sender, address(this), amountIn), "pull");
        tokenOut.mint(recipient, amountOut);
    }

    /// @dev Pull via a no-return token (USDT style).
    function buyNoReturn(NoReturnToken tokenIn, uint256 amountIn, MockERC20 tokenOut, uint256 amountOut) external {
        lastAllowance = tokenIn.allowance(msg.sender, address(this));
        tokenIn.transferFrom(msg.sender, address(this), amountIn);
        tokenOut.mint(msg.sender, amountOut);
    }

    /// @dev Pull, then send `refundWei` of ETH back to the caller.
    function buyWithEthRefund(IERC20 tokenIn, uint256 amountIn, uint256 refundWei) external payable {
        lastValue = msg.value;
        require(tokenIn.transferFrom(msg.sender, address(this), amountIn), "pull");
        (bool ok,) = msg.sender.call{value: refundWei}("");
        require(ok, "refund");
    }

    /// @dev Tries to pull `amount` from `from` (e.g. the router's accrued fees beyond its approval).
    function steal(IERC20 token, address from, uint256 amount) external {
        require(token.transferFrom(from, address(this), amount), "pull");
    }

    function fail() external pure {
        revert("target says no");
    }
}

/// @notice Target that re-enters the router mid-call (0 = routeToken, 1 = withdrawToken, 2 = withdraw).
contract ReentrantTokenTarget {
    IRouterV2 public immutable router;
    uint8 public mode;

    constructor(address router_) {
        router = IRouterV2(router_);
    }

    function setMode(uint8 mode_) external {
        mode = mode_;
    }

    function attack(address token) external payable {
        if (mode == 0) {
            router.routeToken(address(this), abi.encodeCall(this.attack, (token)), token, 1, new address[](0), address(0), bytes32(0), 500);
        } else if (mode == 1) {
            router.withdrawToken(token);
        } else {
            router.withdraw();
        }
    }
}

/// @notice tETH-style token: one trusted spender may pull from anyone without an allowance
/// (SAE's launchpad does this with its tETH).
contract FreePullToken is ERC20 {
    address public trusted;

    constructor() ERC20("Free Pull", "FREE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setTrusted(address t) external {
        trusted = t;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (msg.sender == trusted) {
            _transfer(from, to, value);
            return true;
        }
        return super.transferFrom(from, to, value);
    }
}

/// @notice Launchpad-style target: pulls `amountIn` of a FreePullToken from msg.sender with no
/// allowance and pays `amountOut` of `tokenOut` to msg.sender.
contract FreePullTarget {
    function buy(FreePullToken tokenIn, uint256 amountIn, MockERC20 tokenOut, uint256 amountOut) external {
        tokenIn.transferFrom(msg.sender, address(this), amountIn);
        tokenOut.mint(msg.sender, amountOut);
    }
}
