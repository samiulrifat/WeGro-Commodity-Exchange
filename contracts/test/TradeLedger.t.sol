// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {WarehouseReceipt} from "../contracts/warehouse/WarehouseReceipt.sol";
import {TradeLedger} from "../contracts/trade/TradeLedger.sol";
import {ProductRegistry} from "../contracts/catalog/ProductRegistry.sol";

contract TradeLedgerTest is Test {
    AccessRegistry registry;
    WarehouseReceipt receipts;
    TradeLedger trade;

    address superAdmin = makeAddr("superAdmin");
    address admin = makeAddr("tania");
    address accounts = makeAddr("farhana");
    address rahim = makeAddr("rahim"); // seller who deposited R1
    address nadia = makeAddr("nadia"); // another seller
    address habib = makeAddr("habib"); // Bogura site
    address dalia = makeAddr("dalia"); // Dhaka site
    address sabbir = makeAddr("sabbir"); // buyer
    address mitu = makeAddr("mitu"); // buyer
    address karim = makeAddr("karim"); // an external seller
    address nasrin = makeAddr("nasrin"); // quality inspector at Bogura

    uint256 constant TK = 100;

    bytes32 constant RAHIM = keccak256("SELLER-0002");
    bytes32 constant NADIA = keccak256("SELLER-0003");
    bytes32 constant HABIB = keccak256("WAREHOUSE-0001");
    bytes32 constant DALIA = keccak256("WAREHOUSE-0002");
    bytes32 constant SABBIR = keccak256("BUYER-0001");
    bytes32 constant MITU = keccak256("BUYER-0002");
    bytes32 constant KARIM = keccak256("SELLER-0001");
    bytes32 constant POTATO = "POTATO";

    bytes32 constant BOGURA = "WH-BOGURA-01";
    bytes32 constant DHAKA = "WH-DHAKA-02";
    bytes32 constant R1 = "RCPT-0001"; // 5,000 kg
    bytes32 constant NASRIN = keccak256("INSPECTOR-0001");
    bytes32 constant MAIZE_BOG = "MAIZE-BOG";
    uint256 constant ASK = 30 * TK; // Tk 30/kg

    bytes32 BUYER;
    bytes32 ADMIN_ROLE;
    bytes32 ACCOUNTS_ROLE;
    uint256 refCount;

    function setUp() public {
        vm.warp(1_780_000_000);
        registry = new AccessRegistry(superAdmin);
        receipts = new WarehouseReceipt(registry);
        trade = new TradeLedger(registry, receipts, 7 days);
        BUYER = registry.BUYER_ROLE();
        ADMIN_ROLE = registry.ADMIN_ROLE();
        ACCOUNTS_ROLE = registry.ACCOUNTS_ROLE();

        vm.startPrank(superAdmin);
        _person(keccak256("STAFF-ADMIN"), ADMIN_ROLE, admin);
        _person(keccak256("STAFF-ACCOUNTS"), ACCOUNTS_ROLE, accounts);
        receipts.setLinkedContract(address(trade), true);
        receipts.setProductRegistry(new ProductRegistry(registry, receipts));
        _person(NASRIN, registry.INSPECTOR_ROLE(), nasrin);
        vm.stopPrank();

        vm.startPrank(admin);
        _person(RAHIM, registry.SELLER_ROLE(), rahim);
        _person(NADIA, registry.SELLER_ROLE(), nadia);
        _person(HABIB, registry.WAREHOUSE_ROLE(), habib);
        _person(DALIA, registry.WAREHOUSE_ROLE(), dalia);
        _person(SABBIR, BUYER, sabbir);
        _person(MITU, BUYER, mitu);
        _person(KARIM, registry.SELLER_ROLE(), karim);
        receipts.registerSite(BOGURA, keccak256("bogura"));
        receipts.registerSite(DHAKA, keccak256("dhaka"));
        receipts.assignOperator(HABIB, BOGURA);
        receipts.assignOperator(DALIA, DHAKA);
        receipts.setInspector(NASRIN, BOGURA, true);
        receipts.products().registerProduct(
            MAIZE_BOG,
            "MAIZE",
            BOGURA,
            ProductRegistry.Terms({lotSize: 1_000, priceUnitSize: 1, tick: 10, priceLimitBps: 1_000, active: true}),
            keccak256("maize bogura")
        );
        vm.stopPrank();

        // Habib records Rahim's 5,000 kg of maize; Nasrin confirms it.
        vm.prank(habib);
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 5_000, uint64(block.timestamp + 180 days), keccak256("intake"));
        vm.prank(nasrin);
        receipts.confirmIntake(R1);
    }

    // --- helpers ---------------------------------------------------------------

    function _person(bytes32 id, bytes32 role, address account) internal {
        registry.registerParticipant(id, role, account, keccak256(abi.encode(id)));
        registry.verifyParticipant(id);
    }

    /// Rahim lists all 5,000 kg of R1, his receipt, at Tk 30/kg.
    function _receiptListing() internal returns (uint256) {
        vm.prank(rahim);
        return trade.listReceipt(R1, ASK);
    }

    function _offer(address buyer, uint256 listingId, uint256 kg, uint256 price) internal returns (uint256) {
        vm.prank(buyer);
        return trade.makeOffer(listingId, kg, price);
    }

    /// The seller of R1 approves an offer on it.
    function _approve(uint256 offerId) internal {
        vm.prank(rahim);
        trade.approveOffer(offerId);
    }

    function _pay(uint256 offerId) internal {
        vm.prank(accounts);
        trade.confirmBuyerPayment(offerId, bytes32(++refCount));
    }

    function _deliver(uint256 offerId, address handler, address buyer, uint256 kg) internal {
        vm.prank(handler);
        trade.confirmDelivery(offerId, kg, keccak256("handler check"));
        vm.prank(buyer);
        trade.confirmDelivery(offerId, kg, keccak256("buyer check"));
    }

    function _offerStatus(uint256 id) internal view returns (uint8) {
        return uint8(trade.getOffer(id).status);
    }

    function _wrongOffer(uint256 id, TradeLedger.OfferStatus s) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(TradeLedger.WrongOfferStatus.selector, id, s);
    }

    // --- constructor --------------------------------------------------------------

    function test_ConstructorGuards() public {
        vm.expectRevert(TradeLedger.ZeroDependency.selector);
        new TradeLedger(registry, WarehouseReceipt(address(0)), 7 days);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        new TradeLedger(registry, receipts, 0);
    }

    // --- platform fees -------------------------------------------------------------------

    function test_FeeIsFixedBySlabOfTheDealTotal() public view {
        assertEq(trade.feeFor(1 * TK), 20 * TK);
        assertEq(trade.feeFor(5_000 * TK), 20 * TK);
        assertEq(trade.feeFor(5_000 * TK + 1), 75 * TK);
        assertEq(trade.feeFor(25_000 * TK), 75 * TK);
        assertEq(trade.feeFor(100_000 * TK), 250 * TK);
        assertEq(trade.feeFor(500_000 * TK), 750 * TK);
        assertEq(trade.feeFor(500_000 * TK + 1), 1_500 * TK);
    }

    function test_OnlyTheSuperAdminSetsFeeSlabs() public {
        uint256[] memory caps = new uint256[](1);
        caps[0] = 10_000 * TK;
        uint256[] memory fees = new uint256[](2);
        fees[0] = 50 * TK;
        fees[1] = 100 * TK;
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, admin));
        trade.setFeeSlabs(caps, fees);

        vm.expectEmit(address(trade));
        emit TradeLedger.FeeSlabsSet(caps, fees);
        vm.prank(superAdmin);
        trade.setFeeSlabs(caps, fees);
        assertEq(trade.feeFor(10_000 * TK), 50 * TK);
        assertEq(trade.feeFor(10_001 * TK), 100 * TK);

        uint256[] memory bad = new uint256[](1);
        bad[0] = 1;
        vm.startPrank(superAdmin);
        vm.expectRevert(TradeLedger.BadFeeSlabs.selector);
        trade.setFeeSlabs(caps, bad); // one fee short
        uint256[] memory down = new uint256[](2);
        down[0] = 10;
        down[1] = 5;
        uint256[] memory three = new uint256[](3);
        vm.expectRevert(TradeLedger.BadFeeSlabs.selector);
        trade.setFeeSlabs(down, three); // caps must rise
        vm.stopPrank();
    }

    function test_ReceiptListingChargesBothSidesAndPaysTheSeller() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 1_000, ASK); // Tk 30,000
        _approve(o);
        assertEq(trade.getOffer(o).buyerFee, 250 * TK);
        assertEq(trade.getOffer(o).sellerFee, 250 * TK);
        _pay(o);
        assertEq(trade.feesEarned(), 250 * TK); // the buyer's, on payment
        _deliver(o, habib, sabbir, 1_000);

        vm.expectEmit(address(trade));
        emit TradeLedger.SellerPaid(o, RAHIM, 30_000 * TK - 250 * TK, keccak256("BANK-REF-RAHIM"), accounts);
        vm.prank(accounts);
        trade.recordSellerPayout(o, keccak256("BANK-REF-RAHIM"));
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.SellerPaid));
        assertEq(trade.feesEarned(), 500 * TK); // and the seller's, on payout
    }

    function test_NoPayoutBeforeDelivery() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 1_000, ASK);
        _approve(o);
        _pay(o);
        vm.prank(accounts);
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Paid));
        trade.recordSellerPayout(o, keccak256("too early"));
    }

    // --- external sellers ----------------------------------------------------------------

    function _externalListing() internal returns (uint256 id) {
        vm.prank(karim);
        id = trade.listExternal(POTATO, 2_000, 25 * TK, keccak256("Diamond potato, Munshiganj, 3 photos"));
    }

    function test_ExternalListingWaitsForAnAdmin() public {
        vm.expectEmit(address(trade));
        emit TradeLedger.ExternalListingCreated(1, KARIM, keccak256("Diamond potato, Munshiganj, 3 photos"));
        uint256 id = _externalListing();
        TradeLedger.Listing memory l = trade.getListing(id);
        assertEq(uint8(l.status), uint8(TradeLedger.ListingStatus.Pending));
        assertEq(l.seller, KARIM);
        assertEq(l.receiptId, bytes32(0));

        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ListingClosed.selector, id));
        trade.makeOffer(id, 100, 25 * TK);
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, karim, ADMIN_ROLE));
        trade.approveListing(id);

        vm.prank(admin);
        trade.approveListing(id);
        assertEq(uint8(trade.getListing(id).status), uint8(TradeLedger.ListingStatus.Open));
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotPendingListing.selector, id));
        trade.rejectListing(id);

        bytes32 sellerRole = registry.SELLER_ROLE();
        vm.prank(sabbir); // only sellers list their own produce
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, sellerRole));
        trade.listExternal(POTATO, 1, 1, keccak256("x"));
    }

    function test_AdminTurnsAListingDownOrTheSellerWithdrawsIt() public {
        uint256 id = _externalListing();
        vm.prank(admin);
        trade.rejectListing(id);
        assertEq(uint8(trade.getListing(id).status), uint8(TradeLedger.ListingStatus.Rejected));

        uint256 second = _externalListing();
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, sabbir));
        trade.cancelListing(second);
        vm.prank(karim);
        trade.cancelListing(second);
        assertEq(uint8(trade.getListing(second).status), uint8(TradeLedger.ListingStatus.Cancelled));
    }

    function test_ExternalSellerDecidesDeliversAndIsPaidLessTheFee() public {
        uint256 id = _externalListing();
        vm.prank(admin);
        trade.approveListing(id);
        uint256 o = _offer(sabbir, id, 1_200, 25 * TK); // Tk 30,000

        vm.prank(admin); // WeGro does not decide a seller's offers
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, admin));
        trade.approveOffer(o);
        vm.prank(karim);
        trade.approveOffer(o);
        assertEq(trade.getOffer(o).buyerFee, 250 * TK);
        assertEq(trade.getOffer(o).sellerFee, 250 * TK);

        _pay(o);
        _deliver(o, karim, sabbir, 1_200); // the seller is the handler
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Delivered));

        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, ACCOUNTS_ROLE));
        trade.recordSellerPayout(o, keccak256("BANK-REF-1"));
        vm.expectEmit(address(trade));
        emit TradeLedger.SellerPaid(o, KARIM, 30_000 * TK - 250 * TK, keccak256("BANK-REF-1"), accounts);
        vm.prank(accounts);
        trade.recordSellerPayout(o, keccak256("BANK-REF-1"));
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.SellerPaid));
        assertEq(trade.feesEarned(), 500 * TK);

        vm.prank(accounts);
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.SellerPaid));
        trade.recordSellerPayout(o, keccak256("BANK-REF-2"));
    }

    function test_SellerPayoutNeedsAFreshReference() public {
        uint256 id = _externalListing();
        vm.prank(admin);
        trade.approveListing(id);
        uint256 o = _offer(sabbir, id, 1_200, 25 * TK);
        vm.prank(karim);
        trade.approveOffer(o);
        _pay(o); // the buyer's payment used reference 1
        _deliver(o, karim, sabbir, 1_200);

        vm.startPrank(accounts);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.recordSellerPayout(o, bytes32(0));
        bytes32 used = bytes32(refCount);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.PaymentRefAlreadyUsed.selector, used));
        trade.recordSellerPayout(o, used);
        vm.stopPrank();
    }

    function test_ExternalListingNeedsEveryValue() public {
        bytes32 d = keccak256("details");
        vm.startPrank(karim);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.listExternal(bytes32(0), 1, 1, d);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.listExternal(POTATO, 0, 1, d);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.listExternal(POTATO, 1, 0, d);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.listExternal(POTATO, 1, 1, bytes32(0));
        vm.stopPrank();
    }

    function test_UnknownListingsAreNotFound() public {
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ListingNotFound.selector, 42));
        trade.cancelListing(42);
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ListingNotFound.selector, 42));
        trade.approveListing(42);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ListingNotFound.selector, 42));
        trade.rejectListing(42);
        vm.stopPrank();
    }

    function test_FeeSlabsAreReadBackAndStartAboveZero() public {
        uint256[] memory caps = new uint256[](1);
        caps[0] = 10_000 * TK;
        uint256[] memory fees = new uint256[](2);
        fees[0] = 50 * TK;
        fees[1] = 100 * TK;
        vm.startPrank(superAdmin);
        trade.setFeeSlabs(caps, fees);
        (uint256[] memory gotCaps, uint256[] memory gotFees) = trade.getFeeSlabs();
        assertEq(gotCaps, caps);
        assertEq(gotFees, fees);

        caps[0] = 0; // a first slab up to nothing would never apply
        vm.expectRevert(TradeLedger.BadFeeSlabs.selector);
        trade.setFeeSlabs(caps, fees);
        vm.stopPrank();
    }

    function test_SellerDecidesOnlyTheirOwnListing() public {
        uint256 id = _externalListing();
        vm.prank(admin);
        trade.approveListing(id);
        uint256 o = _offer(mitu, id, 100, 20 * TK);
        address other = makeAddr("other seller");
        bytes32 sellerRole = registry.SELLER_ROLE();
        vm.startPrank(admin);
        _person(keccak256("SELLER-0009"), sellerRole, other);
        vm.stopPrank();
        vm.prank(other);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, other));
        trade.rejectOffer(o);
        vm.prank(karim);
        trade.rejectOffer(o);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Rejected));
    }

    // --- payment deadline ------------------------------------------------------------------

    function test_ApprovalSetsThePaymentDeadline() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        uint64 due = uint64(block.timestamp + 7 days);
        vm.expectEmit(address(trade));
        emit TradeLedger.OfferApproved(o, id, rahim, due, 250 * TK, 250 * TK); // Tk 60,000: a fee on each side
        _approve(o);
        assertEq(trade.getOffer(o).paymentDueAt, due);
    }

    function test_UnpaidDealExpiresForAnyoneAfterTheDeadline() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        _approve(o);
        uint64 due = trade.getOffer(o).paymentDueAt;

        vm.warp(due - 1);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.DealNotYetDue.selector, o, due));
        trade.expireDeal(o);

        vm.warp(due);
        vm.expectEmit(address(trade));
        emit TradeLedger.DealExpired(o);
        vm.prank(address(0xBEEF)); // anyone
        trade.expireDeal(o);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Expired));
        assertEq(trade.getListing(id).available, 5_000);
        assertEq(trade.getListing(id).unpaidDeals, 0);

        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Expired));
        trade.expireDeal(o);
        vm.prank(admin); // nothing left to block the listing
        trade.cancelListing(id);
    }

    function test_PaymentIsRefusedOnceOverdue() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        _approve(o);
        uint64 due = trade.getOffer(o).paymentDueAt;
        vm.warp(due);
        vm.prank(accounts);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.PaymentOverdue.selector, o, due));
        trade.confirmBuyerPayment(o, keccak256("late"));

        vm.warp(due - 1); // just in time is fine
        _pay(o);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Paid));
        vm.warp(due + 1); // paid deals never expire
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Paid));
        trade.expireDeal(o);
    }

    // --- payment under review: the clock stops ------------------------------

    function test_ProofStopsTheDealClockUntilReviewed() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        _approve(o);
        uint64 due = trade.getOffer(o).paymentDueAt;
        vm.warp(due - 1 hours);

        vm.expectEmit(address(trade));
        emit TradeLedger.DealPaused(o, 1 hours, sabbir);
        vm.prank(sabbir);
        trade.pauseDeal(o);
        assertEq(trade.pausedRemaining(o), 1 hours);

        // Days later it still cannot expire, and Accounts can still confirm.
        vm.warp(due + 3 days);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.DealOnHold.selector, o));
        trade.expireDeal(o);
        _pay(o);
        assertEq(trade.pausedRemaining(o), 0);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Paid));
    }

    function test_ResumedDealClockRunsOnFromWhereItStopped() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        _approve(o);
        uint64 due = trade.getOffer(o).paymentDueAt;
        vm.warp(due - 2 hours);
        vm.prank(accounts);
        trade.pauseDeal(o);

        vm.warp(due + 1 days);
        vm.expectEmit(address(trade));
        emit TradeLedger.DealResumed(o, uint64(block.timestamp) + 2 hours, accounts);
        vm.prank(accounts);
        trade.resumeDeal(o);
        assertEq(trade.getOffer(o).paymentDueAt, uint64(block.timestamp) + 2 hours);
        assertEq(trade.pausedRemaining(o), 0);

        vm.warp(block.timestamp + 2 hours);
        trade.expireDeal(o);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Expired));
    }

    function test_DealPauseGuards() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);

        // Only an approved deal has a clock.
        vm.prank(sabbir);
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Pending));
        trade.pauseDeal(o);
        vm.prank(accounts);
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Pending));
        trade.resumeDeal(o);
        _approve(o);

        // Only the buyer who made it, or Accounts.
        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, mitu));
        trade.pauseDeal(o);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, admin));
        trade.pauseDeal(o);

        vm.prank(accounts);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.DealNotOnHold.selector, o));
        trade.resumeDeal(o);

        vm.prank(sabbir);
        trade.pauseDeal(o);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.DealOnHold.selector, o));
        trade.pauseDeal(o);
        // Only Accounts restarts the clock.
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, ACCOUNTS_ROLE));
        trade.resumeDeal(o);

        // Too late to stop a clock that has run out.
        uint256 late = _offer(mitu, id, 100, ASK);
        _approve(late);
        uint64 due = trade.getOffer(late).paymentDueAt;
        vm.warp(due);
        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.PaymentOverdue.selector, late, due));
        trade.pauseDeal(late);
    }

    function test_AnAdminCancelsADealOnHold() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        _approve(o);
        vm.prank(sabbir);
        trade.pauseDeal(o);

        vm.prank(admin);
        trade.cancelDeal(o);
        assertEq(trade.pausedRemaining(o), 0);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Cancelled));
        assertEq(trade.getListing(id).available, 5_000);
    }

    function test_DealTtlChangesOnlyNewDeals() public {
        uint256 id = _receiptListing();
        uint256 first = _offer(sabbir, id, 1_000, ASK);
        _approve(first);
        uint64 firstDue = trade.getOffer(first).paymentDueAt;

        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, ADMIN_ROLE));
        trade.setDealTtl(3 days);
        vm.prank(admin);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.setDealTtl(0);

        vm.expectEmit(address(trade));
        emit TradeLedger.DealTtlUpdated(7 days, 3 days);
        vm.prank(admin);
        trade.setDealTtl(3 days);
        assertEq(trade.dealTtl(), 3 days);

        uint256 second = _offer(sabbir, id, 1_000, ASK);
        _approve(second);
        assertEq(trade.getOffer(second).paymentDueAt, uint64(block.timestamp + 3 days));
        assertEq(trade.getOffer(first).paymentDueAt, firstDue);
    }

    // --- Stage 6, with two partial buyers -----------------------------------------------------

    function test_TwoBuyersSplitAListing() public {
        uint256 id = _receiptListing();
        TradeLedger.Listing memory l = trade.getListing(id);
        assertEq(l.seller, RAHIM);
        assertEq(l.quantity, 5_000);
        assertEq(l.available, 5_000);

        // Sabbir wants 2,000 kg at Tk 29; Mitu 3,000 kg at Tk 31.
        uint256 a = _offer(sabbir, id, 2_000, 29 * TK);
        uint256 b = _offer(mitu, id, 3_000, 31 * TK);
        _approve(a);
        assertEq(trade.getListing(id).available, 3_000);
        _approve(b);
        assertEq(trade.getListing(id).available, 0);
        assertEq(trade.getListing(id).unpaidDeals, 2);

        _pay(a);
        bytes32 partA = trade.getOffer(a).receiptPartId;
        assertEq(receipts.ownerOf(partA), SABBIR);
        assertEq(receipts.getReceipt(partA).quantity, 2_000);
        assertEq(receipts.getReceipt(R1).quantity, 3_000);

        _pay(b);
        bytes32 partB = trade.getOffer(b).receiptPartId;
        assertEq(receipts.ownerOf(partB), MITU);
        assertEq(uint8(receipts.getReceipt(R1).status), uint8(WarehouseReceipt.Status.SoldOut));

        vm.prank(habib);
        trade.confirmDelivery(a, 2_000, keccak256("handler check"));
        vm.expectEmit(address(trade));
        emit TradeLedger.DealDelivered(a, 58_000 * TK); // 2,000 x Tk 29
        vm.prank(sabbir);
        trade.confirmDelivery(a, 2_000, keccak256("buyer check"));
        _deliver(b, habib, mitu, 3_000);

        assertEq(uint8(receipts.getReceipt(partA).status), uint8(WarehouseReceipt.Status.Collected));
        assertEq(uint8(receipts.getReceipt(partB).status), uint8(WarehouseReceipt.Status.Collected));
        assertEq(_offerStatus(a), uint8(TradeLedger.OfferStatus.Delivered));
        assertEq(trade.getDelivery(a).handlerId, HABIB);
    }

    function test_SellerListsAndDecidesTheirOwnReceipt() public {
        vm.prank(rahim);
        uint256 id = trade.listReceipt(R1, ASK);
        assertEq(trade.getListing(id).seller, RAHIM);
        assertEq(trade.getListing(id).receiptId, R1);
        assertEq(uint8(trade.getListing(id).status), uint8(TradeLedger.ListingStatus.Open)); // no approval needed

        uint256 offerId = _offer(mitu, id, 1_000, ASK);
        // Neither WeGro's admin nor another seller decides it.
        address[2] memory others = [admin, nadia];
        for (uint256 i = 0; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, others[i]));
            trade.approveOffer(offerId);
        }
        _approve(offerId);
        _pay(offerId);
        assertEq(receipts.ownerOf(trade.getOffer(offerId).receiptPartId), MITU);
        assertEq(receipts.ownerOf(R1), RAHIM); // Rahim keeps the other 4,000 kg
    }

    // --- offers -----------------------------------------------------------------------------

    function test_OfferRecordsQuantityAndPrice() public {
        uint256 id = _receiptListing();
        vm.expectEmit(address(trade));
        emit TradeLedger.OfferMade(1, id, SABBIR, 1_200, 28 * TK);
        uint256 o = _offer(sabbir, id, 1_200, 28 * TK);
        TradeLedger.Offer memory offer = trade.getOffer(o);
        assertEq(offer.quantity, 1_200);
        assertEq(offer.unitPrice, 28 * TK);
        assertEq(offer.buyerId, SABBIR);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Pending));
    }

    function test_SomeoneWhoBothBuysAndSellsCannotBuyTheirOwn() public {
        // Signed up as both, with one key.
        bytes32 both = keccak256("BOTH-0001");
        address salma = makeAddr("salma");
        bytes32[] memory roles = new bytes32[](2);
        roles[0] = BUYER;
        roles[1] = registry.SELLER_ROLE();
        vm.prank(superAdmin);
        registry.selfRegisterParticipant(both, roles, salma, keccak256("salma"));

        vm.prank(salma);
        uint256 own = trade.listExternal(POTATO, 500, 25 * TK, keccak256("salma's potatoes"));
        vm.prank(admin);
        trade.approveListing(own);

        // Not their own listing...
        vm.prank(salma);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.OwnListing.selector, own));
        trade.makeOffer(own, 100, 25 * TK);

        // ...but anyone else's, and anyone else may buy theirs.
        uint256 others = _externalListing();
        vm.prank(admin);
        trade.approveListing(others);
        vm.prank(salma);
        uint256 offer = trade.makeOffer(others, 100, 25 * TK);
        assertEq(trade.getOffer(offer).buyerId, both);
        vm.prank(sabbir);
        trade.makeOffer(own, 100, 25 * TK);
    }

    function test_OfferCannotExceedAvailable() public {
        uint256 id = _receiptListing();
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ExceedsAvailable.selector, 5_001, 5_000));
        trade.makeOffer(id, 5_001, ASK);

        _approve(_offer(sabbir, id, 4_000, ASK));
        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ExceedsAvailable.selector, 1_001, 1_000));
        trade.makeOffer(id, 1_001, ASK);
    }

    function test_ApprovalChecksWhatIsStillAvailable() public {
        uint256 id = _receiptListing();
        uint256 a = _offer(sabbir, id, 3_000, ASK);
        uint256 b = _offer(mitu, id, 3_000, ASK); // made while 5,000 kg were free
        _approve(a);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ExceedsAvailable.selector, 3_000, 2_000));
        trade.approveOffer(b);
    }

    function test_RejectOffer() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 1_000, 20 * TK);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, admin));
        trade.rejectOffer(o);

        vm.expectEmit(address(trade));
        emit TradeLedger.OfferRejected(o, rahim);
        vm.prank(rahim);
        trade.rejectOffer(o);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Rejected));

        vm.prank(rahim);
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Rejected));
        trade.approveOffer(o);
        assertEq(trade.getListing(id).available, 5_000);
    }

    function test_WithdrawOffer() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 1_000, ASK);
        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, mitu));
        trade.withdrawOffer(o);

        vm.prank(sabbir);
        trade.withdrawOffer(o);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Withdrawn));
        vm.prank(sabbir);
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Withdrawn));
        trade.withdrawOffer(o);
    }

    function test_OffersDoNotExpire() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 1_000, ASK);
        vm.warp(block.timestamp + 150 days);
        _approve(o);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Approved));
    }

    function test_OfferGuards() public {
        uint256 id = _receiptListing();
        vm.startPrank(sabbir);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.makeOffer(id, 0, ASK);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.makeOffer(id, 1, 0);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ListingNotFound.selector, 99));
        trade.makeOffer(99, 1, ASK);
        vm.stopPrank();

        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, rahim, BUYER));
        trade.makeOffer(id, 1, ASK);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.OfferNotFound.selector, 99));
        trade.approveOffer(99);
    }

    // --- listings ---------------------------------------------------------------------------

    function test_ListReceiptGuards() public {
        vm.prank(rahim);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.listReceipt(R1, 0);

        address[4] memory others = [nadia, sabbir, admin, superAdmin]; // only Rahim, who owns it
        for (uint256 i = 0; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, others[i]));
            trade.listReceipt(R1, ASK);
        }
    }

    function test_ReceiptCannotBeListedTwice() public {
        _receiptListing();
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.WrongStatus.selector, R1, WarehouseReceipt.Status.Listed));
        trade.listReceipt(R1, ASK);
    }

    // --- cancelling ------------------------------------------------------------------------

    function test_CancelListingReturnsRemainder() public {
        vm.prank(rahim);
        uint256 id = trade.listReceipt(R1, ASK);
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        _approve(o);
        _pay(o);

        vm.prank(nadia);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, nadia));
        trade.cancelListing(id);

        vm.expectEmit(address(trade));
        emit TradeLedger.ListingCancelled(id, 3_000, rahim);
        vm.prank(rahim);
        trade.cancelListing(id);

        assertEq(uint8(trade.getListing(id).status), uint8(TradeLedger.ListingStatus.Cancelled));
        WarehouseReceipt.Receipt memory r = receipts.getReceipt(R1);
        assertEq(r.quantity, 3_000);
        assertEq(uint8(r.status), uint8(WarehouseReceipt.Status.Issued));

        // The paid deal still completes.
        _deliver(o, habib, sabbir, 2_000);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Delivered));

        vm.prank(sabbir); // no new offers on a cancelled listing
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ListingClosed.selector, id));
        trade.makeOffer(id, 1, ASK);
    }

    function test_UnpaidDealsBlockCancel() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        _approve(o);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.DealsPending.selector, id, 1));
        trade.cancelListing(id);

        vm.expectEmit(address(trade));
        emit TradeLedger.DealCancelled(o, admin);
        vm.prank(admin);
        trade.cancelDeal(o); // buyer never paid
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Cancelled));
        assertEq(trade.getListing(id).available, 5_000);

        vm.prank(admin);
        trade.cancelListing(id);
        assertEq(receipts.ownerOf(R1), RAHIM);
        assertEq(receipts.getReceipt(R1).quantity, 5_000);
    }

    function test_CancelDealGuards() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        vm.prank(admin);
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Pending));
        trade.cancelDeal(o);
        _approve(o);
        vm.prank(rahim); // the seller cannot cancel a deal; an admin does
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, rahim, ADMIN_ROLE));
        trade.cancelDeal(o);
        _pay(o);
        vm.prank(admin); // paid deals cannot be cancelled
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Paid));
        trade.cancelDeal(o);
    }

    function test_FullySoldListingClosesAsSoldOut() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 5_000, ASK);
        _approve(o);
        vm.expectEmit(address(trade));
        emit TradeLedger.ListingSoldOut(id);
        _pay(o);
        assertEq(uint8(trade.getListing(id).status), uint8(TradeLedger.ListingStatus.SoldOut));

        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ListingClosed.selector, id));
        trade.cancelListing(id);
        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ListingClosed.selector, id));
        trade.makeOffer(id, 1, ASK);
    }

    function test_CancelledListingCannotBeCancelledAgain() public {
        uint256 id = _receiptListing();
        vm.prank(admin);
        trade.cancelListing(id);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.ListingClosed.selector, id));
        trade.cancelListing(id);
    }

    // --- payment ---------------------------------------------------------------------------

    function test_PaymentGuards() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 1_000, ASK);
        vm.prank(accounts); // not approved yet
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Pending));
        trade.confirmBuyerPayment(o, "REF");
        _approve(o);

        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, ACCOUNTS_ROLE));
        trade.confirmBuyerPayment(o, "REF");
        vm.prank(accounts);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.confirmBuyerPayment(o, bytes32(0));

        vm.prank(accounts);
        trade.confirmBuyerPayment(o, "REF");
        assertTrue(trade.paymentRefUsed("REF"));
        assertEq(trade.getOffer(o).paymentRefHash, bytes32("REF"));
        assertEq(trade.getListing(id).unpaidDeals, 0);

        uint256 o2 = _offer(mitu, id, 1_000, ASK);
        _approve(o2);
        vm.prank(accounts);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.PaymentRefAlreadyUsed.selector, bytes32("REF")));
        trade.confirmBuyerPayment(o2, "REF");
    }

    // --- delivery --------------------------------------------------------------------------

    function test_NoDeliveryBeforePayment() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 1_000, ASK);
        _approve(o);
        vm.prank(habib);
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Approved));
        trade.confirmDelivery(o, 1_000, keccak256("q"));
    }

    function test_DeliveryParties() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 1_000, ASK);
        _approve(o);
        _pay(o);
        // Other site, other buyer, the seller (the site hands a receipt over), another
        // seller, admin, and the super admin, who never acts as a party.
        address[6] memory others = [dalia, mitu, rahim, nadia, admin, superAdmin];
        for (uint256 i = 0; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, others[i]));
            trade.confirmDelivery(o, 1_000, keccak256("q"));
        }
    }

    function test_EachSideConfirmsOnceAndDifferencesAreKept() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 2_000, ASK);
        _approve(o);
        _pay(o);

        vm.startPrank(habib);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.confirmDelivery(o, 0, keccak256("q"));
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.confirmDelivery(o, 2_000, bytes32(0));
        trade.confirmDelivery(o, 2_000, keccak256("q"));
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.AlreadyConfirmed.selector, o));
        trade.confirmDelivery(o, 2_000, keccak256("q"));
        vm.stopPrank();

        vm.prank(sabbir);
        trade.confirmDelivery(o, 1_950, keccak256("50 kg short"));
        TradeLedger.Delivery memory d = trade.getDelivery(o);
        assertEq(d.buyerQuantity, 1_950);
        assertEq(d.handlerQuantity, 2_000);
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Delivered)); // a shortfall is settled by Accounts

        vm.prank(sabbir);
        vm.expectRevert(_wrongOffer(o, TradeLedger.OfferStatus.Delivered));
        trade.confirmDelivery(o, 1, keccak256("q"));
    }

    function test_BuyerFirstThenHandler() public {
        uint256 id = _receiptListing();
        uint256 o = _offer(sabbir, id, 1_000, ASK);
        _approve(o);
        _pay(o);
        vm.startPrank(sabbir);
        trade.confirmDelivery(o, 1_000, keccak256("q"));
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.AlreadyConfirmed.selector, o));
        trade.confirmDelivery(o, 1_000, keccak256("q"));
        vm.stopPrank();
        vm.prank(habib);
        trade.confirmDelivery(o, 1_000, keccak256("q"));
        assertEq(_offerStatus(o), uint8(TradeLedger.OfferStatus.Delivered));
    }

    function test_BuyerRequests() public {
        uint64 until = uint64(block.timestamp + 30 days);
        vm.expectEmit(address(trade));
        emit TradeLedger.RequestPosted(1, SABBIR, "MAIZE", 20_000, 32 * TK, until);
        vm.prank(sabbir);
        uint256 id = trade.postRequest("MAIZE", 20_000, 32 * TK, until);

        assertTrue(trade.isRequestOpen(id));
        assertEq(trade.getRequest(id).buyerId, SABBIR);

        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.NotAuthorized.selector, mitu));
        trade.cancelRequest(id);

        vm.prank(sabbir);
        trade.cancelRequest(id);
        assertFalse(trade.isRequestOpen(id));
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.RequestClosed.selector, id));
        trade.cancelRequest(id);
    }

    function test_RequestExpires() public {
        vm.prank(sabbir);
        uint256 id = trade.postRequest("MAIZE", 1, 1, uint64(block.timestamp + 1 days));
        vm.warp(block.timestamp + 1 days);
        assertFalse(trade.isRequestOpen(id));
        assertFalse(trade.isRequestOpen(99));
    }

    function test_RequestGuards() public {
        uint64 until = uint64(block.timestamp + 1 days);
        vm.startPrank(sabbir);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.postRequest(bytes32(0), 1, 1, until);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.postRequest("MAIZE", 0, 1, until);
        vm.expectRevert(TradeLedger.ZeroValue.selector);
        trade.postRequest("MAIZE", 1, 0, until);
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.InvalidValidUntil.selector, block.timestamp));
        trade.postRequest("MAIZE", 1, 1, uint64(block.timestamp));
        vm.expectRevert(abi.encodeWithSelector(TradeLedger.RequestNotFound.selector, 7));
        trade.cancelRequest(7);
        vm.stopPrank();

        vm.prank(nadia);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, nadia, BUYER));
        trade.postRequest("MAIZE", 1, 1, until);
    }

    // --- invariant-style fuzz ----------------------------------------------------------------

    /// available + reserved-or-sold always equals the listed quantity, and the receipt shrinks only on payment.
    function testFuzz_PartialAccounting(uint256 a, uint256 b, bool payA, bool cancelB) public {
        uint256 id = _receiptListing();
        a = bound(a, 1, 5_000);
        b = bound(b, 1, 5_000);

        uint256 oa = _offer(sabbir, id, a, ASK);
        _approve(oa);
        if (b > 5_000 - a) {
            vm.prank(mitu);
            vm.expectRevert(abi.encodeWithSelector(TradeLedger.ExceedsAvailable.selector, b, 5_000 - a));
            trade.makeOffer(id, b, ASK);
            return;
        }
        uint256 ob = _offer(mitu, id, b, ASK);
        _approve(ob);
        if (payA) _pay(oa);
        if (cancelB) {
            vm.prank(admin);
            trade.cancelDeal(ob);
        }

        TradeLedger.Listing memory l = trade.getListing(id);
        uint256 reserved = a + (cancelB ? 0 : b);
        assertEq(l.available + reserved, 5_000);
        assertEq(receipts.getReceipt(R1).quantity, 5_000 - (payA ? a : 0));
        assertEq(l.unpaidDeals, (payA ? 0 : 1) + (cancelB ? 0 : 1));
    }
}
