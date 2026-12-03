// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {Roles} from "../contracts/access/Roles.sol";
import {CashLedger} from "../contracts/cash/CashLedger.sol";

contract CashLedgerTest is Test {
    AccessRegistry registry;
    CashLedger cash;

    address superAdmin = makeAddr("superAdmin");
    address admin = makeAddr("tania");
    address farhana = makeAddr("farhana"); // Accounts
    address jamal = makeAddr("jamal"); // Accounts, the second person
    address sabbir = makeAddr("sabbir"); // buyer
    address rahim = makeAddr("rahim"); // seller
    address habib = makeAddr("habib"); // warehouse operator
    address nadia = makeAddr("nadia"); // buyer, registered but not verified

    bytes32 constant FARHANA = keccak256("ACCOUNTS-0001");
    bytes32 constant JAMAL = keccak256("ACCOUNTS-0002");
    bytes32 constant SABBIR = keccak256("BUYER-0001");
    bytes32 constant RAHIM = keccak256("SELLER-0001");
    bytes32 constant HABIB = keccak256("WAREHOUSE-0001");
    bytes32 constant NADIA = keccak256("BUYER-0002");

    bytes32 constant D1 = "DEP-1";
    bytes32 constant D2 = "DEP-2";
    bytes32 constant W1 = "WD-1";
    bytes32 constant W2 = "WD-2";
    bytes32 constant REF1 = keccak256("bank ref 1");
    bytes32 constant REF2 = keccak256("bank ref 2");

    uint256 constant TK = 100; // poisha in a taka

    function setUp() public {
        registry = new AccessRegistry(superAdmin);
        cash = new CashLedger(registry);
        vm.startPrank(superAdmin);
        _person(keccak256("STAFF-ADMIN"), registry.ADMIN_ROLE(), admin);
        _person(FARHANA, registry.ACCOUNTS_ROLE(), farhana);
        _person(JAMAL, registry.ACCOUNTS_ROLE(), jamal);
        vm.stopPrank();
        vm.startPrank(admin);
        _person(SABBIR, registry.BUYER_ROLE(), sabbir);
        _person(RAHIM, registry.SELLER_ROLE(), rahim);
        _person(HABIB, registry.WAREHOUSE_ROLE(), habib);
        registry.registerParticipant(NADIA, registry.BUYER_ROLE(), nadia, keccak256("nadia"));
        vm.stopPrank();
    }

    function _person(bytes32 id, bytes32 role, address account) internal {
        registry.registerParticipant(id, role, account, keccak256(abi.encode(id)));
        registry.verifyParticipant(id);
    }

    /// Sabbir paid in `amount`; Farhana recorded it and Jamal approved it.
    function _fund(bytes32 id, bytes32 ref, bytes32 who, uint256 amount) internal {
        vm.prank(farhana);
        cash.recordDeposit(id, who, amount, ref);
        vm.prank(jamal);
        cash.approveDeposit(id);
    }

    function _available(bytes32 who) internal view returns (uint256) {
        return cash.balanceOf(who).available;
    }

    function _locked(bytes32 who) internal view returns (uint256) {
        return cash.balanceOf(who).locked;
    }

    // --- paying in ------------------------------------------------------------

    function test_PayInNeedsTwoAccountsPeople() public {
        vm.expectEmit(address(cash));
        emit CashLedger.DepositRecorded(D1, SABBIR, 5_000 * TK, REF1, FARHANA);
        vm.prank(farhana);
        cash.recordDeposit(D1, SABBIR, 5_000 * TK, REF1);
        // Recorded, not yet credited.
        assertEq(_available(SABBIR), 0);
        assertEq(cash.total(), 0);
        CashLedger.Deposit memory d = cash.getDeposit(D1);
        assertEq(d.participantId, SABBIR);
        assertEq(d.recordedBy, FARHANA);
        assertEq(uint8(d.status), uint8(CashLedger.DepositStatus.Recorded));
        assertTrue(cash.refUsed(REF1));

        // Not the one who recorded it.
        vm.prank(farhana);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.SamePerson.selector, FARHANA));
        cash.approveDeposit(D1);

        vm.expectEmit(address(cash));
        emit CashLedger.DepositApproved(D1, SABBIR, 5_000 * TK, JAMAL);
        vm.prank(jamal);
        cash.approveDeposit(D1);
        assertEq(_available(SABBIR), 5_000 * TK);
        assertEq(cash.total(), 5_000 * TK);
        assertEq(cash.getDeposit(D1).decidedBy, JAMAL);

        // Decided: not again.
        vm.prank(farhana);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.DepositNotRecorded.selector, D1));
        cash.approveDeposit(D1);
    }

    function test_SuperAdminCountsAsOneOfTheTwo() public {
        vm.prank(superAdmin);
        cash.recordDeposit(D1, RAHIM, 100 * TK, REF1);
        assertEq(cash.getDeposit(D1).recordedBy, Roles.SUPER_ADMIN_ID);
        vm.prank(superAdmin);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.SamePerson.selector, Roles.SUPER_ADMIN_ID));
        cash.approveDeposit(D1);
        vm.prank(farhana);
        cash.approveDeposit(D1);
        assertEq(_available(RAHIM), 100 * TK);
    }

    function test_RejectedPayInFreesItsReference() public {
        vm.prank(farhana);
        cash.recordDeposit(D1, SABBIR, 500 * TK, REF1);
        vm.prank(jamal);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.rejectDeposit(D1, bytes32(0));
        vm.expectEmit(address(cash));
        emit CashLedger.DepositRejected(D1, SABBIR, keccak256("no such credit"), JAMAL);
        vm.prank(jamal);
        cash.rejectDeposit(D1, keccak256("no such credit"));
        assertEq(uint8(cash.getDeposit(D1).status), uint8(CashLedger.DepositStatus.Rejected));
        assertFalse(cash.refUsed(REF1));
        assertEq(_available(SABBIR), 0);
        // Recorded again, rightly this time.
        _fund(D2, REF1, SABBIR, 400 * TK);
        assertEq(_available(SABBIR), 400 * TK);
        vm.prank(farhana);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.DepositNotRecorded.selector, D1));
        cash.rejectDeposit(D1, keccak256("x"));
    }

    function test_PayInGuards() public {
        vm.startPrank(farhana);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.recordDeposit(bytes32(0), SABBIR, 1, REF1);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.recordDeposit(D1, SABBIR, 0, REF1);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.recordDeposit(D1, SABBIR, 1, bytes32(0));
        // Only a verified buyer or seller holds money here.
        bytes32[3] memory notTraders = [HABIB, NADIA, keccak256("NOBODY")];
        for (uint256 i = 0; i < notTraders.length; i++) {
            vm.expectRevert(abi.encodeWithSelector(CashLedger.NotATrader.selector, notTraders[i]));
            cash.recordDeposit(D1, notTraders[i], 1, REF1);
        }
        cash.recordDeposit(D1, SABBIR, 1, REF1);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.DepositExists.selector, D1));
        cash.recordDeposit(D1, SABBIR, 1, REF2);
        // A bank reference is recorded once.
        vm.expectRevert(abi.encodeWithSelector(CashLedger.RefAlreadyUsed.selector, REF1));
        cash.recordDeposit(D2, SABBIR, 1, REF1);
        vm.stopPrank();

        // Only Accounts (or the super admin).
        bytes32 accountsRole = Roles.ACCOUNTS;
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, accountsRole));
        cash.recordDeposit(D2, SABBIR, 1, REF2);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, accountsRole));
        cash.approveDeposit(D1);
    }

    // --- taking money out ------------------------------------------------------

    function test_WithdrawalLocksThenTwoAccountsPeoplePayIt() public {
        _fund(D1, REF1, SABBIR, 1_000 * TK);
        vm.expectEmit(address(cash));
        emit CashLedger.WithdrawalRequested(W1, SABBIR, 600 * TK);
        vm.prank(sabbir);
        cash.requestWithdrawal(W1, 600 * TK);
        assertEq(_available(SABBIR), 400 * TK);
        assertEq(_locked(SABBIR), 600 * TK);
        assertEq(cash.total(), 1_000 * TK); // still held

        vm.expectEmit(address(cash));
        emit CashLedger.PayoutRecorded(W1, SABBIR, REF2, FARHANA);
        vm.prank(farhana);
        cash.recordPayout(W1, REF2);
        CashLedger.Withdrawal memory w = cash.getWithdrawal(W1);
        assertEq(uint8(w.status), uint8(CashLedger.WithdrawalStatus.Paid));
        assertEq(w.paidBy, FARHANA);
        assertEq(w.refHash, REF2);
        // Paid: no longer the trader's to cancel.
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.WithdrawalNotRequested.selector, W1));
        cash.cancelWithdrawal(W1);
        vm.prank(farhana);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.SamePerson.selector, FARHANA));
        cash.confirmPayout(W1);

        vm.expectEmit(address(cash));
        emit CashLedger.PayoutConfirmed(W1, SABBIR, 600 * TK, JAMAL);
        vm.prank(jamal);
        cash.confirmPayout(W1);
        assertEq(_available(SABBIR), 400 * TK);
        assertEq(_locked(SABBIR), 0);
        assertEq(cash.total(), 400 * TK);
        assertEq(cash.getWithdrawal(W1).decidedBy, JAMAL);
        vm.prank(jamal);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.PayoutNotRecorded.selector, W1));
        cash.confirmPayout(W1);
    }

    function test_TraderCancelsAWithdrawalNotYetPaid() public {
        _fund(D1, REF1, RAHIM, 300 * TK);
        vm.prank(rahim);
        cash.requestWithdrawal(W1, 300 * TK);
        // Only their own.
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.NotYourWithdrawal.selector, W1));
        cash.cancelWithdrawal(W1);
        vm.expectEmit(address(cash));
        emit CashLedger.WithdrawalCancelled(W1, RAHIM, 300 * TK);
        vm.prank(rahim);
        cash.cancelWithdrawal(W1);
        assertEq(_available(RAHIM), 300 * TK);
        assertEq(_locked(RAHIM), 0);
        assertEq(uint8(cash.getWithdrawal(W1).status), uint8(CashLedger.WithdrawalStatus.Cancelled));
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.WithdrawalNotRequested.selector, W1));
        cash.cancelWithdrawal(W1);
    }

    function test_AccountsRefusesAWithdrawalNotYetPaid() public {
        _fund(D1, REF1, SABBIR, 300 * TK);
        vm.prank(sabbir);
        cash.requestWithdrawal(W1, 200 * TK);
        vm.prank(farhana);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.refuseWithdrawal(W1, bytes32(0));
        vm.expectEmit(address(cash));
        emit CashLedger.WithdrawalRefused(W1, SABBIR, keccak256("bank closed"), FARHANA);
        vm.prank(farhana);
        cash.refuseWithdrawal(W1, keccak256("bank closed"));
        assertEq(_available(SABBIR), 300 * TK);
        assertEq(_locked(SABBIR), 0);
        assertEq(cash.getWithdrawal(W1).decidedBy, FARHANA);
    }

    function test_SecondPersonSendsAPayoutBackToBePaidAgain() public {
        _fund(D1, REF1, SABBIR, 300 * TK);
        vm.prank(sabbir);
        cash.requestWithdrawal(W1, 300 * TK);
        vm.prank(farhana);
        cash.recordPayout(W1, REF2);
        // Not the one who paid it.
        vm.prank(farhana);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.SamePerson.selector, FARHANA));
        cash.returnPayout(W1, keccak256("x"));
        vm.prank(jamal);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.returnPayout(W1, bytes32(0));
        vm.expectEmit(address(cash));
        emit CashLedger.PayoutReturned(W1, SABBIR, keccak256("transfer bounced"), JAMAL);
        vm.prank(jamal);
        cash.returnPayout(W1, keccak256("transfer bounced"));
        CashLedger.Withdrawal memory w = cash.getWithdrawal(W1);
        assertEq(uint8(w.status), uint8(CashLedger.WithdrawalStatus.Requested));
        assertEq(w.paidBy, bytes32(0));
        assertFalse(cash.refUsed(REF2));
        assertEq(_locked(SABBIR), 300 * TK); // still locked
        vm.prank(jamal);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.PayoutNotRecorded.selector, W1));
        cash.returnPayout(W1, keccak256("x"));
        // Paid again, this time by the other, and confirmed by the first.
        vm.prank(jamal);
        cash.recordPayout(W1, REF2);
        vm.prank(farhana);
        cash.confirmPayout(W1);
        assertEq(cash.total(), 0);
    }

    function test_WithdrawalGuards() public {
        _fund(D1, REF1, SABBIR, 100 * TK);
        // Only a verified buyer or seller, for themselves.
        address[3] memory notTraders = [habib, nadia, makeAddr("stranger")];
        for (uint256 i = 0; i < notTraders.length; i++) {
            bytes32 id = registry.participantOf(notTraders[i]);
            vm.prank(notTraders[i]);
            vm.expectRevert(abi.encodeWithSelector(CashLedger.NotATrader.selector, id));
            cash.requestWithdrawal(W1, 1);
        }
        vm.startPrank(sabbir);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.requestWithdrawal(bytes32(0), 1);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.requestWithdrawal(W1, 0);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.InsufficientBalance.selector, 100 * TK + 1, 100 * TK));
        cash.requestWithdrawal(W1, 100 * TK + 1);
        cash.requestWithdrawal(W1, 60 * TK);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.WithdrawalExists.selector, W1));
        cash.requestWithdrawal(W1, 1);
        // What is locked cannot be asked for twice.
        vm.expectRevert(abi.encodeWithSelector(CashLedger.InsufficientBalance.selector, 50 * TK, 40 * TK));
        cash.requestWithdrawal(W2, 50 * TK);
        vm.stopPrank();

        // Payouts: a reference, used once; only for one asked for.
        vm.startPrank(farhana);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.recordPayout(W1, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(CashLedger.RefAlreadyUsed.selector, REF1));
        cash.recordPayout(W1, REF1);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.WithdrawalNotRequested.selector, W2));
        cash.recordPayout(W2, REF2);
        vm.stopPrank();
        bytes32 accountsRole = Roles.ACCOUNTS;
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, accountsRole));
        cash.recordPayout(W1, REF2);
    }

    function testFuzz_TotalIsEveryonesBalancesAddedUp(uint64 inA, uint64 inB, uint64 outA, bool cancel) public {
        vm.assume(inA > 0 && inB > 0);
        _fund(D1, REF1, SABBIR, inA);
        _fund(D2, REF2, RAHIM, inB);
        uint256 out = bound(outA, 1, inA);
        vm.prank(sabbir);
        cash.requestWithdrawal(W1, out);
        if (cancel) {
            vm.prank(sabbir);
            cash.cancelWithdrawal(W1);
        } else {
            vm.prank(farhana);
            cash.recordPayout(W1, keccak256("payout"));
            vm.prank(jamal);
            cash.confirmPayout(W1);
        }
        CashLedger.Balance memory a = cash.balanceOf(SABBIR);
        CashLedger.Balance memory b = cash.balanceOf(RAHIM);
        assertEq(cash.total(), a.available + a.locked + b.available + b.locked);
        assertEq(cash.total(), uint256(inA) + inB - (cancel ? 0 : out));
    }

    // --- linked contracts (the order book) -------------------------------------

    function test_OnlyTheSuperAdminLinksAContract() public {
        address book = makeAddr("orderBook");
        bytes32 superRole = registry.DEFAULT_ADMIN_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, superRole));
        cash.setLinkedContract(book, true);
        vm.prank(superAdmin);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.setLinkedContract(address(0), true);
        vm.expectEmit(address(cash));
        emit CashLedger.LinkedContractSet(book, true);
        vm.prank(superAdmin);
        cash.setLinkedContract(book, true);
        assertTrue(cash.isLinkedContract(book));
    }

    function test_ALinkedContractLocksAndUnlocksMoney() public {
        address book = makeAddr("orderBook");
        vm.prank(superAdmin);
        cash.setLinkedContract(book, true);
        _fund(D1, REF1, SABBIR, 5_000 * TK);

        vm.expectEmit(address(cash));
        emit CashLedger.FundsLocked(SABBIR, "ORDER-1", 3_000 * TK, book);
        vm.prank(book);
        cash.lockFunds(SABBIR, 3_000 * TK, "ORDER-1");
        assertEq(_available(SABBIR), 2_000 * TK);
        assertEq(_locked(SABBIR), 3_000 * TK);
        // Held money is still the trader's: the total does not move.
        assertEq(cash.total(), 5_000 * TK);

        // Held for an order, it can't be taken out.
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.InsufficientBalance.selector, 2_500 * TK, 2_000 * TK));
        cash.requestWithdrawal(W1, 2_500 * TK);

        vm.expectEmit(address(cash));
        emit CashLedger.FundsUnlocked(SABBIR, "ORDER-1", 1_000 * TK, book);
        vm.prank(book);
        cash.unlockFunds(SABBIR, 1_000 * TK, "ORDER-1");
        assertEq(_available(SABBIR), 3_000 * TK);
        assertEq(_locked(SABBIR), 2_000 * TK);
    }

    function test_LockGuards() public {
        address book = makeAddr("orderBook");
        _fund(D1, REF1, SABBIR, 5_000 * TK);
        // Not linked.
        vm.prank(book);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.NotAuthorized.selector, book));
        cash.lockFunds(SABBIR, 1, "ORDER-1");
        vm.prank(book);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.NotAuthorized.selector, book));
        cash.unlockFunds(SABBIR, 1, "ORDER-1");

        vm.prank(superAdmin);
        cash.setLinkedContract(book, true);
        vm.startPrank(book);
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.lockFunds(SABBIR, 0, "ORDER-1");
        vm.expectRevert(abi.encodeWithSelector(CashLedger.InsufficientBalance.selector, 5_000 * TK + 1, 5_000 * TK));
        cash.lockFunds(SABBIR, 5_000 * TK + 1, "ORDER-1");
        cash.lockFunds(SABBIR, 1_000 * TK, "ORDER-1");
        vm.expectRevert(CashLedger.ZeroValue.selector);
        cash.unlockFunds(SABBIR, 0, "ORDER-1");
        vm.expectRevert(abi.encodeWithSelector(CashLedger.InsufficientLocked.selector, 1_000 * TK + 1, 1_000 * TK));
        cash.unlockFunds(SABBIR, 1_000 * TK + 1, "ORDER-1");
        vm.stopPrank();

        // Unlinked again: no more.
        vm.prank(superAdmin);
        cash.setLinkedContract(book, false);
        vm.prank(book);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.NotAuthorized.selector, book));
        cash.unlockFunds(SABBIR, 1_000 * TK, "ORDER-1");
    }

    // --- trades (the order book settles) -----------------------------------------

    function test_ALinkedContractSettlesATrade() public {
        address book = makeAddr("orderBook");
        vm.prank(superAdmin);
        cash.setLinkedContract(book, true);
        _fund(D1, REF1, SABBIR, 5_000 * TK);
        vm.prank(book);
        cash.lockFunds(SABBIR, 3_000 * TK, "ORDER-1");

        // ৳3,000 held and ৳100 more from available pay ৳3,100: ৳2,900 to the
        // seller, ৳200 in fees.
        vm.expectEmit(address(cash));
        emit CashLedger.TradePaid(SABBIR, "TRADE-1", 3_000 * TK, 100 * TK);
        vm.expectEmit(address(cash));
        emit CashLedger.TradeCredited(RAHIM, "TRADE-1", 2_900 * TK);
        vm.expectEmit(address(cash));
        emit CashLedger.FeesEarned("TRADE-1", 200 * TK);
        vm.prank(book);
        cash.settleTrade("TRADE-1", SABBIR, RAHIM, 3_000 * TK, 100 * TK, 2_900 * TK, 200 * TK);
        assertEq(_available(SABBIR), 1_900 * TK);
        assertEq(_locked(SABBIR), 0);
        assertEq(_available(RAHIM), 2_900 * TK);
        assertEq(cash.feesEarned(), 200 * TK);
        // The money stays with the exchange: balances plus fees earned.
        assertEq(cash.total(), 5_000 * TK);

        // The seller's credit is theirs to take out.
        vm.prank(rahim);
        cash.requestWithdrawal(W1, 2_900 * TK);
        assertEq(_available(RAHIM), 0);
    }

    function test_SettleGuards() public {
        address book = makeAddr("orderBook");
        _fund(D1, REF1, SABBIR, 5_000 * TK);
        vm.prank(book);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.NotAuthorized.selector, book));
        cash.settleTrade("TRADE-1", SABBIR, RAHIM, 0, 100, 90, 10);

        vm.prank(superAdmin);
        cash.setLinkedContract(book, true);
        vm.startPrank(book);
        cash.lockFunds(SABBIR, 1_000 * TK, "ORDER-1");
        // What is paid must be what is credited and earned.
        vm.expectRevert(abi.encodeWithSelector(CashLedger.Unbalanced.selector, 100, 101));
        cash.settleTrade("TRADE-1", SABBIR, RAHIM, 50, 50, 91, 10);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.Unbalanced.selector, 100, 99));
        cash.settleTrade("TRADE-1", SABBIR, RAHIM, 50, 50, 89, 10);
        // No more than is held, nor than is available.
        vm.expectRevert(abi.encodeWithSelector(CashLedger.InsufficientLocked.selector, 1_000 * TK + 1, 1_000 * TK));
        cash.settleTrade("TRADE-1", SABBIR, RAHIM, 1_000 * TK + 1, 0, 1_000 * TK + 1, 0);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.InsufficientBalance.selector, 4_000 * TK + 1, 4_000 * TK));
        cash.settleTrade("TRADE-1", SABBIR, RAHIM, 0, 4_000 * TK + 1, 4_000 * TK + 1, 0);
        vm.stopPrank();
    }

    function testFuzz_SettlingKeepsTheTotal(uint64 funded, uint64 locked, uint64 extra, uint64 fees) public {
        vm.assume(funded > 0);
        locked = uint64(bound(locked, 1, funded));
        extra = uint64(bound(extra, 0, funded - locked));
        uint256 paid = uint256(locked) + extra;
        fees = uint64(bound(fees, 0, paid));
        address book = makeAddr("orderBook");
        vm.prank(superAdmin);
        cash.setLinkedContract(book, true);
        _fund(D1, REF1, SABBIR, funded);
        vm.startPrank(book);
        cash.lockFunds(SABBIR, locked, "ORDER-1");
        cash.settleTrade("TRADE-1", SABBIR, RAHIM, locked, extra, paid - fees, fees);
        vm.stopPrank();
        assertEq(_available(SABBIR) + _locked(SABBIR) + _available(RAHIM) + cash.feesEarned(), funded);
        assertEq(cash.total(), funded);
    }
}
