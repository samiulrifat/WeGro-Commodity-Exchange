// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {Roles} from "../contracts/access/Roles.sol";
import {ProductRegistry} from "../contracts/catalog/ProductRegistry.sol";
import {LoanBook} from "../contracts/lending/LoanBook.sol";
import {ILenderDesk} from "../contracts/lending/ILenderDesk.sol";
import {WarehouseReceipt} from "../contracts/warehouse/WarehouseReceipt.sol";

contract LoanBookTest is Test {
    AccessRegistry registry;
    WarehouseReceipt receipts;
    ProductRegistry products;
    LoanBook loans;

    address superAdmin = makeAddr("superAdmin");
    address admin = makeAddr("tania");
    address asha = makeAddr("asha"); // Accounts, acts for WeGro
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
        loans.applyForLoan(L1, R1, lenderId, ASKED);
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
        loans.applyForLoan(L1, R1, SONALI, ASKED);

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
        loans.applyForLoan(L2, R1, wegro, ASKED);
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LoanExists.selector, L1));
        loans.applyForLoan(L1, R1, wegro, ASKED);
    }

    function test_OnlyTheHoldingSellerAppliesToAnActiveLender() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.NewLoan);
        _receipt(RAHIM, rahim, R2, WarehouseReceipt.Purpose.ForSale);

        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotBorrower.selector, rahim));
        loans.applyForLoan(L1, R1, SONALI, ASKED);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotBorrower.selector, stranger));
        loans.applyForLoan(L1, R1, SONALI, ASKED);

        vm.startPrank(karim);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.applyForLoan(bytes32(0), R1, SONALI, ASKED);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.applyForLoan(L1, R1, SONALI, bytes32(0));
        bytes32 none = keccak256("LENDER-NONE");
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderNotFound.selector, none));
        loans.applyForLoan(L1, R1, none, ASKED);
        vm.stopPrank();

        // A bank taking no new loans.
        vm.prank(superAdmin);
        loans.setLenderActive(AGRANI, false);
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderInactive.selector, AGRANI));
        loans.applyForLoan(L1, R1, AGRANI, ASKED);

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
        loans.applyForLoan(L1, R2, SONALI, ASKED);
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
        loans.applyForLoan(L2, R1, wegro, ASKED);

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

    function test_AccountsAndTheSuperAdminDecideWeGrosLoans() public {
        _applied(wegro);
        vm.prank(rupa);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotLenderSide.selector, rupa, wegro));
        loans.approveLoan(L1, AMOUNT, RATE, uint64(block.timestamp + 30 days), TERMS);

        uint64 dueAt = uint64(block.timestamp + 30 days);
        vm.expectEmit(address(loans));
        emit LoanBook.LoanApproved(L1, R1, AMOUNT, RATE, dueAt, TERMS, ASHA);
        vm.prank(asha);
        loans.approveLoan(L1, AMOUNT, RATE, dueAt, TERMS);

        // Repaid: For Sale again, and free.
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PurposeChosen(R1, KARIM, WarehouseReceipt.Purpose.ForSale);
        vm.expectEmit(address(loans));
        emit LoanBook.LoanRepaid(L1, R1, Roles.SUPER_ADMIN_ID);
        vm.prank(superAdmin);
        loans.markRepaid(L1);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Repaid));
        assertFalse(receipts.pledged(R1));
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.ForSale));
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
    bytes32 constant REASON = keccak256("owes WeGro nothing");
    uint128 constant PRICE = 30_00; // 30 taka a kg, in poisha: 3,000 taka a unit

    function test_AccountsSettlesAWeGroLoanWithTheWholeUnitsItNeeds() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        bytes32 taken = keccak256(abi.encode(R1, uint256(1)));
        // 10,000 taka at 3,000 a unit: 3.34 units, so 4 (400 kg) are taken.
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PartTransferred(R1, taken, wegro, 400);
        vm.expectEmit(address(loans));
        emit LoanBook.LoanSettled(S1, R1, KARIM, bytes32(0), taken, 400, 10_000_00, PRICE, 0, SETTLED, ASHA);
        vm.prank(asha);
        loans.settleWithCrop(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);

        LoanBook.Settlement memory st = loans.getSettlement(S1);
        assertEq(st.receiptId, R1);
        assertEq(st.seller, KARIM);
        assertEq(st.takenReceiptId, taken);
        assertEq(st.quantityTaken, 400);
        assertEq(st.owed, 10_000_00);
        assertEq(st.pricePerKg, PRICE);
        assertEq(st.stillOwed, 0);
        assertEq(st.termsHash, SETTLED);
        assertEq(uint8(st.status), uint8(LoanBook.SettlementStatus.Settled));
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
        vm.startPrank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.SettlementExists.selector, S1));
        loans.settleWithCrop(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(
            abi.encodeWithSelector(
                WarehouseReceipt.PurposeNotAllowed.selector,
                R1,
                WarehouseReceipt.Purpose.ForSale,
                WarehouseReceipt.Purpose.LoanSettlement
            )
        );
        loans.settleWithCrop(S2, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.stopPrank();
    }

    // --- A lender's own crop -----------------------------------------------------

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
        vm.prank(asha);
        loans.settleWithCrop(S1, R1, bytes32(0), 40_000_00, PRICE, SETTLED);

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
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptTransferred(R1, KARIM, wegro, address(loans));
        vm.expectEmit(address(loans));
        emit LoanBook.LoanSettled(S1, R1, KARIM, bytes32(0), R1, 1_000, 40_000_00, PRICE, 10_000_00, SETTLED, Roles.SUPER_ADMIN_ID);
        // The super admin holds every office power.
        vm.prank(superAdmin);
        loans.settleWithCrop(S1, R1, bytes32(0), 40_000_00, PRICE, SETTLED);
        assertEq(loans.getSettlement(S1).stillOwed, 10_000_00);
        assertEq(receipts.getReceipt(R1).owner, wegro);
        assertEq(receipts.getReceipt(R1).quantity, 1_000);
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.ForSale));
    }

    function test_CropWorthExactlyTheLoanIsAllTakenAndNothingStaysOwed() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        vm.prank(asha);
        loans.settleWithCrop(S1, R1, bytes32(0), 30_000_00, PRICE, SETTLED);
        LoanBook.Settlement memory st = loans.getSettlement(S1);
        assertEq(st.takenReceiptId, R1);
        assertEq(st.quantityTaken, 1_000);
        assertEq(st.stillOwed, 0);
    }

    bytes32 constant R3 = "RCPT-0003";

    function test_SettlingARunningWeGroLoanTheCropCoversClosesIt() public {
        _approved(asha, wegro);
        _receipt(KARIM, karim, R2, WarehouseReceipt.Purpose.LoanSettlement);
        vm.expectEmit(address(loans));
        emit LoanBook.LoanSettled(
            S1, R2, KARIM, L1, keccak256(abi.encode(R2, uint256(1))), 400, 10_000_00, PRICE, 0, SETTLED, ASHA
        );
        vm.expectEmit(address(loans));
        emit LoanBook.LoanRepaid(L1, R1, ASHA);
        vm.prank(asha);
        loans.settleWithCrop(S1, R2, L1, 10_000_00, PRICE, SETTLED);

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
        vm.prank(asha);
        loans.settleWithCrop(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        LoanBook.Settlement memory st = loans.getSettlement(S1);
        assertEq(st.quantityTaken, 375);
        assertEq(st.stillOwed, 0);
        assertEq(receipts.getReceipt(st.takenReceiptId).quantity, 375);
        assertEq(receipts.unitSizeOf(st.takenReceiptId), 75);
        assertEq(receipts.getReceipt(R1).quantity, 675);
    }

    function test_CropShortOfARunningLoanLeavesItRunningUntilTheRestIsSettled() public {
        _approved(asha, wegro);
        _receipt(KARIM, karim, R2, WarehouseReceipt.Purpose.LoanSettlement);
        // 40,000 taka; the tonne is worth 30,000: all taken, 10,000 still owed.
        vm.prank(asha);
        loans.settleWithCrop(S1, R2, L1, 40_000_00, PRICE, SETTLED);
        assertEq(loans.getSettlement(S1).stillOwed, 10_000_00);
        assertEq(receipts.getReceipt(R2).owner, wegro);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Active));
        assertTrue(receipts.pledged(R1));
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.NewLoan));

        // Another receipt pays the rest, and the loan closes.
        _receipt(KARIM, karim, R3, WarehouseReceipt.Purpose.LoanSettlement);
        vm.prank(asha);
        loans.settleWithCrop(S2, R3, L1, 10_000_00, PRICE, SETTLED);
        assertEq(uint8(loans.getLoan(L1).status), uint8(LoanBook.LoanStatus.Repaid));
        assertFalse(receipts.pledged(R1));
        assertEq(uint8(receipts.purposeOf(R1)), uint8(WarehouseReceipt.Purpose.ForSale));
    }

    function test_OnlyTheSellersRunningWeGroLoanIsSettled() public {
        _receipt(KARIM, karim, R2, WarehouseReceipt.Purpose.LoanSettlement);
        vm.startPrank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LoanNotFound.selector, L1));
        loans.settleWithCrop(S1, R2, L1, 10_000_00, PRICE, SETTLED);
        vm.stopPrank();

        // Applied but not yet lent.
        _applied(wegro);
        vm.prank(asha);
        vm.expectRevert(
            abi.encodeWithSelector(LoanBook.WrongLoanStatus.selector, L1, LoanBook.LoanStatus.Applied)
        );
        loans.settleWithCrop(S1, R2, L1, 10_000_00, PRICE, SETTLED);
        vm.prank(asha);
        loans.approveLoan(L1, AMOUNT, RATE, uint64(block.timestamp + 180 days), TERMS);

        // Rahim's crop pays no loan of Karim's.
        _receipt(RAHIM, rahim, R3, WarehouseReceipt.Purpose.LoanSettlement);
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotSellersWeGroLoan.selector, L1));
        loans.settleWithCrop(S1, R3, L1, 10_000_00, PRICE, SETTLED);

        // A bank's loan is the bank's to close, not WeGro's.
        bytes32 r4 = "RCPT-0004";
        _receipt(KARIM, karim, r4, WarehouseReceipt.Purpose.NewLoan);
        vm.prank(karim);
        loans.applyForLoan(L2, r4, SONALI, ASKED);
        vm.prank(rupa);
        loans.approveLoan(L2, AMOUNT, RATE, uint64(block.timestamp + 180 days), TERMS);
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotSellersWeGroLoan.selector, L2));
        loans.settleWithCrop(S1, R2, L2, 10_000_00, PRICE, SETTLED);
    }

    function test_OnlyAccountsSettleWeGroLoans_WithWholeTerms() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        // A bank's staff, the admin and the seller act for no WeGro loan.
        address[3] memory others = [rupa, admin, karim];
        for (uint256 i; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(LoanBook.NotLenderSide.selector, others[i], wegro));
            loans.settleWithCrop(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        }
        vm.startPrank(asha);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.settleWithCrop(bytes32(0), R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.settleWithCrop(S1, R1, bytes32(0), 10_000_00, PRICE, bytes32(0));
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.settleWithCrop(S1, R1, bytes32(0), 0, PRICE, SETTLED);
        vm.expectRevert(LoanBook.InvalidTerms.selector);
        loans.settleWithCrop(S1, R1, bytes32(0), 10_000_00, 0, SETTLED);
        vm.stopPrank();
    }

    function test_OnlyIssuedLoanSettlementReceiptsAreSettled() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.NewLoan);
        // Rahim's crop sold whole: no longer issued.
        _receipt(RAHIM, rahim, R2, WarehouseReceipt.Purpose.ForSale);
        vm.prank(mover);
        receipts.transferPart(R2, 1_000, KARIM);
        vm.startPrank(asha);
        vm.expectRevert(
            abi.encodeWithSelector(
                WarehouseReceipt.PurposeNotAllowed.selector,
                R1,
                WarehouseReceipt.Purpose.NewLoan,
                WarehouseReceipt.Purpose.LoanSettlement
            )
        );
        loans.settleWithCrop(S1, R1, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(
            abi.encodeWithSelector(WarehouseReceipt.WrongStatus.selector, R2, WarehouseReceipt.Status.SoldOut)
        );
        loans.settleWithCrop(S1, R2, bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, bytes32("RCPT-NONE")));
        loans.settleWithCrop(S1, "RCPT-NONE", bytes32(0), 10_000_00, PRICE, SETTLED);
        vm.stopPrank();
    }

    function test_AccountsReturnsAReceiptToASellerWhoOwesWeGroNothing() public {
        _receipt(KARIM, karim, R1, WarehouseReceipt.Purpose.LoanSettlement);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PurposeChosen(R1, KARIM, WarehouseReceipt.Purpose.NotChosen);
        vm.expectEmit(address(loans));
        emit LoanBook.SettlementReturned(S1, R1, KARIM, REASON, ASHA);
        vm.prank(asha);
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

        vm.startPrank(asha);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.SettlementExists.selector, S1));
        loans.returnSettlement(S1, R1, REASON);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.returnSettlement(bytes32(0), R1, REASON);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.returnSettlement(S2, R1, bytes32(0));
        vm.expectRevert(
            abi.encodeWithSelector(
                WarehouseReceipt.PurposeNotAllowed.selector,
                R1,
                WarehouseReceipt.Purpose.ForSale,
                WarehouseReceipt.Purpose.LoanSettlement
            )
        );
        loans.returnSettlement(S2, R1, REASON);
        vm.stopPrank();
        vm.prank(rupa);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotLenderSide.selector, rupa, wegro));
        loans.returnSettlement(S2, R1, REASON);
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
    }
}
