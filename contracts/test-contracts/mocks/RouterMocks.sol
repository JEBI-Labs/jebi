// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IJebiRouter {
    function route(address target, bytes calldata data, address creator, bytes32 cardId, uint16 maxFeeBps)
        external
        payable
        returns (bytes memory);
    function pay(address recipient, address creator, bytes32 cardId, uint16 maxFeeBps) external payable;
    function withdraw() external;
}

/// @notice Well-behaved route target: records calls, can refund part of msg.value
/// and can revert in both string and custom-error flavours.
contract MockTarget {
    error Nope(uint256 code);

    uint256 public calls;
    uint256 public lastValue;
    address public lastCaller;

    /// @dev Payable action; sends `refund` wei back to the caller (the router).
    function buy(uint256 refund) external payable returns (uint256) {
        calls++;
        lastValue = msg.value;
        lastCaller = msg.sender;
        if (refund > 0) {
            (bool ok, ) = msg.sender.call{value: refund}("");
            require(ok, "refund failed");
        }
        return calls;
    }

    /// @dev Non-payable action, routable with msg.value == 0.
    function ping() external returns (uint256) {
        calls++;
        lastCaller = msg.sender;
        return calls;
    }

    function failString() external payable {
        revert("target says no");
    }

    function failCustom() external payable {
        revert Nope(42);
    }

    function failEmpty() external payable {
        revert();
    }
}

/// @notice Route target / pay recipient that tries to re-enter the router.
contract ReentrantTarget {
    IJebiRouter public immutable router;
    /// @dev 0 = route, 1 = pay, 2 = withdraw.
    uint8 public mode;

    constructor(address router_) {
        router = IJebiRouter(router_);
    }

    function setMode(uint8 mode_) external {
        mode = mode_;
    }

    function attack() external payable {
        _reenter();
    }

    receive() external payable {
        _reenter();
    }

    function _reenter() private {
        if (mode == 0) {
            router.route(address(this), abi.encodeCall(this.attack, ()), address(0), bytes32(0), 500);
        } else if (mode == 1) {
            router.pay{value: 1}(address(this), address(0), bytes32(0), 500);
        } else {
            router.withdraw();
        }
    }
}

/// @notice A creator contract that tries to re-enter withdraw() from its receive hook.
contract ReentrantWithdrawer {
    IJebiRouter public immutable router;
    uint256 public received;

    constructor(address router_) {
        router = IJebiRouter(router_);
    }

    function pull() external {
        router.withdraw();
    }

    receive() external payable {
        received += msg.value;
        router.withdraw();
    }
}
