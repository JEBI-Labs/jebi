// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

interface IProofPassGates {
    function passed(bytes32 gate, address account) external view returns (bool);
    function gates(bytes32 gate)
        external
        view
        returns (address verifier, address signer, bytes32 scope, bytes32 question, bytes32 statusKey);
}

/// @title JebiDemoKRW (dKRW): a TEST token that counts in Korean won, for JEBI's demo cards.
/// @notice Not a stablecoin: nothing backs it, it cannot be redeemed and it has no value. Only
/// wallets that passed `gate` in JebiProofPass (holders of a Korean mobile ID, one wallet per
/// person) can buy it or take the airdrop. Once received it moves like any ERC-20.
///
/// The price is won per ETH (ETH/USDT times Upbit's KRW/USDT), read by JEBI's server and signed for
/// a few minutes by the gate's signer in JebiProofPass. That signer sets the price, so it is trusted
/// for it. Testnet contract, not audited by a third party.
contract JebiDemoKRW is ERC20, EIP712, Ownable {
    IProofPassGates public immutable pass;
    /// @notice The question a buyer answered (JebiProofPass gate).
    bytes32 public immutable gate;

    /// @notice Share of the ETH paid that goes to the card's creator: 1%.
    uint256 public constant COMMISSION_BPS = 100;
    uint256 public constant AIRDROP_AMOUNT = 10_000e18;
    uint256 public constant AIRDROP_PEOPLE = 1_000;
    /// @dev A signed price can never be valid for longer than this.
    uint256 private constant MAX_RATE_AGE = 15 minutes;

    bytes32 public constant RATE_TYPEHASH = keccak256("Rate(uint256 krwPerEth,uint256 deadline)");

    mapping(address account => bool) public claimed;
    uint256 public airdropped;

    event Bought(address indexed to, address indexed referrer, uint256 paid, uint256 krwPerEth, uint256 amount, uint256 commission);
    event Airdropped(address indexed to, uint256 amount);

    error NotProven();
    error NothingPaid();
    error RateExpired();
    error BadRate();
    error AlreadyClaimed();
    error AirdropOver();

    constructor(address owner_, address pass_, bytes32 gate_)
        ERC20("JEBI Demo KRW", "dKRW")
        EIP712("JebiDemoKRW", "1")
        Ownable(owner_)
    {
        pass = IProofPassGates(pass_);
        gate = gate_;
    }

    /// @notice Pay ETH, receive dKRW at the signed price.
    /// @param to Receives the dKRW; must have passed the gate.
    /// @param referrer The card's creator, paid COMMISSION_BPS of the ETH. None for zero or `to`.
    /// @param rate abi.encode(uint256 krwPerEth, uint256 deadline, bytes signature)
    function buy(address to, address referrer, bytes calldata rate) external payable returns (uint256 amount) {
        if (!pass.passed(gate, to)) revert NotProven();
        if (msg.value == 0) revert NothingPaid();
        uint256 krwPerEth = _checkRate(rate);

        amount = msg.value * krwPerEth;
        uint256 commission;
        if (referrer != address(0) && referrer != to) commission = (msg.value * COMMISSION_BPS) / 10_000;
        _mint(to, amount);
        emit Bought(to, referrer, msg.value, krwPerEth, amount, commission);
        if (commission != 0) Address.sendValue(payable(referrer), commission);
    }

    /// @notice AIRDROP_AMOUNT once per wallet, so once per person, for the first AIRDROP_PEOPLE.
    function claimAirdrop() external {
        if (!pass.passed(gate, msg.sender)) revert NotProven();
        if (claimed[msg.sender]) revert AlreadyClaimed();
        if (airdropped == AIRDROP_PEOPLE) revert AirdropOver();
        claimed[msg.sender] = true;
        airdropped++;
        _mint(msg.sender, AIRDROP_AMOUNT);
        emit Airdropped(msg.sender, AIRDROP_AMOUNT);
    }

    /// @notice The test ETH paid, less commissions.
    function withdraw() external onlyOwner {
        Address.sendValue(payable(owner()), address(this).balance);
    }

    function _checkRate(bytes calldata rate) private view returns (uint256 krwPerEth) {
        uint256 deadline;
        bytes memory signature;
        (krwPerEth, deadline, signature) = abi.decode(rate, (uint256, uint256, bytes));
        if (block.timestamp > deadline || deadline > block.timestamp + MAX_RATE_AGE) revert RateExpired();
        (, address signer,,,) = pass.gates(gate);
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(RATE_TYPEHASH, krwPerEth, deadline)));
        if (krwPerEth == 0 || ECDSA.recover(digest, signature) != signer) revert BadRate();
    }
}
