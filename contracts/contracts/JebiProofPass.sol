// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice A KProof verifier (Masse Labs, bb "HonkVerifier") on GIWA.
interface IKProofVerifier {
    function verify(bytes calldata proof, bytes32[] calldata publicInputs) external view returns (bool);
}

/// @title JebiProofPass: which wallets belong to a person who proved something with KProof.
/// @notice A gate is one question ("born in 2007 or earlier?"). A person answers it on their phone
/// with a zero-knowledge proof from their Korean mobile ID. This contract checks the proof with
/// KProof's own verifier and marks one wallet as passed. No name, birth date or address reaches the
/// chain: only the question's hash and two one-way numbers that are the same each time one person
/// answers one gate, which is how a person gets one wallet per gate.
///
/// Any contract can ask `passed(gate, wallet)`; JebiTicket is the first.
///
/// A KProof proof does not name a wallet, so a copied proof could be sent for another wallet. The
/// gate's signer (JEBI's server, which made the request for one wallet) therefore signs the wallet
/// together with the proof's public inputs, and checks that the proof is from today. The signer
/// alone can pass nobody: the proof is still verified here. The owner can replace a gate's verifier
/// and signer, so the owner is trusted.
///
/// Works with KProof's birth-date and region circuits, which share one public input layout.
/// Testnet contract, not audited by a third party.
contract JebiProofPass is Ownable2Step, EIP712 {
    struct Gate {
        /// KProof's verifier of the circuit.
        address verifier;
        /// Signs which wallet a proof is for.
        address signer;
        /// keccak256 of the scope string the proof is made for.
        bytes32 scope;
        /// Hash of the asked condition set (birth-date circuit) or region set (region circuit).
        bytes32 question;
        /// Hash of the key KProof signs a mobile ID's status with.
        bytes32 statusKey;
    }

    // Public input layout (each hash is 32 inputs of one byte): scope, nullifier (name and birth
    // date), question, nullifier (holder of the ID), then the proof's date and the status key.
    uint256 private constant INPUTS = 130;
    uint256 private constant AT_PERSON = 32;
    uint256 private constant AT_QUESTION = 64;
    uint256 private constant AT_HOLDER = 96;
    uint256 private constant AT_STATUS_KEY = 129;

    bytes32 public constant PASS_TYPEHASH =
        keccak256("Pass(bytes32 gate,address account,bytes32 inputsHash,uint256 deadline)");

    mapping(bytes32 gate => Gate) public gates;
    /// @notice When `account` passed `gate` (0 = it did not).
    mapping(bytes32 gate => mapping(address account => uint256)) public passedAt;
    /// @notice Numbers already used in a gate: the person behind them has a wallet there.
    mapping(bytes32 gate => mapping(bytes32 nullifier => bool)) public used;

    event GateSet(bytes32 indexed gate, address verifier, address signer, bytes32 scope, bytes32 question, bytes32 statusKey);
    event Passed(bytes32 indexed gate, address indexed account);

    error ZeroValue();
    error QuestionIsFixed();
    error UnknownGate();
    error AlreadyPassed();
    error PersonAlreadyPassed();
    error WrongProof();
    error Expired();
    error BadSignature();
    error RenounceDisabled();

    constructor(address owner_) Ownable(owner_) EIP712("JebiProofPass", "1") {}

    /// @notice Whether the person behind `account` passed `gate`.
    function passed(bytes32 gate, address account) external view returns (bool) {
        return passedAt[gate][account] != 0;
    }

    /// @notice Record that `account` passed `gate`. Anyone may send it (a relayer can pay the gas).
    /// @param signature The gate signer's EIP-712 `Pass`.
    function pass(
        bytes32 gate,
        address account,
        bytes calldata proof,
        bytes32[] calldata inputs,
        uint256 deadline,
        bytes calldata signature
    ) external {
        Gate memory g = gates[gate];
        if (g.verifier == address(0)) revert UnknownGate();
        if (block.timestamp > deadline) revert Expired();
        if (passedAt[gate][account] != 0) revert AlreadyPassed();
        if (
            inputs.length != INPUTS || _word(inputs, 0) != g.scope || _word(inputs, AT_QUESTION) != g.question
                || inputs[AT_STATUS_KEY] != g.statusKey
        ) revert WrongProof();

        bytes32 person = _word(inputs, AT_PERSON);
        bytes32 holder = _word(inputs, AT_HOLDER);
        if (used[gate][person] || used[gate][holder]) revert PersonAlreadyPassed();

        bytes32 digest = _hashTypedDataV4(
            keccak256(abi.encode(PASS_TYPEHASH, gate, account, keccak256(abi.encodePacked(inputs)), deadline))
        );
        if (ECDSA.recover(digest, signature) != g.signer) revert BadSignature();
        if (!IKProofVerifier(g.verifier).verify(proof, inputs)) revert WrongProof();

        used[gate][person] = true;
        used[gate][holder] = true;
        passedAt[gate][account] = block.timestamp;
        emit Passed(gate, account);
    }

    /// @notice Add a gate, or replace the verifier, signer or status key of one. What a gate asks
    /// (scope and question) never changes: a new question is a new gate.
    function setGate(bytes32 gate, Gate calldata g) external onlyOwner {
        if (
            g.verifier == address(0) || g.signer == address(0) || g.scope == bytes32(0) || g.question == bytes32(0)
                || g.statusKey == bytes32(0)
        ) revert ZeroValue();
        Gate storage old = gates[gate];
        if (old.verifier != address(0) && (old.scope != g.scope || old.question != g.question)) revert QuestionIsFixed();
        gates[gate] = g;
        emit GateSet(gate, g.verifier, g.signer, g.scope, g.question, g.statusKey);
    }

    /// @notice Disabled: a gate must stay repairable.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    /// @dev 32 inputs of one byte each, as one word.
    function _word(bytes32[] calldata inputs, uint256 at) private pure returns (bytes32) {
        uint256 w;
        for (uint256 i = 0; i < 32; i++) {
            uint256 b = uint256(inputs[at + i]);
            if (b > 0xff) revert WrongProof();
            w = (w << 8) | b;
        }
        return bytes32(w);
    }
}
