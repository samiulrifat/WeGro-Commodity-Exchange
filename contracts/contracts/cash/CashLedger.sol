// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";

/// @title CashLedger
/// @notice Each trader's money held by the exchange, in poisha: available to
/// spend or take out, and locked (asked to be taken out, or held for buy orders
/// by the order book, a linked contract). Money enters and leaves only with two different Accounts people:
/// one records a pay-in against the bank statement and another approves it;
/// one pays a withdrawal and records it, and another confirms it. Bank and
/// payment references are kept only as fingerprints, each used once.
contract CashLedger is AccessGuarded {
    struct Balance {
        uint256 available;
        uint256 locked;
    }

    enum DepositStatus {
        None,
        Recorded, // by one Accounts person, waiting for a second
        Approved, // credited
        Rejected
    }

    /// @notice Money a trader paid in, recorded against the bank statement.
    struct Deposit {
        bytes32 participantId;
        uint256 amount;
        bytes32 refHash; // the bank reference's fingerprint
        bytes32 recordedBy;
        bytes32 decidedBy;
        DepositStatus status;
    }

    enum WithdrawalStatus {
        None,
        Requested, // the amount is locked
        Paid, // one Accounts person paid it, waiting for a second
        Confirmed, // the money has left
        Refused, // by Accounts: unlocked
        Cancelled // by the trader, before payment: unlocked
    }

    /// @notice Money a trader asked to take out to their bank account.
    struct Withdrawal {
        bytes32 participantId;
        uint256 amount;
        bytes32 refHash; // the payment reference's fingerprint, once paid
        bytes32 paidBy;
        bytes32 decidedBy;
        WithdrawalStatus status;
    }

    mapping(bytes32 participantId => Balance) private _balances;
    mapping(bytes32 depositId => Deposit) private _deposits;
    mapping(bytes32 withdrawalId => Withdrawal) private _withdrawals;
    /// @notice Bank and payment references already recorded: each is used once.
    mapping(bytes32 refHash => bool) public refUsed;
    /// @notice What the exchange's balance bank accounts must hold: everyone's
    /// balances added up, available and locked, plus the fees the exchange
    /// earned on trades, which stay in those accounts.
    uint256 public total;
    /// @notice The part of `total` that is the exchange's own: both sides' fees
    /// on every trade.
    uint256 public feesEarned;
    /// @notice Contracts allowed to lock and unlock traders' money (the order book).
    mapping(address => bool) public isLinkedContract;

    event DepositRecorded(
        bytes32 indexed depositId, bytes32 indexed participantId, uint256 amount, bytes32 refHash, bytes32 recordedBy
    );
    event DepositApproved(bytes32 indexed depositId, bytes32 indexed participantId, uint256 amount, bytes32 approvedBy);
    event DepositRejected(bytes32 indexed depositId, bytes32 indexed participantId, bytes32 reasonHash, bytes32 rejectedBy);
    event WithdrawalRequested(bytes32 indexed withdrawalId, bytes32 indexed participantId, uint256 amount);
    event WithdrawalCancelled(bytes32 indexed withdrawalId, bytes32 indexed participantId, uint256 amount);
    event WithdrawalRefused(
        bytes32 indexed withdrawalId, bytes32 indexed participantId, bytes32 reasonHash, bytes32 refusedBy
    );
    event PayoutRecorded(bytes32 indexed withdrawalId, bytes32 indexed participantId, bytes32 refHash, bytes32 paidBy);
    event PayoutReturned(bytes32 indexed withdrawalId, bytes32 indexed participantId, bytes32 reasonHash, bytes32 returnedBy);
    event PayoutConfirmed(bytes32 indexed withdrawalId, bytes32 indexed participantId, uint256 amount, bytes32 confirmedBy);
    event LinkedContractSet(address indexed account, bool allowed);
    /// @notice Money held for an order (`ref`) by a linked contract, and released.
    event FundsLocked(bytes32 indexed participantId, bytes32 indexed ref, uint256 amount, address by);
    event FundsUnlocked(bytes32 indexed participantId, bytes32 indexed ref, uint256 amount, address by);
    /// @notice A trade (`ref`) settled: the buyer paid from what was held for
    /// the order and, when that fell short, from their available money...
    event TradePaid(bytes32 indexed participantId, bytes32 indexed ref, uint256 fromLocked, uint256 fromAvailable);
    /// @notice ...the seller was credited the trade's total less their fee...
    event TradeCredited(bytes32 indexed participantId, bytes32 indexed ref, uint256 amount);
    /// @notice ...and both fees went to the exchange.
    event FeesEarned(bytes32 indexed ref, uint256 amount);

    error ZeroValue();
    error NotATrader(bytes32 participantId);
    error DepositExists(bytes32 depositId);
    error DepositNotRecorded(bytes32 depositId);
    error WithdrawalExists(bytes32 withdrawalId);
    error WithdrawalNotRequested(bytes32 withdrawalId);
    error PayoutNotRecorded(bytes32 withdrawalId);
    error RefAlreadyUsed(bytes32 refHash);
    error SamePerson(bytes32 participantId);
    error NotYourWithdrawal(bytes32 withdrawalId);
    error InsufficientBalance(uint256 requested, uint256 available);
    error InsufficientLocked(uint256 requested, uint256 locked);
    error NotAuthorized(address account);
    error Unbalanced(uint256 paid, uint256 credited);

    constructor(AccessRegistry registry_) AccessGuarded(registry_) {}

    // --- Paying in ---

    /// @notice One Accounts person records money a trader paid in, matched to
    /// the bank statement. Nothing is credited until a second one approves.
    function recordDeposit(bytes32 depositId, bytes32 participantId, uint256 amount, bytes32 refHash)
        external
        onlyRole(Roles.ACCOUNTS)
    {
        if (depositId == bytes32(0) || amount == 0 || refHash == bytes32(0)) revert ZeroValue();
        if (_deposits[depositId].status != DepositStatus.None) revert DepositExists(depositId);
        if (!_isTrader(participantId)) revert NotATrader(participantId);
        _useRef(refHash);
        bytes32 by = _callerId();
        _deposits[depositId] = Deposit({
            participantId: participantId,
            amount: amount,
            refHash: refHash,
            recordedBy: by,
            decidedBy: bytes32(0),
            status: DepositStatus.Recorded
        });
        emit DepositRecorded(depositId, participantId, amount, refHash, by);
    }

    /// @notice A second Accounts person approves a recorded pay-in: the trader's
    /// available balance goes up.
    function approveDeposit(bytes32 depositId) external onlyRole(Roles.ACCOUNTS) {
        Deposit storage d = _recorded(depositId);
        bytes32 by = _callerId();
        if (by == d.recordedBy) revert SamePerson(by);
        d.status = DepositStatus.Approved;
        d.decidedBy = by;
        _balances[d.participantId].available += d.amount;
        total += d.amount;
        emit DepositApproved(depositId, d.participantId, d.amount, by);
    }

    /// @notice An Accounts person rejects a recorded pay-in, with the reason's
    /// fingerprint; its reference may be recorded again, correctly.
    function rejectDeposit(bytes32 depositId, bytes32 reasonHash) external onlyRole(Roles.ACCOUNTS) {
        Deposit storage d = _recorded(depositId);
        if (reasonHash == bytes32(0)) revert ZeroValue();
        bytes32 by = _callerId();
        d.status = DepositStatus.Rejected;
        d.decidedBy = by;
        refUsed[d.refHash] = false;
        emit DepositRejected(depositId, d.participantId, reasonHash, by);
    }

    // --- Taking money out ---

    /// @notice A verified trader asks to take out part of their available
    /// balance to their bank account: it is locked at once.
    function requestWithdrawal(bytes32 withdrawalId, uint256 amount) external {
        bytes32 me = registry.participantOf(msg.sender);
        if (!_isTrader(me)) revert NotATrader(me);
        if (withdrawalId == bytes32(0) || amount == 0) revert ZeroValue();
        if (_withdrawals[withdrawalId].status != WithdrawalStatus.None) revert WithdrawalExists(withdrawalId);
        Balance storage b = _balances[me];
        if (amount > b.available) revert InsufficientBalance(amount, b.available);
        b.available -= amount;
        b.locked += amount;
        _withdrawals[withdrawalId] = Withdrawal({
            participantId: me,
            amount: amount,
            refHash: bytes32(0),
            paidBy: bytes32(0),
            decidedBy: bytes32(0),
            status: WithdrawalStatus.Requested
        });
        emit WithdrawalRequested(withdrawalId, me, amount);
    }

    /// @notice The trader takes back a withdrawal not yet paid: unlocked.
    function cancelWithdrawal(bytes32 withdrawalId) external {
        Withdrawal storage w = _requested(withdrawalId);
        if (registry.participantOf(msg.sender) != w.participantId) revert NotYourWithdrawal(withdrawalId);
        w.status = WithdrawalStatus.Cancelled;
        _unlock(w);
        emit WithdrawalCancelled(withdrawalId, w.participantId, w.amount);
    }

    /// @notice An Accounts person refuses a withdrawal not yet paid, with the
    /// reason's fingerprint: unlocked.
    function refuseWithdrawal(bytes32 withdrawalId, bytes32 reasonHash) external onlyRole(Roles.ACCOUNTS) {
        Withdrawal storage w = _requested(withdrawalId);
        if (reasonHash == bytes32(0)) revert ZeroValue();
        bytes32 by = _callerId();
        w.status = WithdrawalStatus.Refused;
        w.decidedBy = by;
        _unlock(w);
        emit WithdrawalRefused(withdrawalId, w.participantId, reasonHash, by);
    }

    /// @notice One Accounts person pays a withdrawal and records the payment
    /// reference. The money stays locked until a second one confirms.
    function recordPayout(bytes32 withdrawalId, bytes32 refHash) external onlyRole(Roles.ACCOUNTS) {
        Withdrawal storage w = _requested(withdrawalId);
        if (refHash == bytes32(0)) revert ZeroValue();
        _useRef(refHash);
        bytes32 by = _callerId();
        w.status = WithdrawalStatus.Paid;
        w.refHash = refHash;
        w.paidBy = by;
        emit PayoutRecorded(withdrawalId, w.participantId, refHash, by);
    }

    /// @notice A second Accounts person confirms the payout: the locked amount
    /// leaves the trader's balance.
    function confirmPayout(bytes32 withdrawalId) external onlyRole(Roles.ACCOUNTS) {
        Withdrawal storage w = _paid(withdrawalId);
        bytes32 by = _callerId();
        if (by == w.paidBy) revert SamePerson(by);
        w.status = WithdrawalStatus.Confirmed;
        w.decidedBy = by;
        _balances[w.participantId].locked -= w.amount;
        total -= w.amount;
        emit PayoutConfirmed(withdrawalId, w.participantId, w.amount, by);
    }

    /// @notice A second Accounts person sends a recorded payout back (the
    /// payment did not go through, or was recorded wrong), with the reason's
    /// fingerprint: it waits to be paid again, still locked.
    function returnPayout(bytes32 withdrawalId, bytes32 reasonHash) external onlyRole(Roles.ACCOUNTS) {
        Withdrawal storage w = _paid(withdrawalId);
        if (reasonHash == bytes32(0)) revert ZeroValue();
        bytes32 by = _callerId();
        if (by == w.paidBy) revert SamePerson(by);
        refUsed[w.refHash] = false;
        w.status = WithdrawalStatus.Requested;
        w.refHash = bytes32(0);
        w.paidBy = bytes32(0);
        emit PayoutReturned(withdrawalId, w.participantId, reasonHash, by);
    }

    // --- Linked contracts ---

    function setLinkedContract(address account, bool allowed) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (account == address(0)) revert ZeroValue();
        isLinkedContract[account] = allowed;
        emit LinkedContractSet(account, allowed);
    }

    /// @notice A linked contract holds part of a trader's available money for
    /// `ref` (an order).
    function lockFunds(bytes32 participantId, uint256 amount, bytes32 ref) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        if (amount == 0) revert ZeroValue();
        Balance storage b = _balances[participantId];
        if (amount > b.available) revert InsufficientBalance(amount, b.available);
        b.available -= amount;
        b.locked += amount;
        emit FundsLocked(participantId, ref, amount, msg.sender);
    }

    /// @notice A linked contract releases money it held for `ref`.
    function unlockFunds(bytes32 participantId, uint256 amount, bytes32 ref) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        if (amount == 0) revert ZeroValue();
        Balance storage b = _balances[participantId];
        if (amount > b.locked) revert InsufficientLocked(amount, b.locked);
        b.locked -= amount;
        b.available += amount;
        emit FundsUnlocked(participantId, ref, amount, msg.sender);
    }

    /// @notice A linked contract settles a trade (`ref`): the buyer pays
    /// `fromLocked` out of money held for their order and `fromAvailable` out
    /// of their available money; the seller is credited `toSeller`; the
    /// exchange earns `fees`. What is paid equals what is credited and earned.
    function settleTrade(
        bytes32 ref,
        bytes32 buyer,
        bytes32 seller,
        uint256 fromLocked,
        uint256 fromAvailable,
        uint256 toSeller,
        uint256 fees
    ) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        uint256 paid = fromLocked + fromAvailable;
        if (paid != toSeller + fees) revert Unbalanced(paid, toSeller + fees);
        Balance storage b = _balances[buyer];
        if (fromLocked > b.locked) revert InsufficientLocked(fromLocked, b.locked);
        if (fromAvailable > b.available) revert InsufficientBalance(fromAvailable, b.available);
        b.locked -= fromLocked;
        b.available -= fromAvailable;
        _balances[seller].available += toSeller;
        feesEarned += fees;
        emit TradePaid(buyer, ref, fromLocked, fromAvailable);
        emit TradeCredited(seller, ref, toSeller);
        emit FeesEarned(ref, fees);
    }

    // --- Views ---

    function balanceOf(bytes32 participantId) external view returns (Balance memory) {
        return _balances[participantId];
    }

    function getDeposit(bytes32 depositId) external view returns (Deposit memory) {
        return _deposits[depositId];
    }

    function getWithdrawal(bytes32 withdrawalId) external view returns (Withdrawal memory) {
        return _withdrawals[withdrawalId];
    }

    // --- Internals ---

    /// @dev A verified buyer or seller: who may hold money here.
    function _isTrader(bytes32 id) private view returns (bool) {
        return registry.isVerifiedAs(id, Roles.BUYER) || registry.isVerifiedAs(id, Roles.SELLER);
    }

    function _useRef(bytes32 refHash) private {
        if (refUsed[refHash]) revert RefAlreadyUsed(refHash);
        refUsed[refHash] = true;
    }

    function _unlock(Withdrawal storage w) private {
        Balance storage b = _balances[w.participantId];
        b.locked -= w.amount;
        b.available += w.amount;
    }

    function _recorded(bytes32 depositId) private view returns (Deposit storage d) {
        d = _deposits[depositId];
        if (d.status != DepositStatus.Recorded) revert DepositNotRecorded(depositId);
    }

    function _requested(bytes32 withdrawalId) private view returns (Withdrawal storage w) {
        w = _withdrawals[withdrawalId];
        if (w.status != WithdrawalStatus.Requested) revert WithdrawalNotRequested(withdrawalId);
    }

    function _paid(bytes32 withdrawalId) private view returns (Withdrawal storage w) {
        w = _withdrawals[withdrawalId];
        if (w.status != WithdrawalStatus.Paid) revert PayoutNotRecorded(withdrawalId);
    }
}
