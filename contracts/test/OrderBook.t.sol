// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test, Vm} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {Roles} from "../contracts/access/Roles.sol";
import {CashLedger} from "../contracts/cash/CashLedger.sol";
import {ProductRegistry} from "../contracts/catalog/ProductRegistry.sol";
import {OrderBook} from "../contracts/exchange/OrderBook.sol";
import {WarehouseReceipt} from "../contracts/warehouse/WarehouseReceipt.sol";

contract OrderBookTest is Test {
    AccessRegistry registry;
    WarehouseReceipt receipts;
    ProductRegistry products;
    CashLedger cash;
    OrderBook book;

    address superAdmin = makeAddr("superAdmin");
    address admin = makeAddr("tania");
    address farhana = makeAddr("farhana"); // Accounts
    address jamal = makeAddr("jamal"); // Accounts, another person
    address rahim = makeAddr("rahim"); // seller, depositor
    address karim = makeAddr("karim"); // another seller
    address sabbir = makeAddr("sabbir"); // buyer
    address mitu = makeAddr("mitu"); // buyer
    address both = makeAddr("both"); // buyer and seller
    address habib = makeAddr("habib"); // operator, Bogura
    address nasrin = makeAddr("nasrin"); // inspector, Bogura
    address mover = makeAddr("mover"); // a linked contract moving receipts
    address stranger = makeAddr("stranger"); // not registered

    bytes32 constant RAHIM = keccak256("SELLER-0001");
    bytes32 constant KARIM = keccak256("SELLER-0002");
    bytes32 constant SABBIR = keccak256("BUYER-0001");
    bytes32 constant MITU = keccak256("BUYER-0002");
    bytes32 constant BOTH = keccak256("TRADER-0003");
    bytes32 constant HABIB = keccak256("WAREHOUSE-0001");
    bytes32 constant NASRIN = keccak256("INSPECTOR-0001");

    bytes32 constant BOGURA = "WH-BOGURA-01";
    bytes32 constant MAIZE = "MAIZE-BOG"; // per kg, tick 10 poisha, limit 10%
    bytes32 constant RICE = "RICE-BOG"; // per 40 kg (a maund), tick 100, limit 5%
    bytes32 constant TINY = "TINY-BOG"; // per tonne, tick 1, limit 100%
    bytes32 constant R1 = "RCPT-0001";
    bytes32 constant R2 = "RCPT-0002";

    bytes32 constant B1 = "BID-1";
    bytes32 constant B2 = "BID-2";
    bytes32 constant B3 = "BID-3";
    bytes32 constant A1 = "ASK-1";
    bytes32 constant A2 = "ASK-2";
    bytes32 constant A3 = "ASK-3";

    uint256 constant TK = 100; // poisha in a taka
    uint64 constant OPEN = 30_00; // ৳30.00 a kg
    uint64 START = 1_780_000_000;

    OrderBook.Side constant BID = OrderBook.Side.Bid;
    OrderBook.Side constant ASK = OrderBook.Side.Ask;

    uint256 deposits;

    function setUp() public {
        vm.warp(START);
        registry = new AccessRegistry(superAdmin);
        receipts = new WarehouseReceipt(registry);
        products = new ProductRegistry(registry, receipts);
        cash = new CashLedger(registry);
        book = new OrderBook(registry, cash, receipts, products);

        vm.startPrank(superAdmin);
        _person(keccak256("STAFF-ADMIN"), registry.ADMIN_ROLE(), admin);
        _person(keccak256("ACCOUNTS-1"), registry.ACCOUNTS_ROLE(), farhana);
        _person(keccak256("ACCOUNTS-2"), registry.ACCOUNTS_ROLE(), jamal);
        _person(NASRIN, registry.INSPECTOR_ROLE(), nasrin);
        receipts.setProductRegistry(products);
        receipts.setLinkedContract(address(book), true);
        receipts.setLinkedContract(mover, true);
        cash.setLinkedContract(address(book), true);
        vm.stopPrank();

        vm.startPrank(admin);
        _person(RAHIM, registry.SELLER_ROLE(), rahim);
        _person(KARIM, registry.SELLER_ROLE(), karim);
        _person(SABBIR, registry.BUYER_ROLE(), sabbir);
        _person(MITU, registry.BUYER_ROLE(), mitu);
        _person(HABIB, registry.WAREHOUSE_ROLE(), habib);
        receipts.registerSite(BOGURA, keccak256("bogura"));
        receipts.assignOperator(HABIB, BOGURA);
        receipts.setInspector(NASRIN, BOGURA, true);
        products.registerProduct(MAIZE, "MAIZE", BOGURA, _terms(1, 10, 1_000), keccak256("maize"));
        products.registerProduct(RICE, "RICE", BOGURA, _terms(40, 100, 500), keccak256("rice"));
        products.registerProduct(TINY, "PEPPER", BOGURA, _terms(1_000, 1, 10_000), keccak256("tiny"));
        book.setOpeningPrice(MAIZE, OPEN);
        vm.stopPrank();

        // Someone who signed up as both buyer and seller.
        bytes32[] memory roles = new bytes32[](2);
        roles[0] = registry.BUYER_ROLE();
        roles[1] = registry.SELLER_ROLE();
        vm.prank(superAdmin);
        registry.selfRegisterParticipant(BOTH, roles, both, keccak256("both"));
    }

    // --- helpers ---------------------------------------------------------------

    function _person(bytes32 id, bytes32 role, address account) internal {
        registry.registerParticipant(id, role, account, keccak256(abi.encode(id)));
        registry.verifyParticipant(id);
    }

    function _terms(uint64 unit, uint64 tick, uint16 bps) internal pure returns (ProductRegistry.Terms memory) {
        return ProductRegistry.Terms({lotSize: 1_000, priceUnitSize: unit, tick: tick, priceLimitBps: bps, active: true});
    }

    /// `who` pays in `amount` poisha, recorded (and so credited) by Accounts.
    function _fund(bytes32 who, uint256 amount) internal {
        bytes32 id = bytes32(++deposits);
        vm.prank(farhana);
        cash.recordDeposit(id, who, amount, keccak256(abi.encode("ref", id)));
    }

    /// Rahim's `kg` of maize, checked by Nasrin and taken in, held until `days_` from now.
    function _receipt(bytes32 id, uint256 kg, uint256 days_) internal {
        _intake(RAHIM, id, kg, uint64(block.timestamp + days_ * 1 days));
    }

    /// `owner`'s `kg` of maize, checked and taken in.
    function _receiptOf(bytes32 owner, bytes32 id, uint256 kg) internal {
        _intake(owner, id, kg, _in(180));
    }

    function _intake(bytes32 owner, bytes32 id, uint256 kg, uint64 expiresAt) internal {
        bytes32 qc = keccak256(abi.encode("QC", id));
        vm.prank(nasrin);
        receipts.issueQualityCheck(qc, BOGURA, owner, MAIZE, kg, _in(7), keccak256("qc"));
        vm.prank(habib);
        receipts.recordIntake(id, qc, expiresAt, keccak256("intake"));
        // The seller puts it up for sale.
        vm.prank(owner == RAHIM ? rahim : karim);
        receipts.choosePurpose(id, WarehouseReceipt.Purpose.ForSale);
    }

    function _askMin(address who, bytes32 id, bytes32 receiptId, uint256 kg, uint256 min, uint64 price)
        internal
        returns (bool more)
    {
        vm.prank(who);
        return book.placeAsk(id, receiptId, kg, min, price, _in(7), 0);
    }

    /// One flat fee per side on every trade.
    function _flatFee(uint256 fee) internal {
        uint256[] memory caps = new uint256[](0);
        uint256[] memory fees = new uint256[](1);
        fees[0] = fee;
        vm.prank(superAdmin);
        book.setFeeSlabs(caps, fees);
    }

    /// The first moment of the next day, Dhaka time.
    function _nextDay() internal view returns (uint256) {
        return ((block.timestamp + 6 hours) / 1 days + 1) * 1 days - 6 hours;
    }

    function _in(uint256 days_) internal view returns (uint64) {
        return uint64(block.timestamp + days_ * 1 days);
    }

    function _bid(address who, bytes32 id, uint256 kg, uint64 price) internal {
        vm.prank(who);
        book.placeBid(id, MAIZE, kg, price, _in(7), 0);
    }

    function _ask(bytes32 id, bytes32 receiptId, uint256 kg, uint64 price) internal {
        vm.prank(rahim);
        book.placeAsk(id, receiptId, kg, 100, price, _in(7), 0);
    }

    function _available(bytes32 who) internal view returns (uint256) {
        return cash.balanceOf(who).available;
    }

    function _locked(bytes32 who) internal view returns (uint256) {
        return cash.balanceOf(who).locked;
    }

    function _prices(bytes32 product, OrderBook.Side side) internal view returns (uint64[] memory prices) {
        (prices,) = book.depth(product, side, 100);
    }

    function _status(bytes32 id) internal view returns (uint8) {
        return uint8(book.getOrder(id).status);
    }

    // --- setup and settings ------------------------------------------------------

    function test_Constructor() public {
        assertEq(address(book.cash()), address(cash));
        assertEq(address(book.warehouse()), address(receipts));
        assertEq(address(book.products()), address(products));
        vm.expectRevert(OrderBook.ZeroDependency.selector);
        new OrderBook(registry, CashLedger(address(0)), receipts, products);
        vm.expectRevert(OrderBook.ZeroDependency.selector);
        new OrderBook(registry, cash, WarehouseReceipt(address(0)), products);
        vm.expectRevert(OrderBook.ZeroDependency.selector);
        new OrderBook(registry, cash, receipts, ProductRegistry(address(0)));
        vm.expectRevert(AccessGuarded.ZeroRegistry.selector);
        new OrderBook(AccessRegistry(address(0)), cash, receipts, products);
    }

    function test_StartingFeeSlabs() public view {
        (uint256[] memory caps, uint256[] memory fees) = book.getFeeSlabs();
        assertEq(caps.length, 4);
        assertEq(fees.length, 5);
        assertEq(book.feeFor(1), 20 * TK);
        assertEq(book.feeFor(5_000 * TK), 20 * TK);
        assertEq(book.feeFor(5_000 * TK + 1), 75 * TK);
        assertEq(book.feeFor(25_000 * TK), 75 * TK);
        assertEq(book.feeFor(100_000 * TK), 250 * TK);
        assertEq(book.feeFor(500_000 * TK), 750 * TK);
        assertEq(book.feeFor(500_000 * TK + 1), 1_500 * TK);
    }

    function test_OnlyTheSuperAdminSetsFeeSlabs() public {
        uint256[] memory caps = new uint256[](1);
        caps[0] = 10_000 * TK;
        uint256[] memory fees = new uint256[](2);
        fees[0] = 10 * TK;
        fees[1] = 50 * TK;
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotAuthorized.selector, admin));
        book.setFeeSlabs(caps, fees);

        vm.expectEmit(address(book));
        emit OrderBook.FeeSlabsSet(caps, fees);
        vm.prank(superAdmin);
        book.setFeeSlabs(caps, fees);
        assertEq(book.feeFor(10_000 * TK), 10 * TK);
        assertEq(book.feeFor(10_000 * TK + 1), 50 * TK);

        // One flat fee, whatever the total.
        uint256[] memory none = new uint256[](0);
        uint256[] memory flat = new uint256[](1);
        flat[0] = 5 * TK;
        vm.prank(superAdmin);
        book.setFeeSlabs(none, flat);
        assertEq(book.feeFor(1), 5 * TK);
        assertEq(book.feeFor(type(uint128).max), 5 * TK);
    }

    function test_BadFeeSlabs() public {
        vm.startPrank(superAdmin);
        // One more fee than caps.
        uint256[] memory caps = new uint256[](2);
        caps[0] = 100;
        caps[1] = 200;
        uint256[] memory fees = new uint256[](2);
        vm.expectRevert(OrderBook.BadFeeSlabs.selector);
        book.setFeeSlabs(caps, fees);
        // Caps rising.
        fees = new uint256[](3);
        caps[1] = 100;
        vm.expectRevert(OrderBook.BadFeeSlabs.selector);
        book.setFeeSlabs(caps, fees);
        // No cap at zero.
        caps[0] = 0;
        caps[1] = 100;
        vm.expectRevert(OrderBook.BadFeeSlabs.selector);
        book.setFeeSlabs(caps, fees);
        // At most 20 slabs.
        uint256[] memory many = new uint256[](20);
        for (uint256 i = 0; i < 20; ++i) many[i] = i + 1;
        uint256[] memory manyFees = new uint256[](21);
        vm.expectRevert(OrderBook.BadFeeSlabs.selector);
        book.setFeeSlabs(many, manyFees);
        vm.stopPrank();
    }

    function test_AnAdminSetsTheOpeningPrice() public {
        assertEq(book.referencePrice(RICE), 0);
        vm.expectEmit(address(book));
        emit OrderBook.OpeningPriceSet(RICE, 1_400_00, keccak256("STAFF-ADMIN"));
        vm.prank(admin);
        book.setOpeningPrice(RICE, 1_400_00);
        assertEq(book.referencePrice(RICE), 1_400_00);

        // The super admin holds the admin's powers.
        vm.expectEmit(address(book));
        emit OrderBook.OpeningPriceSet(RICE, 1_500_00, Roles.SUPER_ADMIN_ID);
        vm.prank(superAdmin);
        book.setOpeningPrice(RICE, 1_500_00);
        assertEq(book.referencePrice(RICE), 1_500_00);
    }

    function test_OpeningPriceGuards() public {
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, Roles.ADMIN));
        book.setOpeningPrice(RICE, 1_400_00);
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.ProductNotFound.selector, bytes32("NOPE")));
        book.setOpeningPrice("NOPE", 1_400_00);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OffTick.selector, uint64(1_400_50), uint64(100)));
        book.setOpeningPrice(RICE, 1_400_50);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OffTick.selector, uint64(0), uint64(100)));
        book.setOpeningPrice(RICE, 0);
        vm.stopPrank();
    }

    // --- bids -------------------------------------------------------------------

    function test_ABidLocksItsMoneyAndTheBuyersFee() public {
        _fund(SABBIR, 100_000 * TK);
        // 1,000 kg at ৳29.50: ৳29,500, whose fee is ৳250.
        (uint256 total, uint256 fee) = book.bidCost(MAIZE, 1_000, 29_50);
        assertEq(total, 29_500 * TK);
        assertEq(fee, 250 * TK);

        vm.expectEmit(address(cash));
        emit CashLedger.FundsLocked(SABBIR, B1, 29_750 * TK, address(book));
        vm.expectEmit(address(book));
        emit OrderBook.OrderPlaced(B1, MAIZE, SABBIR, BID, 29_50, 1_000, 0, bytes32(0), _in(7), 29_750 * TK);
        _bid(sabbir, B1, 1_000, 29_50);

        assertEq(_available(SABBIR), 70_250 * TK);
        assertEq(_locked(SABBIR), 29_750 * TK);
        assertEq(cash.total(), 100_000 * TK);

        OrderBook.Order memory o = book.getOrder(B1);
        assertEq(o.productId, MAIZE);
        assertEq(o.owner, SABBIR);
        assertEq(o.receiptId, bytes32(0));
        assertEq(uint8(o.side), uint8(BID));
        assertEq(uint8(o.status), uint8(OrderBook.Status.Open));
        assertEq(o.termsVersion, 1);
        assertEq(o.price, 29_50);
        assertEq(o.placedAt, START);
        assertEq(o.expiresAt, _in(7));
        assertEq(o.quantity, 1_000);
        assertEq(o.remaining, 1_000);
        assertEq(o.minQuantity, 0);
        assertEq(o.locked, 29_750 * TK);

        assertEq(book.bestPrice(MAIZE, BID), 29_50);
        assertEq(book.bestPrice(MAIZE, ASK), 0);
        OrderBook.Level memory l = book.getLevel(MAIZE, BID, 29_50);
        assertEq(l.quantity, 1_000);
        assertEq(l.orders, 1);
        assertEq(l.head, B1);
        assertEq(l.tail, B1);
    }

    function test_ABidKeepsTheTermsItWasPlacedUnder() public {
        _fund(SABBIR, 100_000 * TK);
        vm.prank(admin);
        products.setTerms(MAIZE, _terms(1, 10, 2_000), keccak256("maize v2"));
        _bid(sabbir, B1, 100, 30_00);
        assertEq(book.getOrder(B1).termsVersion, 2);
    }

    function test_PricesPerAPriceUnit() public {
        vm.prank(admin);
        book.setOpeningPrice(RICE, 1_400_00); // ৳1,400 a maund of 40 kg
        _fund(SABBIR, 100_000 * TK);
        // 1,000 kg is 25 maunds: ৳35,000, fee ৳250.
        vm.prank(sabbir);
        book.placeBid(B1, RICE, 1_000, 1_400_00, _in(7), 0);
        assertEq(book.getOrder(B1).locked, 35_250 * TK);
        // 100 kg is 2.5 maunds: ৳3,500.
        (uint256 total,) = book.bidCost(RICE, 100, 1_400_00);
        assertEq(total, 3_500 * TK);
        // A part poisha is left out: 100 kg at 15 poisha a tonne is 1.5 poisha.
        (total,) = book.bidCost(TINY, 100, 15);
        assertEq(total, 1);
    }

    function test_WhoMayBid() public {
        _fund(RAHIM, 100_000 * TK);
        // A seller only: not a buyer.
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotABuyer.selector, RAHIM));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);
        // Staff, and someone not registered.
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotABuyer.selector, HABIB));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotABuyer.selector, bytes32(0)));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);
        // The super admin is not a trader.
        vm.prank(superAdmin);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotABuyer.selector, bytes32(0)));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);
        // Access revoked.
        _fund(MITU, 100_000 * TK);
        vm.prank(admin);
        registry.rejectParticipant(MITU);
        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotABuyer.selector, MITU));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);

        // Someone who is both a buyer and a seller bids.
        _fund(BOTH, 100_000 * TK);
        _bid(both, B1, 100, OPEN);
        assertEq(book.getOrder(B1).owner, BOTH);
    }

    function test_ABidNeedsTheMoney() public {
        _fund(SABBIR, 3_019 * TK);
        // 100 kg at ৳30: ৳3,000 plus ৳20.
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(CashLedger.InsufficientBalance.selector, 3_020 * TK, 3_019 * TK));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);
        _fund(SABBIR, 1 * TK);
        _bid(sabbir, B1, 100, OPEN);
        assertEq(_available(SABBIR), 0);
    }

    function test_OrderGuards() public {
        _fund(SABBIR, 1_000_000 * TK);
        vm.startPrank(sabbir);
        vm.expectRevert(OrderBook.ZeroValue.selector);
        book.placeBid(bytes32(0), MAIZE, 100, OPEN, _in(7), 0);
        // Whole units of 100 kg.
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotWholeUnits.selector, 0));
        book.placeBid(B1, MAIZE, 0, OPEN, _in(7), 0);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotWholeUnits.selector, 150));
        book.placeBid(B1, MAIZE, 150, OPEN, _in(7), 0);
        // A standard product, trading.
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.ProductNotFound.selector, bytes32("NOPE")));
        book.placeBid(B1, "NOPE", 100, OPEN, _in(7), 0);
        // On the tick.
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OffTick.selector, uint64(30_05), uint64(10)));
        book.placeBid(B1, MAIZE, 100, 30_05, _in(7), 0);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OffTick.selector, uint64(0), uint64(10)));
        book.placeBid(B1, MAIZE, 100, 0, _in(7), 0);
        // Ending ahead, and within 30 days.
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidExpiry.selector, uint64(block.timestamp)));
        book.placeBid(B1, MAIZE, 100, OPEN, uint64(block.timestamp), 0);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidExpiry.selector, uint64(_in(30) + 1)));
        book.placeBid(B1, MAIZE, 100, OPEN, uint64(_in(30) + 1), 0);
        book.placeBid(B1, MAIZE, 100, OPEN, _in(30), 0);
        // An id used once.
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OrderExists.selector, B1));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);
        vm.stopPrank();
    }

    function test_APausedProductTakesNoOrders() public {
        _fund(SABBIR, 100_000 * TK);
        ProductRegistry.Terms memory paused = _terms(1, 10, 1_000);
        paused.active = false;
        vm.prank(admin);
        products.setTerms(MAIZE, paused, keccak256("maize paused"));
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.ProductPaused.selector, MAIZE));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);
    }

    function test_NoOrdersBeforeAnOpeningPrice() public {
        _fund(SABBIR, 100_000 * TK);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NoReferencePrice.selector, RICE));
        book.placeBid(B1, RICE, 100, 1_400_00, _in(7), 0);
    }

    function test_WithinTheDailyPriceLimit() public {
        _fund(SABBIR, 1_000_000 * TK);
        // 10% either side of ৳30: ৳27 to ৳33, both included.
        vm.startPrank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OutsidePriceLimit.selector, uint64(26_90), 27_00, 33_00));
        book.placeBid(B1, MAIZE, 100, 26_90, _in(7), 0);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OutsidePriceLimit.selector, uint64(33_10), 27_00, 33_00));
        book.placeBid(B1, MAIZE, 100, 33_10, _in(7), 0);
        book.placeBid(B1, MAIZE, 100, 27_00, _in(7), 0);
        book.placeBid(B2, MAIZE, 100, 33_00, _in(7), 0);
        vm.stopPrank();
        // A new opening price moves the limit.
        vm.prank(admin);
        book.setOpeningPrice(MAIZE, 40_00);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OutsidePriceLimit.selector, uint64(33_00), 36_00, 44_00));
        book.placeBid(B3, MAIZE, 100, 33_00, _in(7), 0);
    }

    function test_ABidWorthNothingIsRefused() public {
        vm.prank(admin);
        book.setOpeningPrice(TINY, 1);
        _fund(SABBIR, 100 * TK);
        // 100 kg at 1 poisha a tonne: under a poisha.
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.ZeroTotal.selector, 100, uint64(1)));
        book.placeBid(B1, TINY, 100, 1, _in(7), 0);
    }

    // --- asks -------------------------------------------------------------------

    function test_AnAskLocksKilogramsOfTheReceipt() public {
        _receipt(R1, 5_000, 180);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.UnitsLocked(R1, 3_000, address(book));
        vm.expectEmit(address(book));
        emit OrderBook.OrderPlaced(A1, MAIZE, RAHIM, ASK, 31_00, 3_000, 500, R1, _in(7), 0);
        vm.prank(rahim);
        book.placeAsk(A1, R1, 3_000, 500, 31_00, _in(7), 0);

        assertEq(receipts.lockedQuantity(R1), 3_000);
        OrderBook.Order memory o = book.getOrder(A1);
        assertEq(o.productId, MAIZE);
        assertEq(o.owner, RAHIM);
        assertEq(o.receiptId, R1);
        assertEq(uint8(o.side), uint8(ASK));
        assertEq(o.quantity, 3_000);
        assertEq(o.remaining, 3_000);
        assertEq(o.minQuantity, 500);
        assertEq(o.locked, 0);
        assertEq(book.bestPrice(MAIZE, ASK), 31_00);

        // Another ask on what is left, and no more.
        vm.prank(rahim);
        book.placeAsk(A2, R1, 2_000, 2_000, 32_00, _in(7), 0);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 100, 0));
        book.placeAsk(A3, R1, 100, 100, 32_00, _in(7), 0);
    }

    function test_WhoMaySell() public {
        _receipt(R1, 5_000, 180);
        // Not the holder.
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotYourReceipt.selector, R1));
        book.placeAsk(A1, R1, 100, 100, OPEN, _in(7), 0);
        // No such receipt.
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotYourReceipt.selector, R2));
        book.placeAsk(A1, R2, 100, 100, OPEN, _in(7), 0);
        // Not a trader.
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotATrader.selector, bytes32(0)));
        book.placeAsk(A1, R1, 100, 100, OPEN, _in(7), 0);
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotATrader.selector, HABIB));
        book.placeAsk(A1, R1, 100, 100, OPEN, _in(7), 0);

        // A buyer who came to hold part of it sells that part.
        vm.prank(mover);
        bytes32 child = receipts.transferPart(R1, 1_000, SABBIR);
        vm.prank(sabbir);
        book.placeAsk(A1, child, 1_000, 100, OPEN, _in(7), 0);
        assertEq(book.getOrder(A1).owner, SABBIR);

        // A holder whose access was revoked does not.
        vm.prank(admin);
        registry.rejectParticipant(RAHIM);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotATrader.selector, RAHIM));
        book.placeAsk(A2, R1, 100, 100, OPEN, _in(7), 0);
    }

    function test_TheSellersMinimum() public {
        _receipt(R1, 5_000, 180);
        vm.startPrank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidMinimum.selector, 0, 1_000));
        book.placeAsk(A1, R1, 1_000, 0, OPEN, _in(7), 0);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidMinimum.selector, 250, 1_000));
        book.placeAsk(A1, R1, 1_000, 250, OPEN, _in(7), 0);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidMinimum.selector, 1_100, 1_000));
        book.placeAsk(A1, R1, 1_000, 1_100, OPEN, _in(7), 0);
        // Up to the whole order.
        book.placeAsk(A1, R1, 1_000, 1_000, OPEN, _in(7), 0);
        vm.stopPrank();
    }

    function test_AnAskEndsByItsReceiptsTerm() public {
        _receipt(R1, 5_000, 10);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidExpiry.selector, _in(11)));
        book.placeAsk(A1, R1, 1_000, 100, OPEN, _in(11), 0);
        vm.prank(rahim);
        book.placeAsk(A1, R1, 1_000, 100, OPEN, _in(10), 0);

        // Past its term, the receipt takes no more asks (nor can one outlast it),
        // and the open one can be ended, freeing the kilograms.
        vm.warp(_in(10));
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidExpiry.selector, _in(1)));
        book.placeAsk(A2, R1, 100, 100, OPEN, _in(1), 0);
        book.expireOrder(A1);
        assertEq(receipts.lockedQuantity(R1), 0);
    }

    function test_AnAskNeedsAnIssuedReceipt() public {
        // Not taken in yet: no receipt.
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotYourReceipt.selector, R1));
        book.placeAsk(A1, R1, 100, 100, OPEN, _in(7), 0);
        // Set aside for collection: not on offer.
        _receipt(R1, 1_000, 180);
        vm.prank(rahim);
        receipts.requestRelease("REL-1", R1, 1_000, keccak256("rahim collects"));
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 100, 0));
        book.placeAsk(A1, R1, 100, 100, OPEN, _in(7), 0);
        // Collected: closed.
        vm.prank(habib);
        receipts.recordHandover("REL-1", 1_000, keccak256("handover"));
        vm.prank(rahim);
        receipts.confirmRelease("REL-1");
        vm.prank(rahim);
        vm.expectRevert(
            abi.encodeWithSelector(WarehouseReceipt.WrongStatus.selector, R1, WarehouseReceipt.Status.Collected)
        );
        book.placeAsk(A1, R1, 100, 100, OPEN, _in(7), 0);
    }

    // --- the book ---------------------------------------------------------------

    function test_BidsBestFirstHighestPrice() public {
        _fund(SABBIR, 1_000_000 * TK);
        _bid(sabbir, B1, 100, 29_00); // first level
        _bid(sabbir, B2, 100, 31_00); // a new best
        _bid(sabbir, B3, 100, 30_00); // between
        _bid(sabbir, "BID-4", 100, 28_00); // a new worst
        uint64[] memory p = _prices(MAIZE, BID);
        assertEq(p.length, 4);
        assertEq(p[0], 31_00);
        assertEq(p[1], 30_00);
        assertEq(p[2], 29_00);
        assertEq(p[3], 28_00);
        assertEq(book.getLevel(MAIZE, BID, 31_00).better, 0);
        assertEq(book.getLevel(MAIZE, BID, 31_00).worse, 30_00);
        assertEq(book.getLevel(MAIZE, BID, 28_00).better, 29_00);
        assertEq(book.getLevel(MAIZE, BID, 28_00).worse, 0);
    }

    function test_AsksBestFirstLowestPrice() public {
        _receipt(R1, 5_000, 180);
        _ask(A1, R1, 100, 31_00);
        _ask(A2, R1, 100, 29_00);
        _ask(A3, R1, 100, 30_00);
        uint64[] memory p = _prices(MAIZE, ASK);
        assertEq(p[0], 29_00);
        assertEq(p[1], 30_00);
        assertEq(p[2], 31_00);
        assertEq(book.bestPrice(MAIZE, ASK), 29_00);
    }

    function test_OrdersAtOnePriceWaitInTheOrderTheyCame() public {
        _fund(SABBIR, 1_000_000 * TK);
        _fund(MITU, 1_000_000 * TK);
        _bid(sabbir, B1, 100, OPEN);
        _bid(mitu, B2, 200, OPEN);
        _bid(sabbir, B3, 300, OPEN);
        bytes32[] memory ids = book.ordersAt(MAIZE, BID, OPEN);
        assertEq(ids.length, 3);
        assertEq(ids[0], B1);
        assertEq(ids[1], B2);
        assertEq(ids[2], B3);
        OrderBook.Level memory l = book.getLevel(MAIZE, BID, OPEN);
        assertEq(l.quantity, 600);
        assertEq(l.orders, 3);

        // Out of the middle, then the front, then the back.
        vm.prank(mitu);
        book.cancelOrder(B2);
        ids = book.ordersAt(MAIZE, BID, OPEN);
        assertEq(ids.length, 2);
        assertEq(ids[0], B1);
        assertEq(ids[1], B3);
        vm.prank(sabbir);
        book.cancelOrder(B1);
        assertEq(book.getLevel(MAIZE, BID, OPEN).head, B3);
        assertEq(book.getLevel(MAIZE, BID, OPEN).tail, B3);
        _bid(mitu, "BID-4", 100, OPEN);
        vm.prank(mitu);
        book.cancelOrder("BID-4");
        assertEq(book.getLevel(MAIZE, BID, OPEN).tail, B3);
        assertEq(book.getLevel(MAIZE, BID, OPEN).quantity, 300);
    }

    function test_EmptyLevelsLeaveTheBook() public {
        _fund(SABBIR, 1_000_000 * TK);
        _bid(sabbir, B1, 100, 31_00);
        _bid(sabbir, B2, 100, 30_00);
        _bid(sabbir, B3, 100, 29_00);
        // The middle.
        vm.prank(sabbir);
        book.cancelOrder(B2);
        uint64[] memory p = _prices(MAIZE, BID);
        assertEq(p.length, 2);
        assertEq(book.getLevel(MAIZE, BID, 31_00).worse, 29_00);
        assertEq(book.getLevel(MAIZE, BID, 29_00).better, 31_00);
        assertEq(book.getLevel(MAIZE, BID, 30_00).orders, 0);
        // The best.
        vm.prank(sabbir);
        book.cancelOrder(B1);
        assertEq(book.bestPrice(MAIZE, BID), 29_00);
        assertEq(book.getLevel(MAIZE, BID, 29_00).better, 0);
        // The last.
        vm.prank(sabbir);
        book.cancelOrder(B3);
        assertEq(book.bestPrice(MAIZE, BID), 0);
        assertEq(_prices(MAIZE, BID).length, 0);
    }

    function test_AHintSavesTheWalkAndAWrongOneIsIgnored() public {
        _fund(SABBIR, 1_000_000 * TK);
        _bid(sabbir, B1, 100, 32_00);
        _bid(sabbir, B2, 100, 31_00);
        _bid(sabbir, B3, 100, 28_00);
        vm.startPrank(sabbir);
        // From 31.00, a level better than 29.00.
        book.placeBid("BID-4", MAIZE, 100, 29_00, _in(7), 31_00);
        // A hint worse than the price, and one with no orders: from the best.
        book.placeBid("BID-5", MAIZE, 100, 30_00, _in(7), 28_00);
        book.placeBid("BID-6", MAIZE, 100, 27_00, _in(7), 33_00);
        vm.stopPrank();
        uint64[] memory p = _prices(MAIZE, BID);
        assertEq(p.length, 6);
        assertEq(p[0], 32_00);
        assertEq(p[1], 31_00);
        assertEq(p[2], 30_00);
        assertEq(p[3], 29_00);
        assertEq(p[4], 28_00);
        assertEq(p[5], 27_00);
    }

    function test_DepthShowsPricesAndKilogramsOnly() public {
        _fund(SABBIR, 1_000_000 * TK);
        _fund(MITU, 1_000_000 * TK);
        _bid(sabbir, B1, 100, 30_00);
        _bid(mitu, B2, 200, 30_00);
        _bid(mitu, B3, 500, 29_00);
        (uint64[] memory prices, uint256[] memory kg) = book.depth(MAIZE, BID, 1);
        assertEq(prices.length, 1);
        assertEq(prices[0], 30_00);
        assertEq(kg[0], 300);
        (prices, kg) = book.depth(MAIZE, BID, 10);
        assertEq(prices.length, 2);
        assertEq(kg[1], 500);
        (prices,) = book.depth(MAIZE, ASK, 10);
        assertEq(prices.length, 0);
        // Each product has its own book.
        (prices,) = book.depth(RICE, BID, 10);
        assertEq(prices.length, 0);
    }

    // --- cancelling and ending --------------------------------------------------

    function test_CancellingABidUnlocksItsMoney() public {
        _fund(SABBIR, 10_000 * TK);
        _bid(sabbir, B1, 100, OPEN);
        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotYourOrder.selector, B1));
        book.cancelOrder(B1);

        vm.expectEmit(address(cash));
        emit CashLedger.FundsUnlocked(SABBIR, B1, 3_020 * TK, address(book));
        vm.expectEmit(address(book));
        emit OrderBook.OrderCancelled(B1, SABBIR, 100, 3_020 * TK);
        vm.prank(sabbir);
        book.cancelOrder(B1);
        assertEq(_available(SABBIR), 10_000 * TK);
        assertEq(_locked(SABBIR), 0);
        assertEq(_status(B1), uint8(OrderBook.Status.Cancelled));
        assertEq(book.getOrder(B1).locked, 0);

        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OrderNotOpen.selector, B1));
        book.cancelOrder(B1);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OrderNotOpen.selector, B2));
        book.cancelOrder(B2);
    }

    function test_CancellingAnAskUnlocksItsKilograms() public {
        _receipt(R1, 5_000, 180);
        _ask(A1, R1, 2_000, OPEN);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.UnitsUnlocked(R1, 2_000, address(book));
        vm.expectEmit(address(book));
        emit OrderBook.OrderCancelled(A1, RAHIM, 2_000, 0);
        vm.prank(rahim);
        book.cancelOrder(A1);
        assertEq(receipts.lockedQuantity(R1), 0);
        // Free to collect, all of it.
        vm.prank(rahim);
        receipts.requestRelease("REL-1", R1, 5_000, keccak256("rahim collects"));
    }

    function test_AnyoneEndsAnOrderPastItsEnd() public {
        _fund(SABBIR, 10_000 * TK);
        _bid(sabbir, B1, 100, OPEN);
        vm.warp(_in(7) - 1);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotYetExpired.selector, B1, uint64(START + 7 days)));
        book.expireOrder(B1);
        vm.warp(START + 7 days);
        vm.expectEmit(address(book));
        emit OrderBook.OrderExpired(B1, SABBIR, 100, 3_020 * TK);
        vm.prank(stranger);
        book.expireOrder(B1);
        assertEq(_status(B1), uint8(OrderBook.Status.Expired));
        assertEq(_available(SABBIR), 10_000 * TK);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OrderNotOpen.selector, B1));
        book.expireOrder(B1);
        // An ended order can't be cancelled either.
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OrderNotOpen.selector, B1));
        book.cancelOrder(B1);
    }

    // --- matching and settlement ------------------------------------------------

    function test_ABidMeetsAWaitingAskAtTheAsksPrice() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 100_000 * TK);
        _askMin(rahim, A1, R1, 1_000, 100, 29_50);

        // 1,000 kg at ৳29.50, the waiting ask's price: ৳29,500, fee ৳250 each side.
        vm.expectEmit(address(cash));
        emit CashLedger.TradePaid(SABBIR, bytes32(uint256(1)), 29_750 * TK, 0);
        vm.expectEmit(address(cash));
        emit CashLedger.TradeCredited(RAHIM, bytes32(uint256(1)), 29_250 * TK);
        vm.expectEmit(address(cash));
        emit CashLedger.FeesEarned(bytes32(uint256(1)), 500 * TK);
        vm.expectEmit(true, true, false, false, address(book));
        emit OrderBook.Traded(1, MAIZE, B1, A1, SABBIR, RAHIM, R1, 0, 1_000, 29_50, 29_500 * TK, 250 * TK, 250 * TK);
        vm.recordLogs();
        vm.prank(sabbir);
        bool more = book.placeBid(B1, MAIZE, 1_000, 30_00, _in(7), 0);
        assertFalse(more);

        // The bid locked ৳30,250 at its own price; ৳500 of it was not needed.
        assertEq(_available(SABBIR), 70_250 * TK);
        assertEq(_locked(SABBIR), 0);
        assertEq(_available(RAHIM), 29_250 * TK);
        assertEq(cash.feesEarned(), 500 * TK);
        // The money stays in the exchange's accounts: the total does not move.
        assertEq(cash.total(), 100_000 * TK);

        // Both filled, the book empty.
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        assertEq(_status(A1), uint8(OrderBook.Status.Filled));
        assertEq(book.getOrder(B1).remaining, 0);
        assertEq(book.getOrder(B1).locked, 0);
        assertEq(book.bestPrice(MAIZE, BID), 0);
        assertEq(book.bestPrice(MAIZE, ASK), 0);
        assertEq(book.openOrdersOf(MAIZE, SABBIR, BID).length, 0);
        assertEq(book.tradeCount(), 1);

        // The kilograms left Rahim's receipt for a new one of Sabbir's.
        assertEq(receipts.getReceipt(R1).quantity, 4_000);
        assertEq(receipts.lockedQuantity(R1), 0);
        bytes32 child = keccak256(abi.encode(R1, uint256(1)));
        WarehouseReceipt.Receipt memory mine = receipts.getReceipt(child);
        assertEq(mine.owner, SABBIR);
        assertEq(mine.quantity, 1_000);
        assertEq(mine.productId, MAIZE);
        assertEq(mine.parentId, R1);
        assertEq(uint8(mine.status), uint8(WarehouseReceipt.Status.Issued));

        // The Traded event names the buyer's new receipt.
        bool seen;
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].topics[0] != OrderBook.Traded.selector) continue;
            (,,,,, bytes32 newReceipt,,,,,) = abi.decode(
                logs[i].data,
                (bytes32, bytes32, bytes32, bytes32, bytes32, bytes32, uint256, uint64, uint256, uint256, uint256)
            );
            assertEq(newReceipt, child);
            seen = true;
        }
        assertTrue(seen);

        // The buyer sells it on.
        vm.prank(sabbir);
        book.placeAsk(A2, child, 1_000, 100, 31_00, _in(7), 0);
        assertEq(book.bestPrice(MAIZE, ASK), 31_00);
    }

    function test_AnAskMeetsTheBestBidsFirst() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 100_000 * TK);
        _fund(MITU, 100_000 * TK);
        _bid(mitu, B1, 500, 30_00);
        _bid(sabbir, B2, 500, 30_50);

        // 800 kg: 500 to Sabbir's better bid at ৳30.50, 300 to Mitu's at ৳30.
        _askMin(rahim, A1, R1, 800, 100, 29_00);
        assertEq(_status(A1), uint8(OrderBook.Status.Filled));
        assertEq(_status(B2), uint8(OrderBook.Status.Filled));
        assertEq(book.getOrder(B1).remaining, 200);
        assertEq(book.getLevel(MAIZE, BID, 30_00).quantity, 200);
        // Mitu locked ৳15,075 and paid ৳9,075 for 300 kg.
        assertEq(book.getOrder(B1).locked, 6_000 * TK);
        assertEq(_locked(MITU), 6_000 * TK);
        // ৳15,250 less ৳75 and ৳9,000 less ৳75.
        assertEq(_available(RAHIM), 24_100 * TK);
        assertEq(cash.feesEarned(), 300 * TK);
        assertEq(book.tradeCount(), 2);
        assertEq(receipts.getReceipt(keccak256(abi.encode(R1, uint256(1)))).owner, SABBIR);
        assertEq(receipts.getReceipt(keccak256(abi.encode(R1, uint256(2)))).owner, MITU);
        // The last trade's price is the product's last.
        assertEq(book.getMarket(MAIZE).lastPrice, 30_00);
    }

    function test_AtOnePriceTheOrderThatCameFirstTrades() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 100_000 * TK);
        _fund(MITU, 100_000 * TK);
        _bid(sabbir, B1, 500, 30_00);
        _bid(mitu, B2, 500, 30_00);
        _askMin(rahim, A1, R1, 500, 100, 30_00);
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        assertEq(_status(B2), uint8(OrderBook.Status.Open));
    }

    function test_ABidFilledByTwoSellersGetsTwoReceipts() public {
        _receiptOf(RAHIM, R1, 1_000);
        _receiptOf(KARIM, R2, 1_000);
        _fund(SABBIR, 100_000 * TK);
        _askMin(rahim, A1, R1, 1_000, 100, 29_00);
        _askMin(karim, A2, R2, 1_000, 100, 29_50);
        _bid(sabbir, B1, 1_500, 30_00);
        // Never one mixed receipt: one from each seller's.
        WarehouseReceipt.Receipt memory fromRahim = receipts.getReceipt(keccak256(abi.encode(R1, uint256(1))));
        WarehouseReceipt.Receipt memory fromKarim = receipts.getReceipt(keccak256(abi.encode(R2, uint256(1))));
        assertEq(fromRahim.owner, SABBIR);
        assertEq(fromRahim.quantity, 1_000);
        assertEq(fromKarim.owner, SABBIR);
        assertEq(fromKarim.quantity, 500);
        assertEq(uint8(receipts.getReceipt(R1).status), uint8(WarehouseReceipt.Status.SoldOut));
        assertEq(book.getOrder(A2).remaining, 500);
        assertEq(receipts.lockedQuantity(R2), 500);
    }

    function test_WhatIsNotFilledWaits() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 100_000 * TK);
        _askMin(rahim, A1, R1, 500, 100, 29_00);
        _bid(sabbir, B1, 2_000, 30_00);
        assertEq(_status(B1), uint8(OrderBook.Status.Open));
        assertEq(book.getOrder(B1).remaining, 1_500);
        assertEq(book.getLevel(MAIZE, BID, 30_00).quantity, 1_500);
        // Locked ৳60,250; paid ৳14,500 + ৳75.
        assertEq(book.getOrder(B1).locked, 45_675 * TK);
        assertEq(_locked(SABBIR), 45_675 * TK);
        // An ask below the bid now trades at the bid's price.
        _askMin(rahim, A2, R1, 1_500, 100, 29_00);
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        assertEq(book.getMarket(MAIZE).lastPrice, 30_00);
    }

    function test_TheSellersMinimumPerBuyer() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 1_000_000 * TK);
        _fund(MITU, 1_000_000 * TK);
        _fund(BOTH, 1_000_000 * TK);
        _askMin(rahim, A1, R1, 1_000, 500, 29_00);
        // 300 kg is below the minimum: no trade, and the bid waits.
        _bid(sabbir, B1, 300, 30_00);
        assertEq(book.getOrder(B1).remaining, 300);
        assertEq(book.getOrder(A1).remaining, 1_000);
        // 500 kg is enough.
        _bid(mitu, B2, 500, 29_00);
        assertEq(book.getOrder(A1).remaining, 500);
        // What is left, 500, is still the minimum: 300 kg can't take it, all of it can.
        _bid(both, B3, 800, 29_00);
        assertEq(_status(A1), uint8(OrderBook.Status.Filled));
        assertEq(book.getOrder(B3).remaining, 300);
    }

    function test_WhatIsLeftBelowTheMinimumIsTakenWhole() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 1_000_000 * TK);
        _fund(MITU, 1_000_000 * TK);
        _askMin(rahim, A1, R1, 1_000, 400, 29_00);
        _bid(sabbir, B1, 700, 29_00);
        // 300 kg left, below the minimum of 400.
        assertEq(book.getOrder(A1).remaining, 300);
        // 200 kg can't take part of it...
        _bid(mitu, B2, 200, 29_00);
        assertEq(book.getOrder(A1).remaining, 300);
        vm.prank(mitu);
        book.cancelOrder(B2);
        // ...a bid for more takes all that is left.
        _bid(mitu, B3, 500, 29_00);
        assertEq(_status(A1), uint8(OrderBook.Status.Filled));
        assertEq(book.getOrder(B3).remaining, 200);
    }

    function test_AnAskPassesOverBidsBelowItsMinimum() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 1_000_000 * TK);
        _fund(MITU, 1_000_000 * TK);
        _bid(sabbir, B1, 300, 30_50); // the best, but too small
        _bid(mitu, B2, 600, 30_00);
        _askMin(rahim, A1, R1, 1_000, 500, 29_00);
        assertEq(book.getOrder(B1).remaining, 300);
        assertEq(_status(B2), uint8(OrderBook.Status.Filled));
        assertEq(book.getOrder(A1).remaining, 400);
    }

    function test_ATradersOrdersNeverMeet() public {
        _receipt(R1, 5_000, 180);
        vm.prank(mover);
        bytes32 held = receipts.transferPart(R1, 2_000, BOTH);
        _fund(BOTH, 1_000_000 * TK);
        _bid(both, B1, 500, 30_00);
        // An ask at or below their own bid would meet it.
        vm.prank(both);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.CrossesOwnOrder.selector, B1));
        book.placeAsk(A1, held, 500, 100, 30_00, _in(7), 0);
        // Above it, it waits.
        vm.prank(both);
        book.placeAsk(A1, held, 500, 100, 30_10, _in(7), 0);
        assertEq(book.openOrdersOf(MAIZE, BOTH, ASK)[0], A1);
        // And a bid at or above their own ask is refused too.
        vm.prank(both);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.CrossesOwnOrder.selector, A1));
        book.placeBid(B2, MAIZE, 100, 30_10, _in(7), 0);
        vm.prank(both);
        book.placeBid(B2, MAIZE, 100, 30_00, _in(7), 0);

        // Once their own order is past its end, it no longer stands in the way:
        // it is ended when met, never traded.
        vm.prank(both);
        book.cancelOrder(A1);
        vm.prank(both);
        book.placeAsk(A2, held, 500, 100, 30_20, _in(1), 0);
        vm.warp(_in(1));
        vm.prank(both);
        book.placeBid(B3, MAIZE, 100, 30_20, _in(7), 0);
        assertEq(_status(A2), uint8(OrderBook.Status.Expired));
        assertEq(book.tradeCount(), 0);
    }

    function test_MatchingPausesAtTheLimitAndCarriesOn() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 1_000_000 * TK);
        vm.prank(admin);
        book.setMaxMatches(2);
        _askMin(rahim, A1, R1, 100, 100, 29_00);
        _askMin(rahim, A2, R1, 100, 100, 29_10);
        _askMin(rahim, A3, R1, 100, 100, 29_20);

        vm.expectEmit(address(book));
        emit OrderBook.MatchingPaused(B1);
        vm.prank(sabbir);
        bool more = book.placeBid(B1, MAIZE, 300, 30_00, _in(7), 0);
        assertTrue(more);
        assertEq(book.tradeCount(), 2);
        assertEq(book.getOrder(B1).remaining, 100);
        // It waits, still crossing, until anyone carries on.
        vm.prank(stranger);
        more = book.matchMore(B1);
        assertFalse(more);
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        assertEq(_status(A3), uint8(OrderBook.Status.Filled));
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OrderNotOpen.selector, B1));
        book.matchMore(B1);
    }

    function test_CarryingOnPastItsEndEndsTheOrder() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 1_000_000 * TK);
        vm.prank(admin);
        book.setMaxMatches(1);
        _askMin(rahim, A1, R1, 100, 100, 29_00);
        _askMin(rahim, A2, R1, 100, 100, 29_00);
        vm.prank(sabbir);
        book.placeBid(B1, MAIZE, 200, 30_00, _in(1), 0);
        uint256 held = book.getOrder(B1).locked;
        assertGt(held, 0);
        vm.warp(_in(1));
        vm.expectEmit(address(book));
        emit OrderBook.OrderExpired(B1, SABBIR, 100, held);
        assertFalse(book.matchMore(B1));
        assertEq(_locked(SABBIR), 0);
        assertEq(_status(A2), uint8(OrderBook.Status.Open));
    }

    function test_MaxMatchesGuards() public {
        assertEq(book.maxMatches(), 20);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, Roles.ADMIN));
        book.setMaxMatches(5);
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidMaxMatches.selector, uint32(0)));
        book.setMaxMatches(0);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidMaxMatches.selector, uint32(101)));
        book.setMaxMatches(101);
        vm.expectEmit(address(book));
        emit OrderBook.MaxMatchesSet(100);
        book.setMaxMatches(100);
        vm.stopPrank();
        assertEq(book.maxMatches(), 100);
    }

    function test_WaitingOrdersPastTheirEndAreEndedNotTraded() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 1_000_000 * TK);
        vm.prank(rahim);
        book.placeAsk(A1, R1, 500, 100, 29_00, _in(1), 0);
        _askMin(rahim, A2, R1, 500, 100, 29_50);
        vm.warp(_in(1));
        vm.expectEmit(address(book));
        emit OrderBook.OrderExpired(A1, RAHIM, 500, 0);
        _bid(sabbir, B1, 500, 30_00);
        assertEq(_status(A1), uint8(OrderBook.Status.Expired));
        // It traded with the next ask instead.
        assertEq(_status(A2), uint8(OrderBook.Status.Filled));
        assertEq(receipts.lockedQuantity(R1), 0);
        assertEq(book.getMarket(MAIZE).lastPrice, 29_50);
    }

    function test_RevokedOwnersOrdersAreStopped() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 1_000_000 * TK);
        _fund(MITU, 1_000_000 * TK);
        _bid(mitu, B1, 500, 30_00);
        uint256 mitusMoney = _available(MITU) + _locked(MITU);
        vm.prank(admin);
        registry.rejectParticipant(MITU);
        // Met by an ask, Mitu's bid is stopped with its money back; Rahim's
        // ask waits.
        vm.expectEmit(address(book));
        emit OrderBook.OrderStopped(B1, MITU, 500, 15_075 * TK, OrderBook.StopReason.OwnerNotVerified);
        _askMin(rahim, A1, R1, 500, 100, 30_00);
        assertEq(_status(B1), uint8(OrderBook.Status.Stopped));
        assertEq(_available(MITU), mitusMoney);
        assertEq(book.getOrder(A1).remaining, 500);

        // The same for a waiting ask whose seller was revoked...
        vm.prank(admin);
        registry.rejectParticipant(RAHIM);
        _bid(sabbir, B2, 500, 30_00);
        assertEq(_status(A1), uint8(OrderBook.Status.Stopped));
        assertEq(receipts.lockedQuantity(R1), 0);
        assertEq(_status(B2), uint8(OrderBook.Status.Open));

        // ...and for an order carried on after its owner was revoked.
        vm.prank(admin);
        registry.rejectParticipant(SABBIR);
        book.matchMore(B2);
        assertEq(_status(B2), uint8(OrderBook.Status.Stopped));
    }

    function test_FeesBeyondWhatTheBidHeldComeFromAvailableMoney() public {
        _receipt(R1, 5_000, 180);
        _flatFee(100 * TK);
        // 300 kg at ৳30: ৳9,000 + ৳100 locked. Three trades of 100 kg each
        // cost ৳3,100: ৳9,300 in all, ৳200 more than held.
        _fund(SABBIR, 9_300 * TK);
        _askMin(rahim, A1, R1, 100, 100, 30_00);
        _askMin(rahim, A2, R1, 100, 100, 30_00);
        _askMin(rahim, A3, R1, 100, 100, 30_00);
        vm.expectEmit(address(cash));
        emit CashLedger.TradePaid(SABBIR, bytes32(uint256(3)), 2_900 * TK, 200 * TK);
        _bid(sabbir, B1, 300, 30_00);
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        assertEq(_available(SABBIR), 0);
        assertEq(_locked(SABBIR), 0);
        assertEq(cash.feesEarned(), 600 * TK);
    }

    function test_ABidThatCantPayAFeeStops() public {
        _receipt(R1, 5_000, 180);
        _flatFee(100 * TK);
        _fund(SABBIR, 9_250 * TK); // ৳150 short of the third trade
        _askMin(rahim, A1, R1, 100, 100, 30_00);
        _askMin(rahim, A2, R1, 100, 100, 30_00);
        _askMin(rahim, A3, R1, 100, 100, 30_00);
        vm.expectEmit(address(book));
        emit OrderBook.OrderStopped(B1, SABBIR, 100, 2_900 * TK, OrderBook.StopReason.ShortOfMoney);
        _bid(sabbir, B1, 300, 30_00);
        assertEq(book.tradeCount(), 2);
        assertEq(_available(SABBIR), 3_050 * TK);
        assertEq(_locked(SABBIR), 0);
        assertEq(_status(A3), uint8(OrderBook.Status.Open));

        // Met by an ask, a waiting bid that can't pay is stopped, and the ask
        // carries on to the next bid.
        vm.prank(rahim);
        book.cancelOrder(A3);
        _fund(MITU, 6_100 * TK); // 200 kg and one fee: nothing to spare
        _fund(BOTH, 1_000_000 * TK);
        _bid(mitu, B2, 200, 30_00);
        _bid(both, B3, 100, 30_00);
        _askMin(rahim, "ASK-4", R1, 100, 100, 30_00);
        assertEq(book.getOrder(B2).locked, 3_000 * TK);
        // The second 100 kg needs ৳3,100; Mitu has ৳3,000 held and nothing else.
        vm.expectEmit(address(book));
        emit OrderBook.OrderStopped(B2, MITU, 100, 3_000 * TK, OrderBook.StopReason.ShortOfMoney);
        _askMin(rahim, "ASK-5", R1, 200, 100, 30_00);
        assertEq(_status(B2), uint8(OrderBook.Status.Stopped));
        assertEq(_available(MITU), 3_000 * TK);
        assertEq(_locked(MITU), 0);
        assertEq(_status(B3), uint8(OrderBook.Status.Filled));
        assertEq(book.getOrder("ASK-5").remaining, 100);
    }

    function test_TheSellersFeeIsNeverMoreThanTheTotal() public {
        _receipt(R1, 5_000, 180);
        _flatFee(5_000 * TK);
        _fund(SABBIR, 8_000 * TK);
        _askMin(rahim, A1, R1, 100, 100, 30_00);
        // ৳3,000 traded: the buyer pays ৳5,000 fee, the seller's is ৳3,000.
        _bid(sabbir, B1, 100, 30_00);
        assertEq(_available(RAHIM), 0);
        assertEq(cash.feesEarned(), 8_000 * TK);
        assertEq(_available(SABBIR), 0);
    }

    function test_TheDailyLimitFollowsTheLastPriceBeforeToday() public {
        _receipt(R1, 5_000, 180);
        _fund(SABBIR, 1_000_000 * TK);
        _askMin(rahim, A1, R1, 100, 100, 32_00);
        _bid(sabbir, B1, 100, 32_00);
        // Today's limit is still measured from the opening price, ৳30.
        assertEq(book.referencePrice(MAIZE), 30_00);
        OrderBook.Market memory m = book.getMarket(MAIZE);
        assertEq(m.lastPrice, 32_00);
        assertEq(m.previousClose, 30_00);
        assertTrue(m.traded);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OutsidePriceLimit.selector, uint64(33_10), 27_00, 33_00));
        book.placeBid(B2, MAIZE, 100, 33_10, _in(7), 0);
        // Once traded, the opening price is history.
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.AlreadyTraded.selector, MAIZE));
        book.setOpeningPrice(MAIZE, 31_00);

        // Up to the last second of the day (Dhaka time), still ৳30...
        vm.warp(_nextDay() - 1);
        assertEq(book.referencePrice(MAIZE), 30_00);
        // ...then yesterday's last price, ৳32: ৳28.80 to ৳35.20.
        vm.warp(_nextDay());
        assertEq(book.referencePrice(MAIZE), 32_00);
        vm.prank(sabbir);
        book.placeBid(B2, MAIZE, 100, 35_20, _in(7), 0);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.OutsidePriceLimit.selector, uint64(35_30), 28_80, 35_20));
        book.placeBid(B3, MAIZE, 100, 35_30, _in(7), 0);

        // A trade on the new day moves the last price; today's reference stays.
        _askMin(rahim, A2, R1, 100, 100, 35_00);
        assertEq(book.getMarket(MAIZE).lastPrice, 35_20);
        assertEq(book.referencePrice(MAIZE), 32_00);
    }

    // --- property ---------------------------------------------------------------

    /// Whatever prices come and go, each side stays in price order, and each
    /// level holds the kilograms of its orders.
    function testFuzz_TheBookStaysInOrder(uint8[12] memory ticks, uint16 cancels) public {
        _fund(SABBIR, 10_000_000 * TK);
        bytes32[12] memory ids;
        for (uint256 i = 0; i < 12; ++i) {
            // 27.00 to 33.00, on the tick.
            uint64 price = 27_00 + uint64(ticks[i] % 61) * 10;
            ids[i] = bytes32(i + 1);
            vm.prank(sabbir);
            book.placeBid(ids[i], MAIZE, 100 * (i + 1), price, _in(7), uint64(ticks[(i + 5) % 12]) * 10 + 27_00);
        }
        for (uint256 i = 0; i < 12; ++i) {
            if ((cancels >> i) & 1 == 1) {
                vm.prank(sabbir);
                book.cancelOrder(ids[i]);
            }
        }
        (uint64[] memory prices, uint256[] memory kg) = book.depth(MAIZE, BID, 100);
        uint256 total;
        uint256 expected;
        for (uint256 i = 0; i < prices.length; ++i) {
            if (i > 0) assertGt(prices[i - 1], prices[i]);
            if (i > 0) assertEq(book.getLevel(MAIZE, BID, prices[i]).better, prices[i - 1]);
            bytes32[] memory at = book.ordersAt(MAIZE, BID, prices[i]);
            uint256 sum;
            for (uint256 j = 0; j < at.length; ++j) sum += book.getOrder(at[j]).remaining;
            assertEq(kg[i], sum);
            total += kg[i];
        }
        for (uint256 i = 0; i < 12; ++i) {
            if ((cancels >> i) & 1 == 0) expected += 100 * (i + 1);
        }
        assertEq(total, expected);
        // What stays locked is exactly the open bids' money.
        uint256 held;
        for (uint256 i = 0; i < 12; ++i) held += book.getOrder(ids[i]).locked;
        assertEq(_locked(SABBIR), held);
    }

    /// Whatever is bought and sold, no money or kilogram is made or lost, the
    /// held money is exactly what open bids hold, and the book never sits
    /// crossed.
    function testFuzz_TradingKeepsEverythingAccountedFor(uint8[10] memory ticks, uint8[10] memory sizes, uint16 sides)
        public
    {
        _receiptOf(RAHIM, R1, 10_000);
        _receiptOf(KARIM, R2, 10_000);
        _fund(SABBIR, 1_000_000 * TK);
        _fund(MITU, 1_000_000 * TK);
        uint256 funded = 2_000_000 * TK;
        bytes32[10] memory ids;
        for (uint256 i = 0; i < 10; ++i) {
            uint64 price = 27_00 + uint64(ticks[i] % 61) * 10;
            uint256 kg = 100 * (1 + uint256(sizes[i]) % 10);
            ids[i] = bytes32(i + 1);
            if ((sides >> i) & 1 == 1) {
                _bid(i % 2 == 0 ? sabbir : mitu, ids[i], kg, price);
            } else {
                _askMin(i % 2 == 0 ? rahim : karim, ids[i], i % 2 == 0 ? R1 : R2, kg, 100, price);
            }

            assertEq(cash.total(), funded);
            assertEq(
                _available(SABBIR) + _locked(SABBIR) + _available(MITU) + _locked(MITU) + _available(RAHIM)
                    + _available(KARIM) + cash.feesEarned(),
                funded
            );
            uint256 held;
            for (uint256 j = 0; j <= i; ++j) held += book.getOrder(ids[j]).locked;
            assertEq(_locked(SABBIR) + _locked(MITU), held);
            assertEq(_kgOf(R1), 10_000);
            assertEq(_kgOf(R2), 10_000);
            uint64 bestBid = book.bestPrice(MAIZE, BID);
            uint64 bestAsk = book.bestPrice(MAIZE, ASK);
            if (bestBid != 0 && bestAsk != 0) assertLt(bestBid, bestAsk);
        }
    }

    /// A receipt's kilograms and those of every part split off it.
    function _kgOf(bytes32 id) internal view returns (uint256 kg) {
        kg = receipts.getReceipt(id).quantity;
        uint256 parts = receipts.splitCount(id);
        for (uint256 n = 1; n <= parts; ++n) kg += receipts.getReceipt(keccak256(abi.encode(id, n))).quantity;
    }
}
