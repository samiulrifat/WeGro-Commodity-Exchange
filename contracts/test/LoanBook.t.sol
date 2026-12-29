// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {Roles} from "../contracts/access/Roles.sol";
import {ProductRegistry} from "../contracts/catalog/ProductRegistry.sol";
import {LoanBook} from "../contracts/lending/LoanBook.sol";
import {ILenderDesk} from "../contracts/lending/ILenderDesk.sol";
import {ICommissionRate} from "../contracts/lending/ICommissionRate.sol";
import {WarehouseReceipt} from "../contracts/warehouse/WarehouseReceipt.sol";

contract LoanBookTest is Test {
    AccessRegistry registry;
    WarehouseReceipt receipts;
    ProductRegistry products;
    LoanBook loans;

    address superAdmin = makeAddr("superAdmin");
    address admin = makeAddr("tania");
    address asha = makeAddr("asha"); // Accounts, acts for WeGro
    address omar = makeAddr("omar"); // Operations
    address cyra = makeAddr("cyra"); // CRM
    address otto = makeAddr("otto"); // Output
    address rupa = makeAddr("rupa"); // lender staff, Sonali Bank
    address mina = makeAddr("mina"); // lender staff, Agrani Bank
    address joy = makeAddr("joy"); // lender staff, not placed
    address karim = makeAddr("karim"); // seller
    address rahim = makeAddr("rahim"); // another seller
    address habib = makeAddr("habib"); // operator, Bogura
    address nasrin = makeAddr("nasrin"); // inspector, Bogura
    address mover = makeAddr("mover"); // another linked contract
    address stranger = makeAddr("stranger"); // not registered

    bytes32 constant SONALI = keccak256("LENDER-SONALI");
    bytes32 constant AGRANI = keccak256("LENDER-AGRANI");
    bytes32 constant ASHA = keccak256("STAFF-ACCOUNTS");
    bytes32 constant OMAR = keccak256("STAFF-OPERATIONS");
    bytes32 constant CYRA = keccak256("STAFF-CRM");
    bytes32 constant OTTO = keccak256("STAFF-OUTPUT");
    bytes32 constant NOTE = keccak256("file kept");
    bytes32 constant PAID = keccak256("payment reference");
    bytes32 constant RUPA = keccak256("STAFF-RUPA");
    bytes32 constant MINA = keccak256("STAFF-MINA");
    bytes32 constant JOY = keccak256("STAFF-JOY");
    bytes32 constant KARIM = keccak256("SELLER-KARIM");
    bytes32 constant RAHIM = keccak256("SELLER-RAHIM");
    bytes32 constant HABIB = keccak256("WAREHOUSE-0001");
    bytes32 constant NASRIN = keccak256("INSPECTOR-0001");
    bytes32 constant DETAILS = keccak256("sonali bank, head office");

    bytes32 constant BOGURA = "WH-BOGURA-01";
    bytes32 constant MAIZE = "MAIZE-BOG";
    bytes32 constant R1 = "RCPT-0001";
    bytes32 constant R2 = "RCPT-0002";
    bytes32 constant L1 = "LOAN-1";
    bytes32 constant L2 = "LOAN-2";
    bytes32 constant ASKED = keccak256("50,000 taka for 6 months");
    bytes32 constant TERMS = keccak256("approved terms, payment reference");
    uint128 constant AMOUNT = 50_000_00; // 50,000 taka, in poisha
    uint32 constant RATE = 1_200; // 12% a year

    bytes32 wegro;

    function setUp() public {
        vm.warp(1_800_000_000);
        registry = new AccessRegistry(superAdmin);
        receipts = new WarehouseReceipt(registry);
        products = new ProductRegistry(registry, receipts);
        loans = new LoanBook(registry, receipts);
        wegro = loans.WEGRO();

        vm.startPrank(superAdmin);
        _person(keccak256("STAFF-ADMIN"), registry.ADMIN_ROLE(), admin);
        _person(ASHA, registry.ACCOUNTS_ROLE(), asha);
        _person(OMAR, registry.OPERATIONS_ROLE(), omar);
        _person(CYRA, registry.CRM_ROLE(), cyra);
        _person(OTTO, registry.OUTPUT_ROLE(), otto);
        _person(NASRIN, registry.INSPECTOR_ROLE(), nasrin);
        // Lender staff are staff: only the super admin registers them.
        _person(RUPA, registry.LENDER_ROLE(), rupa);
        _person(MINA, registry.LENDER_ROLE(), mina);
        _person(JOY, registry.LENDER_ROLE(), joy);
        receipts.setProductRegistry(products);
        receipts.setLinkedContract(address(loans), true);
        receipts.setLinkedContract(mover, true);
        loans.addLender(SONALI, DETAILS);
        loans.addLender(AGRANI, keccak256("agrani"));
        loans.placeStaff(RUPA, SONALI);
        loans.placeStaff(MINA, AGRANI);
        vm.stopPrank();

        vm.startPrank(admin);
        _person(KARIM, registry.SELLER_ROLE(), karim);
        _person(RAHIM, registry.SELLER_ROLE(), rahim);
        _person(HABIB, registry.WAREHOUSE_ROLE(), habib);
        receipts.registerSite(BOGURA, keccak256("bogura"));
        receipts.assignOperator(HABIB, BOGURA);
        receipts.setInspector(NASRIN, BOGURA, true);
        products.registerProduct(
            MAIZE,
            "MAIZE",
            BOGURA,
            ProductRegistry.Terms({lotSize: 1_000, priceUnitSize: 1, tick: 10, priceLimitBps: 1_000, active: true}),
            keccak256("maize")
        );
        vm.stopPrank();
    }

    // --- helpers ---------------------------------------------------------------

    function _person(bytes32 id, bytes32 role, address account) internal {
        registry.registerParticipant(id, role, account, keccak256(abi.encode(id)));
        registry.verifyParticipant(id);
    }

    /// `owner`'s tonne of maize, checked, taken in and chosen for `purpose`.
    function _receipt(bytes32 owner, address account, bytes32 id, WarehouseReceipt.Purpose purpose) internal {
        _receiptIn(owner, account, id, purpose, 1_000, 100);
    }

    /// The same, `kg` of it in warehouse units of `unitSize` kg.
    function _receiptIn(
        bytes32 owner,
        address account,
        bytes32 id,
        WarehouseReceipt.Purpose purpose,
        uint256 kg,
        uint256 unitSize
    ) internal {
        bytes32 qc = keccak256(abi.encode("QC", id));
        vm.prank(nasrin);
        receipts.issueQualityCheck(
            qc, BOGURA, owner, MAIZE, kg, unitSize, uint64(block.timestamp + 7 days), keccak256("qc")
        );
        vm.prank(habib);
        receipts.recordIntake(id, qc, uint64(block.timestamp + 180 days), keccak256("intake"));
        vm.prank(account);
        receipts.choosePurpose(id, purpose);
    }

    /// Karim's New Loan receipt R1, and his application L1 to `lenderId`.
    function _applied(bytes32 lenderId) internal {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.NewLoan);
        vm.prank(karim);
        loans.applyForLoan(L1, R1, lenderId, AMOUNT, ASKED);
    }

    /// WeGro's loan `loanId` through its steps: recorded, all that was asked
    /// recommended, disbursed. Gives its due moment.
    function _wegroRuns(bytes32 loanId) internal returns (uint64 dueAt) {
        dueAt = uint64(block.timestamp + 180 days);
        vm.prank(omar);
        loans.recordLoan(loanId, NOTE);
        vm.prank(cyra);
        loans.recommendLoan(loanId, AMOUNT, RATE, dueAt, TERMS);
        vm.prank(asha);
        loans.disburseLoan(loanId, PAID);
    }

    /// Karim's WeGro loan L1 against R1, running.
    function _wegroRunning() internal returns (uint64) {
        _applied(wegro);
        return _wegroRuns(L1);
    }

    function _approved(address by, bytes32 lenderId) internal returns (uint64 dueAt) {
        _applied(lenderId);
        dueAt = uint64(block.timestamp + 180 days);
        vm.prank(by);
        loans.approveLoan(L1, AMOUNT, RATE, dueAt, TERMS);
    }

    // --- Lenders -------------------------------------------------------------------

    function test_WeGroLendsFromTheStart() public {
        assertTrue(loans.isLender(wegro));
        LoanBook.Lender memory w = loans.getLender(wegro);
        assertTrue(w.active);
        assertEq(w.detailsHash, keccak256("WeGro"));
        assertFalse(loans.isLender(keccak256("LENDER-NONE")));
        assertEq(address(loans.receipts()), address(receipts));
        vm.expectRevert(LoanBook.ZeroValue.selector);
        new LoanBook(registry, WarehouseReceipt(address(0)));
    }

    function test_OnlyTheSuperAdminRegistersLenderStaff() public {
        bytes32 lender = registry.LENDER_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, admin));
        registry.registerParticipant(keccak256("STAFF-2"), lender, makeAddr("x"), keccak256("x"));
        assertTrue(registry.isStaffRole(lender));
    }

    function test_TheSuperAdminAddsUpdatesAndPausesAPartnerBank() public {
        bytes32 bank = keccak256("LENDER-PUBALI");
        vm.startPrank(superAdmin);
        vm.expectEmit(address(loans));
        emit LoanBook.LenderAdded(bank, DETAILS, Roles.SUPER_ADMIN_ID);
        loans.addLender(bank, DETAILS);
        assertTrue(loans.isLender(bank));
        assertTrue(loans.getLender(bank).active);

        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderExists.selector, bank));
        loans.addLender(bank, DETAILS);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.addLender(bytes32(0), DETAILS);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.addLender(keccak256("LENDER-OTHER"), bytes32(0));

        vm.expectEmit(address(loans));
        emit LoanBook.LenderUpdated(bank, keccak256("renamed"));
        loans.updateLender(bank, keccak256("renamed"));
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderUnchanged.selector, bank));
        loans.updateLender(bank, keccak256("renamed"));
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.updateLender(bank, bytes32(0));

        vm.expectEmit(address(loans));
        emit LoanBook.LenderActiveSet(bank, false);
        loans.setLenderActive(bank, false);
        assertFalse(loans.getLender(bank).active);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderUnchanged.selector, bank));
        loans.setLenderActive(bank, false);
        loans.setLenderActive(bank, true);

        // WeGro's place is fixed; banks not added are not found.
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotAPartnerBank.selector, wegro));
        loans.setLenderActive(wegro, false);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotAPartnerBank.selector, wegro));
        loans.updateLender(wegro, DETAILS);
        bytes32 none = keccak256("LENDER-NONE");
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderNotFound.selector, none));
        loans.setLenderActive(none, false);
        vm.stopPrank();
    }

    function test_AdminsAndOthersCannotManageLenders() public {
        bytes32 superRole = registry.DEFAULT_ADMIN_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, superRole));
        loans.addLender(keccak256("LENDER-PUBALI"), DETAILS);
        vm.prank(rupa);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, rupa, superRole));
        loans.placeStaff(JOY, SONALI);
    }

    function test_LenderStaffArePlacedAtOneBankForGood() public {
        vm.startPrank(superAdmin);
        // Only someone registered as lender staff, and only at a partner bank.
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotLenderStaff.selector, KARIM));
        loans.placeStaff(KARIM, SONALI);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotAPartnerBank.selector, wegro));
        loans.placeStaff(JOY, wegro);

        vm.expectEmit(address(loans));
        emit LoanBook.LenderStaffSet(JOY, SONALI);
        loans.placeStaff(JOY, SONALI);
        assertEq(loans.lenderOf(JOY), SONALI);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.StaffAlreadyPlaced.selector, JOY, SONALI));
        loans.placeStaff(JOY, AGRANI);
        vm.stopPrank();
    }

    // --- Applying ------------------------------------------------------------------

    function test_ASellerAppliesAgainstANewLoanReceipt_OneLoanAtATime() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.NewLoan);
        vm.expectEmit(address(loans));
        emit LoanBook.LoanApplied(L1, R1, SONALI, KARIM, ASKED);
        vm.prank(karim);
        loans.applyForLoan(L1, R1, SONALI, AMOUNT, ASKED);

        LoanBook.Loan memory loan = loans.getLoan(L1);
        assertEq(loan.receiptId, R1);
        assertEq(loan.borrower, KARIM);
        assertEq(loan.lenderId, SONALI);
        assertEq(loan.detailsHash, ASKED);
        assertEq(uint8(loan.status), uint8(LoanBook.LoanStatus.Applied));
        assertTrue(receipts.pledged(R1));

        // Held for it: no going back to For Sale, no second application.
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptPledged.selector, R1));
        receipts.choosePurpose(R1, WarehouseReceipt.Purpose.ForSale);
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptPledged.selector, R1));
        loans.applyForLoan(L2, R1, wegro, AMOUNT, ASKED);
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LoanExists.selector, L1));
        loans.applyForLoan(L1, R1, wegro, AMOUNT, ASKED);
    }

    function test_OnlyTheHoldingSellerAppliesToAnActiveLender() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.NewLoan);
        _receipt(RAHIM, rahim, R2, WarehouseReceipt.Purpose.ForSale);

        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotBorrower.selector, rahim));
        loans.applyForLoan(L1, R1, SONALI, AMOUNT, ASKED);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotBorrower.selector, stranger));
        loans.applyForLoan(L1, R1, SONALI, AMOUNT, ASKED);

        vm.startPrank(karim);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.applyForLoan(bytes32(0), R1, SONALI, AMOUNT, ASKED);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.applyForLoan(L1, R1, SONALI, AMOUNT, bytes32(0));
        bytes32 none = keccak256("LENDER-NONE");
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderNotFound.selector, none));
        loans.applyForLoan(L1, R1, none, AMOUNT, ASKED);
        vm.stopPrank();

        // A bank taking no new loans.
        vm.prank(superAdmin);
        loans.setLenderActive(AGRANI, false);
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderInactive.selector, AGRANI));
        loans.applyForLoan(L1, R1, AGRANI, AMOUNT, ASKED);

        // Only crop chosen for a new loan.
        vm.prank(rahim);
        vm.expectRevert(
            abi.encodeWithSelector(
                WarehouseReceipt.PurposeNotAllowed.selector,
                R2,
                WarehouseReceipt.Purpose.ForSale,
                WarehouseReceipt.Purpose.NewLoan
            )
        );
        loans.applyForLoan(L1, R2, SONALI, AMOUNT, ASKED);
    }

    function test_TheSellerWithdrawsAWaitingApplication() public {
        _applied(SONALI);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotBorrower.selector, rahim));
        loans.withdrawLoan(L1);

        vm.expectEmit(address(loans));
        emit LoanBook.LoanWithdrawn(L1, R1);
        vm.prank(karim);
        loans.withdrawLoan(L1);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Withdrawn));
        assertFalse(receipts.pledged(R1));
        // Still for a new loan, free to go back to For Sale or apply again.
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.NewLoan));
        vm.prank(karim);
        loans.applyForLoan(L2, R1, wegro, AMOUNT, ASKED);

        vm.prank(karim);
        vm.expectRevert(
            abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Withdrawn)
        );
        loans.withdrawLoan(L1);
        bytes32 none = "LOAN-NONE";
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LoanNotFound.selector, none));
        loans.withdrawLoan(none);
    }

    // --- Deciding ------------------------------------------------------------------

    function test_OnlyTheBanksOwnStaffDecideItsApplications() public {
        _applied(SONALI);
        // Another bank's staff, staff not placed, Accounts (WeGro's), the seller.
        address[4] memory others = [mina, joy, asha, karim];
        for (uint256 i; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(LoanBook.NotLenderSide.selector, others[i], SONALI));
            loans.declineLoan(L1, keccak256("no"));
        }
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotLenderSide.selector, stranger, SONALI));
        loans.approveLoan(L1, AMOUNT, RATE, uint64(block.timestamp + 1 days), TERMS);

        vm.prank(rupa);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.declineLoan(L1, bytes32(0));

        vm.expectEmit(address(loans));
        emit LoanBook.LoanDeclined(L1, R1, keccak256("too little crop"), RUPA);
        vm.prank(rupa);
        loans.declineLoan(L1, keccak256("too little crop"));
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Declined));
        assertFalse(receipts.pledged(R1));
    }

    function test_ApprovingRecordsTheTerms() public {
        _applied(SONALI);
        uint64 dueAt = uint64(block.timestamp + 180 days);
        vm.startPrank(rupa);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.approveLoan(L1, 0, RATE, dueAt, TERMS);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.approveLoan(L1, AMOUNT, 10_001, dueAt, TERMS);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.approveLoan(L1, AMOUNT, RATE, uint64(block.timestamp), TERMS);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.approveLoan(L1, AMOUNT, RATE, dueAt, bytes32(0));

        vm.expectEmit(address(loans));
        emit LoanBook.LoanApproved(L1, R1, AMOUNT, RATE, dueAt, TERMS, RUPA);
        loans.approveLoan(L1, AMOUNT, RATE, dueAt, TERMS);
        LoanBook.Loan memory loan = loans.getLoan(L1);
        assertEq(loan.amount, AMOUNT);
        assertEq(loan.rateBps, RATE);
        assertEq(loan.dueAt, dueAt);
        assertEq(loan.termsHash, TERMS);
        assertEq(uint8(loan.status), uint8(LoanBook.LoanStatus.Active));
        assertTrue(receipts.pledged(R1));

        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Active));
        loans.declineLoan(L1, keccak256("no"));
        vm.stopPrank();
        // The seller can no longer take it back.
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Active));
        loans.withdrawLoan(L1);
    }

    function test_AWeGroLoanGoesOperationsThenCrmThenAccounts() public {
        _applied(wegro);
        uint64 dueAt = uint64(block.timestamp + 30 days);
        // Not a bank's to approve, nor anyone's in one step.
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotAPartnerBank.selector, wegro));
        loans.approveLoan(L1, AMOUNT, RATE, dueAt, TERMS);
        // CRM waits for Operations; Accounts for CRM.
        vm.prank(cyra);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Applied));
        loans.recommendLoan(L1, AMOUNT, RATE, dueAt, TERMS);
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Applied));
        loans.disburseLoan(L1, PAID);

        // Only Operations records it (the super admin holds every office role).
        address[3] memory notOps = [asha, cyra, rupa];
        for (uint256 i; i < notOps.length; i++) {
            vm.prank(notOps[i]);
            vm.expectRevert(abi.encodeWithSelector(LoanBook.NotYourStep.selector, notOps[i], Roles.OPERATIONS));
            loans.recordLoan(L1, NOTE);
        }
        vm.expectEmit(address(loans));
        emit LoanBook.LoanRecorded(L1, NOTE, OMAR);
        vm.prank(omar);
        loans.recordLoan(L1, NOTE);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Recorded));
        assertTrue(receipts.pledged(R1));

        // Only CRM recommends: whole terms, never more than was asked.
        vm.prank(omar);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotYourStep.selector, omar, Roles.CRM));
        loans.recommendLoan(L1, AMOUNT, RATE, dueAt, TERMS);
        vm.startPrank(cyra);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.recommendLoan(L1, AMOUNT + 1, RATE, dueAt, TERMS);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.recommendLoan(L1, 0, RATE, dueAt, TERMS);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.recommendLoan(L1, AMOUNT, 10_001, dueAt, TERMS);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.recommendLoan(L1, AMOUNT, RATE, uint64(block.timestamp), TERMS);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.recommendLoan(L1, AMOUNT, RATE, dueAt, bytes32(0));
        // All that was asked: straight to Accounts.
        vm.expectEmit(address(loans));
        emit LoanBook.LoanRecommended(L1, AMOUNT, RATE, dueAt, TERMS, true, CYRA);
        loans.recommendLoan(L1, AMOUNT, RATE, dueAt, TERMS);
        vm.stopPrank();
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Accepted));

        // Accounts sends it back with a reason: CRM recommends again.
        vm.prank(cyra);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotYourStep.selector, cyra, Roles.ACCOUNTS));
        loans.sendBackLoan(L1, keccak256("rate too high"));
        vm.prank(asha);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.sendBackLoan(L1, bytes32(0));
        vm.expectEmit(address(loans));
        emit LoanBook.LoanSentBack(L1, keccak256("rate too high"), ASHA);
        vm.prank(asha);
        loans.sendBackLoan(L1, keccak256("rate too high"));
        LoanBook.Loan memory back = loans.getLoan(L1);
        assertEq(uint8(back.status), uint8(LoanBook.LoanStatus.Recorded));
        assertEq(back.amount, 0);
        assertEq(back.termsHash, bytes32(0));
        vm.prank(cyra);
        loans.recommendLoan(L1, AMOUNT, RATE, dueAt, TERMS);

        // Only Accounts disburses, with the payment reference: the loan runs.
        vm.prank(cyra);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotYourStep.selector, cyra, Roles.ACCOUNTS));
        loans.disburseLoan(L1, PAID);
        vm.prank(asha);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.disburseLoan(L1, bytes32(0));
        vm.expectEmit(address(loans));
        emit LoanBook.LoanDisbursed(L1, R1, AMOUNT, RATE, dueAt, PAID, Roles.SUPER_ADMIN_ID);
        vm.prank(superAdmin);
        loans.disburseLoan(L1, PAID);
        LoanBook.Loan memory loan = loans.getLoan(L1);
        assertEq(uint8(loan.status), uint8(LoanBook.LoanStatus.Active));
        assertEq(loan.amount, AMOUNT);
        assertEq(loan.asked, AMOUNT);
        assertEq(loan.paymentHash, PAID);
        assertTrue(receipts.pledged(R1));
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Active));
        loans.withdrawLoan(L1);

        // Repaid, marked by Accounts: For Sale again, and free.
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PurposeChosen(R1, KARIM, WarehouseReceipt.Purpose.ForSale);
        vm.expectEmit(address(loans));
        emit LoanBook.LoanRepaid(L1, R1, ASHA);
        vm.prank(asha);
        loans.markRepaid(L1);
        assertFalse(receipts.pledged(R1));
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.ForSale));
    }

    function test_LessThanAskedWaitsForTheSellerWhoAcceptsOrWithdraws() public {
        _applied(wegro);
        uint64 dueAt = uint64(block.timestamp + 90 days);
        vm.prank(omar);
        loans.recordLoan(L1, bytes32(0));
        vm.expectEmit(address(loans));
        emit LoanBook.LoanRecommended(L1, AMOUNT / 2, RATE, dueAt, TERMS, false, CYRA);
        vm.prank(cyra);
        loans.recommendLoan(L1, AMOUNT / 2, RATE, dueAt, TERMS);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Recommended));
        // Not Accounts' until the seller accepts, and only the seller does.
        vm.prank(asha);
        vm.expectRevert(
            abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Recommended)
        );
        loans.disburseLoan(L1, PAID);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotBorrower.selector, rahim));
        loans.acceptTerms(L1);
        vm.expectEmit(address(loans));
        emit LoanBook.LoanTermsAccepted(L1);
        vm.prank(karim);
        loans.acceptTerms(L1);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Accepted));
        // Due already when Accounts comes to it: sent back, never paid.
        vm.warp(dueAt);
        vm.prank(asha);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.disburseLoan(L1, PAID);
        // The seller may still take it back until it is paid out.
        vm.prank(karim);
        loans.withdrawLoan(L1);
        assertFalse(receipts.pledged(R1));

        // Withdrawn while CRM's terms wait for them, too.
        vm.prank(karim);
        loans.applyForLoan(L2, R1, wegro, AMOUNT, ASKED);
        vm.prank(omar);
        loans.recordLoan(L2, NOTE);
        vm.prank(cyra);
        loans.recommendLoan(L2, AMOUNT / 2, RATE, uint64(block.timestamp + 30 days), TERMS);
        vm.prank(karim);
        loans.withdrawLoan(L2);
        assertEq(uint8(loans.getLoan(L2).status), uint8(LoanBook.LoanStatus.Withdrawn));
    }

    function test_CrmDeclinesARecordedWeGroApplication_AndStepsAreWeGrosOnly() public {
        _applied(wegro);
        // Not before Operations records it, and only CRM.
        vm.prank(cyra);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Applied));
        loans.declineLoan(L1, keccak256("no"));
        // The seller takes back one recorded, too.
        vm.prank(omar);
        loans.recordLoan(L1, NOTE);
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotYourStep.selector, asha, Roles.CRM));
        loans.declineLoan(L1, keccak256("no"));
        vm.expectEmit(address(loans));
        emit LoanBook.LoanDeclined(L1, R1, keccak256("too little crop"), CYRA);
        vm.prank(cyra);
        loans.declineLoan(L1, keccak256("too little crop"));
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Declined));
        assertFalse(receipts.pledged(R1));
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.NewLoan));

        // A bank's application has none of WeGro's steps.
        vm.prank(karim);
        loans.applyForLoan(L2, R1, SONALI, AMOUNT, ASKED);
        vm.prank(omar);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotAWeGroLoan.selector, L2));
        loans.recordLoan(L2, NOTE);
        // Withdrawn while recorded: allowed.
        vm.prank(karim);
        loans.withdrawLoan(L2);
        vm.prank(karim);
        loans.applyForLoan(L1 ^ bytes32(uint256(7)), R1, wegro, AMOUNT, ASKED);
        vm.prank(omar);
        loans.recordLoan(L1 ^ bytes32(uint256(7)), NOTE);
        vm.prank(karim);
        loans.withdrawLoan(L1 ^ bytes32(uint256(7)));
        // Nothing asked: no application.
        vm.prank(karim);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.applyForLoan(L2 ^ bytes32(uint256(7)), R1, wegro, 0, ASKED);
    }

    // --- Default -------------------------------------------------------------------

    function test_ALoanNotRepaidByItsDueMomentHandsTheWholeReceiptToTheLender() public {
        uint64 dueAt = _approved(rupa, SONALI);
        vm.prank(mina);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotLenderSide.selector, mina, SONALI));
        loans.claimDefault(L1);
        vm.warp(dueAt - 1);
        vm.prank(rupa);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotDueYet.selector, L1, dueAt));
        loans.claimDefault(L1);

        vm.warp(dueAt);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptTransferred(R1, KARIM, SONALI, address(loans));
        vm.expectEmit(address(loans));
        emit LoanBook.LoanDefaulted(L1, R1, SONALI, RUPA);
        vm.prank(rupa);
        loans.claimDefault(L1);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Defaulted));
        WarehouseReceipt.Receipt memory r = receipts.getReceipt(R1);
        assertEq(r.owner, SONALI);
        assertEq(r.quantity, 1_000);
        assertFalse(receipts.pledged(R1));

        vm.prank(rupa);
        vm.expectRevert(
            abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Defaulted)
        );
        loans.markRepaid(L1);
    }

    // --- The receipt side ----------------------------------------------------------

    function test_OnlyLinkedContractsPledgeReleaseOrSeizeReceipts() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.NewLoan);
        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, stranger));
        receipts.pledge(R1);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, stranger));
        receipts.releasePledge(R1, false);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, stranger));
        receipts.seize(R1, SONALI);
        vm.stopPrank();

        vm.startPrank(mover);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotPledged.selector, R1));
        receipts.releasePledge(R1, false);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotPledged.selector, R1));
        receipts.seize(R1, SONALI);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, R2));
        receipts.pledge(R2);
        receipts.pledge(R1);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidRecipient.selector, bytes32(0)));
        receipts.seize(R1, bytes32(0));
        vm.stopPrank();
    }

    function test_OnlyIssuedReceiptsArePledged() public {
        // Rahim's crop sold whole: no longer issued.
        _receipt(RAHIM, rahim, R2, WarehouseReceipt.Purpose.ForSale);
        vm.startPrank(mover);
        receipts.transferPart(R2, 1_000, KARIM);
        vm.expectRevert(
            abi.encodeWithSelector(WarehouseReceipt.WrongStatus.selector, R2, WarehouseReceipt.Status.SoldOut)
        );
        receipts.pledge(R2);
        vm.stopPrank();
    }

    // --- Settlements ---------------------------------------------------------------

    bytes32 constant S1 = "SETTLE-1";
    bytes32 constant S2 = "SETTLE-2";
    bytes32 constant SETTLED = keccak256("loan reference, owed, price");
    bytes32 constant ASKING = keccak256("the seller's higher price");
    bytes32 constant REASON = keccak256("owes WeGro nothing");
    uint128 constant PRICE = 30_00; // 30 taka a kg, in poisha: 3,000 taka a unit

    /// Output offers terms for `receiptId` and its seller accepts them.
    function _agreed(bytes32 settlementId, bytes32 receiptId, bytes32 loanId, uint128 owed, uint128 price) internal {
        vm.prank(otto);
        loans.offerSettlement(settlementId, receiptId, loanId, owed, price, SETTLED);
        vm.prank(receipts.getReceipt(receiptId).owner == KARIM ? karim : rahim);
        loans.acceptSettlement(settlementId);
    }

    /// The same, confirmed by Output.
    function _settled(bytes32 settlementId, bytes32 receiptId, bytes32 loanId, uint128 owed, uint128 price) internal {
        _agreed(settlementId, receiptId, loanId, owed, price);
        vm.prank(otto);
        loans.confirmSettlement(settlementId);
    }

    function test_OutputSettlesAWeGroLoanWithTheWholeUnitsItNeeds() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        _agreed(S1, R1, bytes32(0), 10_000_00, PRICE);
        bytes32 taken = keccak256(abi.encode(R1, uint256(1)));
        // 10,000 taka at 3,000 a unit: 3.34 units, so 4 (400 kg) are taken.
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PartTransferred(R1, taken, wegro, 400);
        vm.expectEmit(address(loans));
        emit LoanBook.LoanSettled(S1, R1, KARIM, bytes32(0), taken, 400, 10_000_00, PRICE, 0, SETTLED, OTTO);
        // No commission rate linked: none; 12,000 is worth 2,000 more than owed.
        vm.expectEmit(address(loans));
        emit LoanBook.SettlementCommission(S1, 0, 0, 2_000_00);
        vm.prank(otto);
        loans.confirmSettlement(S1);

        LoanBook.Settlement memory st = loans.getSettlement(S1);
        assertEq(st.receiptId, R1);
        assertEq(st.seller, KARIM);
        assertEq(st.takenReceiptId, taken);
        assertEq(st.quantityTaken, 400);
        assertEq(st.owed, 10_000_00);
        assertEq(st.pricePerKg, PRICE);
        assertEq(st.stillOwed, 0);
        assertEq(st.extra, 2_000_00);
        assertEq(st.termsHash, SETTLED);
        assertEq(uint8(st.status), uint8(LoanBook.SettlementStatus.Settled));
        assertEq(loans.openSettlementOf(R1), bytes32(0));
        // WeGro holds the units taken; the rest is Karim's, For Sale.
        WarehouseReceipt.Receipt memory w = receipts.getReceipt(taken);
        assertEq(w.owner, wegro);
        assertEq(w.quantity, 400);
        assertEq(w.parentId, R1);
        assertEq(uint8(receipts.purposeOf(taken)), uint8(WarehouseReceipt.Purpose.ForSale));
        assertEq(receipts.getReceipt(R1).owner, KARIM);
        assertEq(receipts.getReceipt(R1).quantity, 600);
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.ForSale));

        // Settled once; the crop left is no longer for settlement.
        vm.startPrank(otto);
        vm.expectRevert(
            abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.Settled)
        );
        loans.confirmSettlement(S1);
        vm.expectRevert(
            abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.Settled)
        );
        loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.ReceiptNotSettleable.selector, R1));
        loans.offerSettlement(S2, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.stopPrank();
    }

    function test_TheSellerAndOutputBargainUntilOneAccepts() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        vm.expectEmit(address(loans));
        emit LoanBook.SettlementOffered(S1, R1, KARIM, bytes32(0), 10_000_00, PRICE, SETTLED, OTTO);
        vm.prank(otto);
        loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        assertEq(loans.openSettlementOf(R1), S1);
        // One bargaining per receipt.
        vm.prank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.SettlementOpen.selector, R1, S1));
        loans.offerSettlement(S2, R1, bytes32(0), 10_000_00, PRICE, SETTLED);

        // Only Karim answers, and only with a higher price.
        address[2] memory notHim = [rahim, otto];
        for (uint256 i; i < notHim.length; i++) {
            vm.prank(notHim[i]);
            vm.expectRevert(abi.encodeWithSelector(LoanBook.NotTheSeller.selector, notHim[i]));
            loans.counterSettlement(S1, 35_00, ASKING);
        }
        vm.startPrank(karim);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.counterSettlement(S1, PRICE, ASKING);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.counterSettlement(S1, 35_00, bytes32(0));
        vm.expectEmit(address(loans));
        emit LoanBook.SettlementCountered(S1, 35_00, ASKING, KARIM);
        loans.counterSettlement(S1, 35_00, ASKING);
        // His own price waits for Output, not for him.
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotYourStep.selector, karim, Roles.OUTPUT));
        loans.acceptSettlement(S1);
        vm.stopPrank();
        assertEq(loans.getSettlement(S1).pricePerKg, 35_00);
        assertEq(uint8(loans.getSettlement(S1).status), uint8(LoanBook.SettlementStatus.Countered));

        // Output answers with 32 taka; Karim asks 33; Output accepts.
        vm.prank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.Countered));
        loans.offerSettlement(S1, R2, bytes32(0), 10_000_00, 32_00, SETTLED);
        vm.prank(otto);
        loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, 32_00, SETTLED);
        vm.prank(karim);
        loans.counterSettlement(S1, 33_00, ASKING);
        vm.prank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.Countered));
        loans.confirmSettlement(S1);
        vm.expectEmit(address(loans));
        emit LoanBook.SettlementAgreed(S1, 33_00, OTTO);
        vm.prank(otto);
        loans.acceptSettlement(S1);
        assertEq(uint8(loans.getSettlement(S1).status), uint8(LoanBook.SettlementStatus.Agreed));
        // Agreed: nobody answers again, and the seller can no longer turn it down.
        vm.startPrank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.Agreed));
        loans.acceptSettlement(S1);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.Agreed));
        loans.rejectSettlement(S1);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.Agreed));
        loans.counterSettlement(S1, 40_00, ASKING);
        // Only Output confirms.
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotYourStep.selector, karim, Roles.OUTPUT));
        loans.confirmSettlement(S1);
        vm.stopPrank();
        vm.prank(otto);
        loans.confirmSettlement(S1);
        // 10,000 taka at 3,300 a unit: 4 units (13,200).
        assertEq(loans.getSettlement(S1).quantityTaken, 400);
        assertEq(loans.getSettlement(S1).extra, 3_200_00);
    }

    function test_TheSellerTurnsTheTermsDown_AndChoosesAgain() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        vm.prank(otto);
        loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotTheSeller.selector, rahim));
        loans.rejectSettlement(S1);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PurposeChosen(R1, KARIM, WarehouseReceipt.Purpose.NotChosen);
        vm.expectEmit(address(loans));
        emit LoanBook.SettlementRejected(S1, R1, KARIM);
        vm.prank(karim);
        loans.rejectSettlement(S1);
        assertEq(uint8(loans.getSettlement(S1).status), uint8(LoanBook.SettlementStatus.Returned));
        assertEq(loans.openSettlementOf(R1), bytes32(0));
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.Returned));
        loans.rejectSettlement(S1);
        // He may choose Loan Settlement again, and turn down his own higher price's answer too.
        vm.prank(karim);
        receipts.choosePurpose(R1, WarehouseReceipt.Purpose.LoanSettlement);
        vm.prank(otto);
        loans.offerSettlement(S2, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.startPrank(karim);
        loans.counterSettlement(S2, 40_00, ASKING);
        loans.rejectSettlement(S2);
        vm.stopPrank();
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.NotChosen));
    }

    function test_TheCommissionComesOffTheValueFirst_AndTheExtraIsPaidOnce() public {
        RateBook rates = new RateBook(100);
        bytes32 top = registry.DEFAULT_ADMIN_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, top));
        loans.setCommissionRates(ICommissionRate(address(rates)));
        vm.expectEmit(address(loans));
        emit LoanBook.CommissionRatesSet(address(rates));
        vm.prank(superAdmin);
        loans.setCommissionRates(ICommissionRate(address(rates)));

        // 11,880 taka owed: 4 units are 12,000, less 1% = 11,880, exactly enough.
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        _settled(S1, R1, bytes32(0), 11_880_00, PRICE);
        LoanBook.Settlement memory st = loans.getSettlement(S1);
        assertEq(st.quantityTaken, 400);
        assertEq(st.commissionBps, 100);
        assertEq(st.commission, 120_00);
        assertEq(st.extra, 0);
        assertEq(st.stillOwed, 0);

        // A poisha more needs a fifth unit: 15,000, less 150, leaves 2,969.99 over.
        _receipt(KARIM, karim, R2, WarehouseReceipt.Purpose.LoanSettlement);
        _settled(S2, R2, bytes32(0), 11_880_01, PRICE);
        st = loans.getSettlement(S2);
        assertEq(st.quantityTaken, 500);
        assertEq(st.commission, 150_00);
        assertEq(st.extra, 2_969_99);

        // Accounts pays the extra once; nothing is due on a settlement with none.
        bytes32 ref = keccak256("BEFTN-77");
        bytes32 payout = keccak256("payout fingerprint");
        vm.prank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotLenderSide.selector, otto, wegro));
        loans.recordSettlementPayout(S2, ref, payout);
        vm.startPrank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NoPayoutDue.selector, S1));
        loans.recordSettlementPayout(S1, ref, payout);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.recordSettlementPayout(S2, bytes32(0), payout);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.recordSettlementPayout(S2, ref, bytes32(0));
        vm.expectEmit(address(loans));
        emit LoanBook.SettlementPaidOut(S2, payout, ref, ASHA);
        loans.recordSettlementPayout(S2, ref, payout);
        assertEq(loans.getSettlement(S2).payoutHash, payout);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NoPayoutDue.selector, S2));
        loans.recordSettlementPayout(S2, ref, payout);
        vm.expectRevert(
            abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, bytes32("SETTLE-9"), LoanBook.SettlementStatus.None)
        );
        loans.recordSettlementPayout("SETTLE-9", ref, payout);
        vm.stopPrank();
    }

    function test_TheCommissionRoundsHalfUp_AndTheUnitsStillCover() public {
        RateBook rates = new RateBook(500);
        vm.prank(superAdmin);
        loans.setCommissionRates(ICommissionRate(address(rates)));
        // 1 poisha a kg in 10 kg units at 5%: a unit is worth 10, 9.5 after
        // commission. 19 owed needs 2 units: 20 less 1 commission = 19.
        _receiptIn(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement, 200, 10);
        _settled(S1, R1, bytes32(0), 19, 1);
        assertEq(loans.getSettlement(S1).quantityTaken, 20);
        assertEq(loans.getSettlement(S1).commission, 1);
        assertEq(loans.getSettlement(S1).extra, 0);
        // 20 owed needs 3 units: 30, commission 1.5 rounded up to 2, 8 over.
        _receiptIn(KARIM, karim, R2, WarehouseReceipt.Purpose.LoanSettlement, 200, 10);
        _settled(S2, R2, bytes32(0), 20, 1);
        assertEq(loans.getSettlement(S2).quantityTaken, 30);
        assertEq(loans.getSettlement(S2).commission, 2);
        assertEq(loans.getSettlement(S2).extra, 8);
    }

    function test_AnAdminActsForWeGroAndABanksOwnStaffForIt() public view {
        assertTrue(loans.actsFor(wegro, admin));
        // The super admin holds every office power.
        assertTrue(loans.actsFor(wegro, superAdmin));
        // Accounts settles WeGro's loans, but does not handle its crop.
        assertFalse(loans.actsFor(wegro, asha));
        assertTrue(loans.actsFor(SONALI, rupa));
        assertFalse(loans.actsFor(SONALI, mina));
        // Lender staff not placed at any bank, and someone not registered.
        assertFalse(loans.actsFor(SONALI, joy));
        assertFalse(loans.actsFor(SONALI, stranger));
        assertFalse(loans.actsFor(SONALI, admin));
        // No such lender.
        assertFalse(loans.actsFor(keccak256("LENDER-NONE"), rupa));
    }

    function test_ABankCollectsTheCropItClaimedOnADefault() public {
        vm.prank(superAdmin);
        receipts.setLenderDesk(loans);
        uint64 dueAt = _approved(rupa, SONALI);
        vm.warp(dueAt);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PurposeChosen(R1, SONALI, WarehouseReceipt.Purpose.ForSale);
        vm.prank(rupa);
        loans.claimDefault(L1);
        // The bank's own crop now: for sale, for it to sell or collect.
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.ForSale));

        bytes32 rel = "REL-1";
        bytes32 who = keccak256("the collector the bank named");
        // Another bank's staff, and the seller who lost it, may not.
        for (uint256 i; i < 2; i++) {
            address other = i == 0 ? mina : karim;
            vm.prank(other);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotHolder.selector, other));
            receipts.requestRelease(rel, R1, 500, who);
        }
        vm.prank(rupa);
        receipts.requestRelease(rel, R1, 500, who);
        assertEq(receipts.getRelease(rel).holder, SONALI);

        vm.prank(mina);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotHolder.selector, mina));
        receipts.cancelRelease(rel);
        // The bank's side may dispute it, as a holder may.
        vm.prank(rupa);
        receipts.disputeRelease(rel, keccak256("not what we asked for"));
        assertEq(uint8(receipts.getRelease(rel).status), uint8(WarehouseReceipt.ReleaseStatus.Disputed));
    }

    function test_AnAdminCollectsWeGrosCropAndCancelsAccountsMayNot() public {
        vm.prank(superAdmin);
        receipts.setLenderDesk(loans);
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        _settled(S1, R1, bytes32(0), 40_000_00, PRICE);

        bytes32 rel = "REL-1";
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotHolder.selector, asha));
        receipts.requestRelease(rel, R1, 1_000, keccak256("collector"));
        vm.prank(admin);
        receipts.requestRelease(rel, R1, 1_000, keccak256("collector"));
        assertEq(receipts.getRelease(rel).holder, wegro);
        vm.prank(superAdmin);
        receipts.cancelRelease(rel);
        assertEq(uint8(receipts.getRelease(rel).status), uint8(WarehouseReceipt.ReleaseStatus.Cancelled));
    }

    function test_OnlyTheSuperAdminLinksTheLenderDesk() public {
        bytes32 superRole = registry.DEFAULT_ADMIN_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, superRole));
        receipts.setLenderDesk(loans);
        vm.startPrank(superAdmin);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.setLenderDesk(ILenderDesk(address(0)));
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.LenderDeskSet(address(loans));
        receipts.setLenderDesk(loans);
        vm.stopPrank();
        assertEq(address(receipts.lenderDesk()), address(loans));
    }

    function test_CropWorthLessThanTheLoanIsAllTakenAndTheRestStaysOwed() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        // 40,000 taka needs 14 units; the tonne is 10, worth 30,000.
        // The super admin holds every office power.
        vm.prank(superAdmin);
        loans.offerSettlement(S1, R1, bytes32(0), 40_000_00, PRICE, SETTLED);
        vm.prank(karim);
        loans.acceptSettlement(S1);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptTransferred(R1, KARIM, wegro, address(loans));
        vm.expectEmit(address(loans));
        emit LoanBook.LoanSettled(S1, R1, KARIM, bytes32(0), R1, 1_000, 40_000_00, PRICE, 10_000_00, SETTLED, Roles.SUPER_ADMIN_ID);
        vm.prank(superAdmin);
        loans.confirmSettlement(S1);
        assertEq(loans.getSettlement(S1).stillOwed, 10_000_00);
        assertEq(loans.getSettlement(S1).extra, 0);
        assertEq(receipts.getReceipt(R1).owner, wegro);
        assertEq(receipts.getReceipt(R1).quantity, 1_000);
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.ForSale));
    }

    function test_CropWorthExactlyTheLoanIsAllTakenAndNothingStaysOwed() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        _settled(S1, R1, bytes32(0), 30_000_00, PRICE);
        LoanBook.Settlement memory st = loans.getSettlement(S1);
        assertEq(st.takenReceiptId, R1);
        assertEq(st.quantityTaken, 1_000);
        assertEq(st.stillOwed, 0);
        assertEq(st.extra, 0);
    }

    bytes32 constant R3 = "RCPT-0003";

    function test_SettlingARunningWeGroLoanTheCropCoversClosesIt() public {
        _wegroRunning();
        _receipt(KARIM, karim, R2, WarehouseReceipt.Purpose.LoanSettlement);
        _agreed(S1, R2, L1, 10_000_00, PRICE);
        vm.expectEmit(address(loans));
        emit LoanBook.LoanSettled(
            S1, R2, KARIM, L1, keccak256(abi.encode(R2, uint256(1))), 400, 10_000_00, PRICE, 0, SETTLED, OTTO
        );
        vm.expectEmit(address(loans));
        emit LoanBook.LoanRepaid(L1, R1, OTTO);
        vm.prank(otto);
        loans.confirmSettlement(S1);

        assertEq(loans.getSettlement(S1).loanId, L1);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Repaid));
        // The crop pledged for the loan is the seller's again, For Sale.
        assertFalse(receipts.pledged(R1));
        assertEq(receipts.getReceipt(R1).owner, KARIM);
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.ForSale));
    }

    function test_SettlementTakesWholeUnitsOfTheReceiptsOwnSize() public {
        // 1,050 kg in 75 kg units.
        _receiptIn(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement, 1_050, 75);
        // 10,000 taka at 75 x 30 = 2,250 a unit: 4.44 units, so 5 (375 kg) are taken.
        _settled(S1, R1, bytes32(0), 10_000_00, PRICE);
        LoanBook.Settlement memory st = loans.getSettlement(S1);
        assertEq(st.quantityTaken, 375);
        assertEq(st.stillOwed, 0);
        assertEq(receipts.getReceipt(st.takenReceiptId).quantity, 375);
        assertEq(receipts.unitSizeOf(st.takenReceiptId), 75);
        assertEq(receipts.getReceipt(R1).quantity, 675);
    }

    function test_CropShortOfARunningLoanLeavesItRunningUntilTheRestIsSettled() public {
        _wegroRunning();
        _receipt(KARIM, karim, R2, WarehouseReceipt.Purpose.LoanSettlement);
        // 40,000 taka; the tonne is worth 30,000: all taken, 10,000 still owed.
        _settled(S1, R2, L1, 40_000_00, PRICE);
        assertEq(loans.getSettlement(S1).stillOwed, 10_000_00);
        assertEq(receipts.getReceipt(R2).owner, wegro);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Active));
        assertTrue(receipts.pledged(R1));
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.NewLoan));

        // Another receipt pays the rest, and the loan closes.
        _receipt(KARIM, karim, R3, WarehouseReceipt.Purpose.LoanSettlement);
        _settled(S2, R3, L1, 10_000_00, PRICE);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Repaid));
        assertFalse(receipts.pledged(R1));
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.ForSale));
    }

    function test_OnlyTheSellersRunningWeGroLoanIsSettled() public {
        _receipt(KARIM, karim, R2, WarehouseReceipt.Purpose.LoanSettlement);
        vm.startPrank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LoanNotFound.selector, L1));
        loans.offerSettlement(S1, R2, L1, 10_000_00, PRICE, SETTLED);
        vm.stopPrank();

        // Applied but not yet lent.
        _applied(wegro);
        vm.prank(otto);
        vm.expectRevert(
            abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Applied)
        );
        loans.offerSettlement(S1, R2, L1, 10_000_00, PRICE, SETTLED);
        _wegroRuns(L1);

        // Rahim's crop pays no loan of Karim's.
        _receipt(RAHIM, rahim, R3, WarehouseReceipt.Purpose.LoanSettlement);
        vm.prank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotSellersWeGroLoan.selector, L1));
        loans.offerSettlement(S1, R3, L1, 10_000_00, PRICE, SETTLED);

        // A bank's loan is the bank's to close, not WeGro's.
        bytes32 r4 = "RCPT-0004";
        _receipt(KARIM, karim, r4, WarehouseReceipt.Purpose.NewLoan);
        vm.prank(karim);
        loans.applyForLoan(L2, r4, SONALI, AMOUNT, ASKED);
        vm.prank(rupa);
        loans.approveLoan(L2, AMOUNT, RATE, uint64(block.timestamp + 180 days), TERMS);
        vm.prank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotSellersWeGroLoan.selector, L2));
        loans.offerSettlement(S1, R2, L2, 10_000_00, PRICE, SETTLED);

        // Agreed, then repaid another way before it is confirmed: refused then.
        _agreed(S1, R2, L1, 10_000_00, PRICE);
        vm.prank(asha);
        loans.markRepaid(L1);
        vm.prank(otto);
        vm.expectRevert(
            abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Repaid)
        );
        loans.confirmSettlement(S1);
    }

    function test_OnlyOutputOffersAndConfirms_WithWholeTerms() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        // Accounts, a bank's staff, the admin and the seller offer nothing.
        address[4] memory others = [asha, rupa, admin, karim];
        for (uint256 i; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(LoanBook.NotYourStep.selector, others[i], Roles.OUTPUT));
            loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        }
        vm.startPrank(otto);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.offerSettlement(bytes32(0), R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, PRICE, bytes32(0));
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.offerSettlement(S1, R1, bytes32(0), 0, PRICE, SETTLED);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, 0, SETTLED);
        // Nothing offered yet: nothing to accept, confirm or answer.
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.None));
        loans.acceptSettlement(S1);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.None));
        loans.confirmSettlement(S1);
        vm.stopPrank();
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.None));
        loans.counterSettlement(S1, 35_00, ASKING);
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.None));
        loans.rejectSettlement(S1);
        // Offered: waiting for the seller, not for Output.
        vm.startPrank(otto);
        loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.WrongSettlementStatus.selector, S1, LoanBook.SettlementStatus.Offered));
        loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotTheSeller.selector, otto));
        loans.acceptSettlement(S1);
        vm.stopPrank();
    }

    function test_OnlyIssuedLoanSettlementReceiptsOfSellersAreSettled() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.NewLoan);
        // Rahim's crop sold whole: no longer issued.
        _receipt(RAHIM, rahim, R2, WarehouseReceipt.Purpose.ForSale);
        vm.prank(mover);
        receipts.transferPart(R2, 1_000, KARIM);
        vm.startPrank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.ReceiptNotSettleable.selector, R1));
        loans.offerSettlement(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.ReceiptNotSettleable.selector, R2));
        loans.offerSettlement(S1, R2, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.ReceiptNotSettleable.selector, bytes32("RCPT-NONE")));
        loans.offerSettlement(S1, "RCPT-NONE", bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.stopPrank();
    }

    function test_OutputReturnsAReceiptToASellerWhoOwesWeGroNothing() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PurposeChosen(R1, KARIM, WarehouseReceipt.Purpose.NotChosen);
        vm.expectEmit(address(loans));
        emit LoanBook.SettlementReturned(S1, R1, KARIM, REASON, OTTO);
        vm.prank(otto);
        loans.returnSettlement(S1, R1, REASON);
        LoanBook.Settlement memory st = loans.getSettlement(S1);
        assertEq(st.receiptId, R1);
        assertEq(st.seller, KARIM);
        assertEq(st.termsHash, REASON);
        assertEq(st.takenReceiptId, bytes32(0));
        assertEq(uint8(st.status), uint8(LoanBook.SettlementStatus.Returned));
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.NotChosen));
        // Karim chooses again.
        vm.prank(karim);
        receipts.choosePurpose(R1, WarehouseReceipt.Purpose.ForSale);

        vm.startPrank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.SettlementExists.selector, S1));
        loans.returnSettlement(S1, R1, REASON);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.returnSettlement(bytes32(0), R1, REASON);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.returnSettlement(S2, R1, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(LoanBook.ReceiptNotSettleable.selector, R1));
        loans.returnSettlement(S2, R1, REASON);
        vm.stopPrank();
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotYourStep.selector, asha, Roles.OUTPUT));
        loans.returnSettlement(S2, R1, REASON);
        // Not while it is being bargained.
        _receipt(KARIM, karim, R2, WarehouseReceipt.Purpose.LoanSettlement);
        vm.prank(otto);
        loans.offerSettlement(S2, R2, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.prank(otto);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.SettlementOpen.selector, R2, S2));
        loans.returnSettlement("SETTLE-3", R2, REASON);
    }

    function test_OnlyLinkedContractsTakeOrReturnSettlementCrop() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, stranger));
        receipts.takeForSettlement(R1, 100, wegro);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, stranger));
        receipts.returnForChoice(R1);
        vm.stopPrank();

        vm.startPrank(mover);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidRecipient.selector, bytes32(0)));
        receipts.takeForSettlement(R1, 100, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidRecipient.selector, KARIM));
        receipts.takeForSettlement(R1, 100, KARIM);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 0, 1_000));
        receipts.takeForSettlement(R1, 0, wegro);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 1_100, 1_000));
        receipts.takeForSettlement(R1, 1_100, wegro);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotWholeUnits.selector, 150));
        receipts.takeForSettlement(R1, 150, wegro);
        vm.stopPrank();
        // Only issued Loan Settlement crop.
        _receipt(KARIM, karim, R2, WarehouseReceipt.Purpose.ForSale);
        vm.startPrank(mover);
        vm.expectRevert(
            abi.encodeWithSelector(
                WarehouseReceipt.PurposeNotAllowed.selector,
                R2,
                WarehouseReceipt.Purpose.ForSale,
                WarehouseReceipt.Purpose.LoanSettlement
            )
        );
        receipts.returnForChoice(R2);
        receipts.transferPart(R2, 1_000, RAHIM);
        vm.expectRevert(
            abi.encodeWithSelector(WarehouseReceipt.WrongStatus.selector, R2, WarehouseReceipt.Status.SoldOut)
        );
        receipts.returnForChoice(R2);
        vm.stopPrank();
    }
}

/// A commission rate, as the order book keeps it.
contract RateBook {
    uint16 public commissionBps;

    constructor(uint16 bps) {
        commissionBps = bps;
    }
}
