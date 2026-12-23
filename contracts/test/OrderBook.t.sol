// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test, Vm} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {Roles} from "../contracts/access/Roles.sol";
import {ProductRegistry} from "../contracts/catalog/ProductRegistry.sol";
import {OrderBook} from "../contracts/exchange/OrderBook.sol";
import {WarehouseReceipt} from "../contracts/warehouse/WarehouseReceipt.sol";
import {ILenderDesk} from "../contracts/lending/ILenderDesk.sol";

/// Says who acts for which lender, as the loan book does.
contract FakeDesk is ILenderDesk {
    mapping(bytes32 id => bool) public isLender;
    mapping(bytes32 lenderId => mapping(address account => bool)) private _acts;

    function place(bytes32 lenderId, address account) external {
        isLender[lenderId] = true;
        _acts[lenderId][account] = true;
    }

    function actsFor(bytes32 lenderId, address account) external view returns (bool) {
        return _acts[lenderId][account];
    }
}

contract OrderBookTest is Test {
    AccessRegistry registry;
    WarehouseReceipt receipts;
    ProductRegistry products;
    OrderBook book;

    address superAdmin = makeAddr("superAdmin");
    address admin = makeAddr("tania");
    address rahim = makeAddr("rahim"); // seller, depositor
    address karim = makeAddr("karim"); // another seller
    address sabbir = makeAddr("sabbir"); // buyer
    address mitu = makeAddr("mitu"); // buyer
    address both = makeAddr("both"); // buyer and seller
    address habib = makeAddr("habib"); // operator, Bogura
    address nasrin = makeAddr("nasrin"); // inspector, Bogura
    address mover = makeAddr("mover"); // a linked contract moving receipts
    address asha = makeAddr("asha"); // Accounts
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
    bytes32 constant R3 = "RCPT-0003";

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

    function setUp() public {
        vm.warp(START);
        registry = new AccessRegistry(superAdmin);
        receipts = new WarehouseReceipt(registry);
        products = new ProductRegistry(registry, receipts);
        book = new OrderBook(registry, receipts, products);

        vm.startPrank(superAdmin);
        _person(keccak256("STAFF-ADMIN"), registry.ADMIN_ROLE(), admin);
        _person(NASRIN, registry.INSPECTOR_ROLE(), nasrin);
        _person(keccak256("STAFF-ACCOUNTS"), registry.ACCOUNTS_ROLE(), asha);
        receipts.setProductRegistry(products);
        receipts.setLinkedContract(address(book), true);
        receipts.setLinkedContract(mover, true);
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

    /// Rahim's `kg` of maize, checked by Nasrin and taken in, held until `days_` from now.
    function _receipt(bytes32 id, uint256 kg, uint256 days_) internal {
        _intake(RAHIM, id, kg, uint64(block.timestamp + days_ * 1 days));
    }

    /// `owner`'s `kg` of maize, checked and taken in.
    function _receiptOf(bytes32 owner, bytes32 id, uint256 kg) internal {
        _intake(owner, id, kg, _in(180));
    }

    function _intake(bytes32 owner, bytes32 id, uint256 kg, uint64 expiresAt) internal {
        _intakeOf(owner, id, kg, expiresAt, MAIZE);
    }

    function _intakeOf(bytes32 owner, bytes32 id, uint256 kg, uint64 expiresAt, bytes32 product) internal {
        _intakeIn(owner, id, kg, 100, expiresAt, product);
    }

    /// `owner`'s `kg` of `product`, in warehouse units of `unitSize` kg.
    function _intakeIn(bytes32 owner, bytes32 id, uint256 kg, uint256 unitSize, uint64 expiresAt, bytes32 product)
        internal
    {
        bytes32 qc = keccak256(abi.encode("QC", id));
        vm.prank(nasrin);
        receipts.issueQualityCheck(qc, BOGURA, owner, product, kg, unitSize, _in(7), keccak256("qc"));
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

    /// Accounts confirms the buyer paid for trade `id`.
    function _pay(uint256 id) internal {
        vm.prank(asha);
        book.confirmPayment(id, keccak256(abi.encode("REF", id)));
    }

    function _payAll() internal {
        for (uint256 id = 1; id <= book.tradeCount(); ++id) {
            if (book.getTrade(id).status == OrderBook.TradeStatus.AwaitingPayment) _pay(id);
        }
    }

    function _tradeStatus(uint256 id) internal view returns (uint8) {
        return uint8(book.getTrade(id).status);
    }

    /// The totals of the trades in the recorded logs, in order.
    function _tradeTotals() internal view returns (uint256[] memory totals) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 n;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].topics[0] == OrderBook.Traded.selector) ++n;
        }
        totals = new uint256[](n);
        n = 0;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].topics[0] != OrderBook.Traded.selector) continue;
            (,,,,,,, totals[n++],) = abi.decode(
                logs[i].data, (bytes32, bytes32, bytes32, bytes32, bytes32, uint256, uint64, uint256, uint64)
            );
        }
    }

    function _prices(bytes32 product, OrderBook.Side side) internal view returns (uint64[] memory prices) {
        (prices,) = book.depth(product, side, 100);
    }

    function _status(bytes32 id) internal view returns (uint8) {
        return uint8(book.getOrder(id).status);
    }

    // --- setup and settings ------------------------------------------------------

    function test_Constructor() public {
        assertEq(address(book.warehouse()), address(receipts));
        assertEq(address(book.products()), address(products));
        vm.expectRevert(OrderBook.ZeroDependency.selector);
        new OrderBook(registry, WarehouseReceipt(address(0)), products);
        vm.expectRevert(OrderBook.ZeroDependency.selector);
        new OrderBook(registry, receipts, ProductRegistry(address(0)));
        vm.expectRevert(AccessGuarded.ZeroRegistry.selector);
        new OrderBook(AccessRegistry(address(0)), receipts, products);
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

    function test_ABidHoldsNoMoney() public {
        vm.expectEmit(address(book));
        emit OrderBook.OrderPlaced(B1, MAIZE, SABBIR, BID, 29_50, 1_000, 0, bytes32(0), _in(7));
        _bid(sabbir, B1, 1_000, 29_50);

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

        assertEq(book.bestPrice(MAIZE, BID), 29_50);
        assertEq(book.bestPrice(MAIZE, ASK), 0);
        OrderBook.Level memory l = book.getLevel(MAIZE, BID, 29_50);
        assertEq(l.quantity, 1_000);
        assertEq(l.orders, 1);
        assertEq(l.head, B1);
        assertEq(l.tail, B1);
    }

    function test_ABidKeepsTheTermsItWasPlacedUnder() public {
        vm.prank(admin);
        products.setTerms(MAIZE, _terms(1, 10, 2_000), keccak256("maize v2"));
        _bid(sabbir, B1, 100, 30_00);
        assertEq(book.getOrder(B1).termsVersion, 2);
    }

    function test_PricesPerAPriceUnit() public {
        vm.startPrank(admin);
        book.setOpeningPrice(RICE, 1_400_00); // ৳1,400 a maund of 40 kg
        book.setOpeningPrice(TINY, 15); // 15 poisha a tonne
        vm.stopPrank();
        _intakeOf(RAHIM, R1, 1_000, _in(180), RICE);
        _intakeOf(RAHIM, R2, 100, _in(180), TINY);
        vm.prank(rahim);
        book.placeAsk(A1, R1, 1_000, 100, 1_400_00, _in(7), 0);
        vm.prank(rahim);
        book.placeAsk(A2, R2, 100, 100, 15, _in(7), 0);
        vm.recordLogs();
        // 1,000 kg is 25 maunds: ৳35,000.
        vm.prank(sabbir);
        book.placeBid(B1, RICE, 1_000, 1_400_00, _in(7), 0);
        // A part poisha is left out: 100 kg at 15 poisha a tonne is 1.5 poisha.
        vm.prank(sabbir);
        book.placeBid(B2, TINY, 100, 15, _in(7), 0);
        uint256[] memory totals = _tradeTotals();
        assertEq(totals.length, 2);
        assertEq(totals[0], 35_000 * TK);
        assertEq(totals[1], 1);
    }

    function test_WhoMayBid() public {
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
        vm.prank(admin);
        registry.rejectParticipant(MITU);
        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotABuyer.selector, MITU));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);

        // Someone who is both a buyer and a seller bids.
        _bid(both, B1, 100, OPEN);
        assertEq(book.getOrder(B1).owner, BOTH);
    }

    function test_OrderGuards() public {
        vm.startPrank(sabbir);
        vm.expectRevert(OrderBook.ZeroValue.selector);
        book.placeBid(bytes32(0), MAIZE, 100, OPEN, _in(7), 0);
        // Some kg (any whole number: fills are in the seller's units).
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotWholeUnits.selector, 0));
        book.placeBid(B1, MAIZE, 0, OPEN, _in(7), 0);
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
        ProductRegistry.Terms memory paused = _terms(1, 10, 1_000);
        paused.active = false;
        vm.prank(admin);
        products.setTerms(MAIZE, paused, keccak256("maize paused"));
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.ProductPaused.selector, MAIZE));
        book.placeBid(B1, MAIZE, 100, OPEN, _in(7), 0);
    }

    function test_NoOrdersBeforeAnOpeningPrice() public {
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NoReferencePrice.selector, RICE));
        book.placeBid(B1, RICE, 100, 1_400_00, _in(7), 0);
    }

    function test_WithinTheDailyPriceLimit() public {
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
        emit OrderBook.OrderPlaced(A1, MAIZE, RAHIM, ASK, 31_00, 3_000, 500, R1, _in(7));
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

    function test_CancellingABidTakesItOutOfTheBook() public {
        _bid(sabbir, B1, 100, OPEN);
        vm.prank(mitu);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotYourOrder.selector, B1));
        book.cancelOrder(B1);

        vm.expectEmit(address(book));
        emit OrderBook.OrderCancelled(B1, SABBIR, 100);
        vm.prank(sabbir);
        book.cancelOrder(B1);
        assertEq(_status(B1), uint8(OrderBook.Status.Cancelled));
        assertEq(book.bestPrice(MAIZE, BID), 0);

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
        emit OrderBook.OrderCancelled(A1, RAHIM, 2_000);
        vm.prank(rahim);
        book.cancelOrder(A1);
        assertEq(receipts.lockedQuantity(R1), 0);
        // Free to collect, all of it.
        vm.prank(rahim);
        receipts.requestRelease("REL-1", R1, 5_000, keccak256("rahim collects"));
    }

    function test_AnyoneEndsAnOrderPastItsEnd() public {
        _bid(sabbir, B1, 100, OPEN);
        vm.warp(_in(7) - 1);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotYetExpired.selector, B1, uint64(START + 7 days)));
        book.expireOrder(B1);
        vm.warp(START + 7 days);
        vm.expectEmit(address(book));
        emit OrderBook.OrderExpired(B1, SABBIR, 100);
        vm.prank(stranger);
        book.expireOrder(B1);
        assertEq(_status(B1), uint8(OrderBook.Status.Expired));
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
        _askMin(rahim, A1, R1, 1_000, 100, 29_50);

        // 1,000 kg at ৳29.50, the waiting ask's price: ৳29,500, to pay in 5 days.
        uint64 due = uint64(block.timestamp + 5 days);
        vm.expectEmit(address(book));
        emit OrderBook.Traded(1, MAIZE, B1, A1, SABBIR, RAHIM, R1, 1_000, 29_50, 29_500 * TK, due);
        vm.prank(sabbir);
        bool more = book.placeBid(B1, MAIZE, 1_000, 30_00, _in(7), 0);
        assertFalse(more);

        // Both filled, the book empty.
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        assertEq(_status(A1), uint8(OrderBook.Status.Filled));
        assertEq(book.getOrder(B1).remaining, 0);
        assertEq(book.bestPrice(MAIZE, BID), 0);
        assertEq(book.bestPrice(MAIZE, ASK), 0);
        assertEq(book.openOrdersOf(MAIZE, SABBIR, BID).length, 0);
        assertEq(book.tradeCount(), 1);

        // The trade waits for Sabbir's payment, the kilograms held on Rahim's
        // receipt, and the price doesn't count yet.
        OrderBook.Trade memory t = book.getTrade(1);
        assertEq(uint8(t.status), uint8(OrderBook.TradeStatus.AwaitingPayment));
        assertEq(t.productId, MAIZE);
        assertEq(t.buyer, SABBIR);
        assertEq(t.seller, RAHIM);
        assertEq(t.receiptId, R1);
        assertEq(t.quantity, 1_000);
        assertEq(t.price, 29_50);
        assertEq(t.total, 29_500 * TK);
        assertEq(t.tradedAt, START);
        assertEq(t.dueAt, due);
        assertEq(t.newReceiptId, bytes32(0));
        assertEq(receipts.getReceipt(R1).quantity, 5_000);
        assertEq(receipts.lockedQuantity(R1), 1_000);
        assertFalse(book.getMarket(MAIZE).traded);
        assertEq(book.getMarket(MAIZE).lastPrice, OPEN);

        // Accounts confirms the payment: the kilograms leave Rahim's receipt
        // for a new one of Sabbir's, and the price counts.
        bytes32 child = keccak256(abi.encode(R1, uint256(1)));
        bytes32 ref = keccak256("BRAC-778812");
        vm.expectEmit(address(book));
        emit OrderBook.TradePaid(1, child, ref, 100, keccak256("STAFF-ACCOUNTS"));
        vm.prank(asha);
        book.confirmPayment(1, ref);
        t = book.getTrade(1);
        assertEq(uint8(t.status), uint8(OrderBook.TradeStatus.Paid));
        assertEq(t.newReceiptId, child);
        assertEq(t.paymentRefHash, ref);
        assertTrue(book.paymentRefUsed(ref));
        assertEq(book.getMarket(MAIZE).lastPrice, 29_50);
        assertTrue(book.getMarket(MAIZE).traded);
        assertEq(receipts.getReceipt(R1).quantity, 4_000);
        assertEq(receipts.lockedQuantity(R1), 0);
        WarehouseReceipt.Receipt memory mine = receipts.getReceipt(child);
        assertEq(mine.owner, SABBIR);
        assertEq(mine.quantity, 1_000);
        assertEq(mine.productId, MAIZE);
        assertEq(mine.parentId, R1);
        assertEq(uint8(mine.status), uint8(WarehouseReceipt.Status.Issued));

        // The buyer sells it on.
        vm.prank(sabbir);
        book.placeAsk(A2, child, 1_000, 100, 31_00, _in(7), 0);
        assertEq(book.bestPrice(MAIZE, ASK), 31_00);
    }

    function test_AnAskMeetsTheBestBidsFirst() public {
        _receipt(R1, 5_000, 180);
        _bid(mitu, B1, 500, 30_00);
        _bid(sabbir, B2, 500, 30_50);

        // 800 kg: 500 to Sabbir's better bid at ৳30.50, 300 to Mitu's at ৳30.
        _askMin(rahim, A1, R1, 800, 100, 29_00);
        assertEq(_status(A1), uint8(OrderBook.Status.Filled));
        assertEq(_status(B2), uint8(OrderBook.Status.Filled));
        assertEq(book.getOrder(B1).remaining, 200);
        assertEq(book.getLevel(MAIZE, BID, 30_00).quantity, 200);
        assertEq(book.tradeCount(), 2);
        _pay(1);
        _pay(2);
        assertEq(receipts.getReceipt(keccak256(abi.encode(R1, uint256(1)))).owner, SABBIR);
        assertEq(receipts.getReceipt(keccak256(abi.encode(R1, uint256(2)))).owner, MITU);
        // The last trade's price is the product's last.
        assertEq(book.getMarket(MAIZE).lastPrice, 30_00);
    }

    function test_AtOnePriceTheOrderThatCameFirstTrades() public {
        _receipt(R1, 5_000, 180);
        _bid(sabbir, B1, 500, 30_00);
        _bid(mitu, B2, 500, 30_00);
        _askMin(rahim, A1, R1, 500, 100, 30_00);
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        assertEq(_status(B2), uint8(OrderBook.Status.Open));
    }

    function test_ABidFilledByTwoSellersGetsTwoReceipts() public {
        _receiptOf(RAHIM, R1, 1_000);
        _receiptOf(KARIM, R2, 1_000);
        _askMin(rahim, A1, R1, 1_000, 100, 29_00);
        _askMin(karim, A2, R2, 1_000, 100, 29_50);
        _bid(sabbir, B1, 1_500, 30_00);
        _payAll();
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

    function test_AnAskIsInWholeUnitsOfItsReceipt() public {
        _intakeIn(RAHIM, R1, 700, 70, _in(180), MAIZE);
        vm.startPrank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotWholeUnits.selector, 650));
        book.placeAsk(A1, R1, 650, 70, OPEN, _in(7), 0);
        // The minimum too: 100 kg is not whole 70 kg units.
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidMinimum.selector, 100, 630));
        book.placeAsk(A1, R1, 630, 100, OPEN, _in(7), 0);
        book.placeAsk(A1, R1, 630, 140, OPEN, _in(7), 0);
        vm.stopPrank();
        assertEq(book.getOrder(A1).unitSize, 70);
        assertEq(receipts.lockedQuantity(R1), 630);
        // A bid's unit is not set.
        _bid(sabbir, B1, 150, 29_00);
        assertEq(book.getOrder(B1).unitSize, 0);
    }

    function test_AFillIsTheMostWholeUnitsThatFitAndTheRestWaits() public {
        // Cheapest first: Rahim's 70 kg units, then Karim's 80 kg units.
        _intakeIn(RAHIM, R1, 700, 70, _in(180), MAIZE);
        _intakeIn(KARIM, R2, 800, 80, _in(180), MAIZE);
        _askMin(rahim, A1, R1, 700, 70, 29_00);
        _askMin(karim, A2, R2, 800, 80, 29_50);
        _bid(sabbir, B1, 500, 30_00);
        // 7 units of 70 kg, never more than asked; 10 kg fits none of Karim's units.
        assertEq(book.tradeCount(), 1);
        OrderBook.Trade memory t = book.getTrade(1);
        assertEq(t.seller, RAHIM);
        assertEq(t.quantity, 490);
        assertEq(t.total, 490 * 29_00);
        assertEq(book.getOrder(B1).remaining, 10);
        assertEq(_status(B1), uint8(OrderBook.Status.Open));
        assertEq(book.getOrder(A1).remaining, 210);
        assertEq(book.getOrder(A2).remaining, 800);
        // Paid, the buyer's receipt keeps the seller's unit.
        _pay(1);
        bytes32 child = keccak256(abi.encode(R1, uint256(1)));
        assertEq(receipts.getReceipt(child).quantity, 490);
        assertEq(receipts.unitSizeOf(child), 70);
        // A seller whose units fit fills what was left.
        _intakeIn(RAHIM, R3, 100, 10, _in(180), MAIZE);
        _askMin(rahim, A3, R3, 100, 10, 29_00);
        assertEq(book.getTrade(2).quantity, 10);
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        assertEq(book.getOrder(A3).remaining, 90);
    }

    function test_AnAskMeetingBidsFillsEachInItsUnits() public {
        _bid(sabbir, B1, 500, 30_00);
        _bid(mitu, B2, 30, 30_00);
        _intakeIn(RAHIM, R1, 700, 70, _in(180), MAIZE);
        _askMin(rahim, A1, R1, 700, 70, 30_00);
        // 490 kg to Sabbir; Mitu's 30 kg is less than one unit: passed over.
        assertEq(book.tradeCount(), 1);
        assertEq(book.getTrade(1).quantity, 490);
        assertEq(book.getOrder(B1).remaining, 10);
        assertEq(book.getOrder(B2).remaining, 30);
        assertEq(book.getOrder(A1).remaining, 210);
    }

    function test_WholeUnitsUnderTheSellersMinimumArePassedOver() public {
        _intakeIn(RAHIM, R1, 700, 70, _in(180), MAIZE);
        _askMin(rahim, A1, R1, 700, 210, 29_00);
        // 100 kg is one 70 kg unit, under the 210 kg minimum.
        _bid(sabbir, B1, 100, 30_00);
        assertEq(book.tradeCount(), 0);
        _bid(mitu, B2, 300, 30_00);
        assertEq(book.getTrade(1).quantity, 280);
        assertEq(book.getOrder(B2).remaining, 20);
    }

    function test_WhatIsNotFilledWaits() public {
        _receipt(R1, 5_000, 180);
        _askMin(rahim, A1, R1, 500, 100, 29_00);
        _bid(sabbir, B1, 2_000, 30_00);
        assertEq(_status(B1), uint8(OrderBook.Status.Open));
        assertEq(book.getOrder(B1).remaining, 1_500);
        assertEq(book.getLevel(MAIZE, BID, 30_00).quantity, 1_500);
        // An ask below the bid now trades at the bid's price.
        _askMin(rahim, A2, R1, 1_500, 100, 29_00);
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        _payAll();
        assertEq(book.getMarket(MAIZE).lastPrice, 30_00);
    }

    function test_TheSellersMinimumPerBuyer() public {
        _receipt(R1, 5_000, 180);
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
        vm.prank(admin);
        book.setMaxMatches(1);
        _askMin(rahim, A1, R1, 100, 100, 29_00);
        _askMin(rahim, A2, R1, 100, 100, 29_00);
        vm.prank(sabbir);
        book.placeBid(B1, MAIZE, 200, 30_00, _in(1), 0);
        assertEq(book.getOrder(B1).remaining, 100);
        vm.warp(_in(1));
        vm.expectEmit(address(book));
        emit OrderBook.OrderExpired(B1, SABBIR, 100);
        assertFalse(book.matchMore(B1));
        assertEq(_status(B1), uint8(OrderBook.Status.Expired));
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
        vm.prank(rahim);
        book.placeAsk(A1, R1, 500, 100, 29_00, _in(1), 0);
        _askMin(rahim, A2, R1, 500, 100, 29_50);
        vm.warp(_in(1));
        vm.expectEmit(address(book));
        emit OrderBook.OrderExpired(A1, RAHIM, 500);
        _bid(sabbir, B1, 500, 30_00);
        assertEq(_status(A1), uint8(OrderBook.Status.Expired));
        // It traded with the next ask instead.
        assertEq(_status(A2), uint8(OrderBook.Status.Filled));
        // Only the traded kilograms stay held, for the trade.
        assertEq(receipts.lockedQuantity(R1), 500);
        _pay(1);
        assertEq(receipts.lockedQuantity(R1), 0);
        assertEq(book.getMarket(MAIZE).lastPrice, 29_50);
    }

    function test_RevokedOwnersOrdersAreStopped() public {
        _receipt(R1, 5_000, 180);
        _bid(mitu, B1, 500, 30_00);
        vm.prank(admin);
        registry.rejectParticipant(MITU);
        // Met by an ask, Mitu's bid is stopped; Rahim's ask waits.
        vm.expectEmit(address(book));
        emit OrderBook.OrderStopped(B1, MITU, 500, OrderBook.StopReason.OwnerNotVerified);
        _askMin(rahim, A1, R1, 500, 100, 30_00);
        assertEq(_status(B1), uint8(OrderBook.Status.Stopped));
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

    function test_TheDailyLimitFollowsTheLastPriceBeforeToday() public {
        _receipt(R1, 5_000, 180);
        _askMin(rahim, A1, R1, 100, 100, 32_00);
        _bid(sabbir, B1, 100, 32_00);
        _pay(1);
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
        _pay(2);
        assertEq(book.getMarket(MAIZE).lastPrice, 35_20);
        assertEq(book.referencePrice(MAIZE), 32_00);
    }

    // --- paying for trades -------------------------------------------------------

    /// Rahim's 1,000 kg on R1 sold to Sabbir at ৳30: trade 1, waiting for payment.
    function _waitingTrade() internal {
        _receipt(R1, 5_000, 180);
        _askMin(rahim, A1, R1, 1_000, 100, 30_00);
        _bid(sabbir, B1, 1_000, 30_00);
    }

    function test_OnlyAccountsConfirmsAPayment() public {
        _waitingTrade();
        bytes32 ref = keccak256("REF-1");
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, Roles.ACCOUNTS));
        book.confirmPayment(1, ref);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, Roles.ACCOUNTS));
        book.confirmPayment(1, ref);
        vm.startPrank(asha);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.TradeNotAwaitingPayment.selector, 2));
        book.confirmPayment(2, ref);
        vm.expectRevert(OrderBook.ZeroValue.selector);
        book.confirmPayment(1, bytes32(0));
        vm.stopPrank();
        // The super admin holds Accounts' power.
        vm.prank(superAdmin);
        book.confirmPayment(1, ref);
        assertEq(_tradeStatus(1), uint8(OrderBook.TradeStatus.Paid));
        assertEq(book.getTrade(1).newReceiptId, keccak256(abi.encode(R1, uint256(1))));
        // Once paid, never again; and a reference is used once only.
        vm.startPrank(asha);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.TradeNotAwaitingPayment.selector, 1));
        book.confirmPayment(1, keccak256("REF-2"));
        vm.stopPrank();
        _askMin(rahim, A2, R1, 1_000, 100, 30_00);
        _bid(mitu, B2, 1_000, 30_00);
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.PaymentRefAlreadyUsed.selector, ref));
        book.confirmPayment(2, ref);
    }

    function test_TheSuperAdminSetsTheCommissionAndEachTradeKeepsItsOwn() public {
        assertEq(book.commissionBps(), 100);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, bytes32(0)));
        book.setCommissionRate(200);
        vm.startPrank(superAdmin);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.InvalidCommissionRate.selector, 1_001));
        book.setCommissionRate(1_001);
        vm.expectEmit(address(book));
        emit OrderBook.CommissionRateSet(250, Roles.SUPER_ADMIN_ID);
        book.setCommissionRate(250);
        vm.stopPrank();
        _waitingTrade();
        // Not realized until paid.
        assertEq(book.tradeCommissionBps(1), 0);
        vm.prank(asha);
        book.confirmPayment(1, keccak256("REF-1"));
        assertEq(book.tradeCommissionBps(1), 250);
        // A new rate is for trades paid from now on.
        vm.prank(superAdmin);
        book.setCommissionRate(0);
        _askMin(rahim, A2, R1, 1_000, 100, 30_00);
        _bid(mitu, B2, 1_000, 30_00);
        vm.prank(asha);
        book.confirmPayment(2, keccak256("REF-2"));
        assertEq(book.tradeCommissionBps(1), 250);
        assertEq(book.tradeCommissionBps(2), 0);
    }

    function test_AccountsRecordsTheSellersPayoutOnce() public {
        _waitingTrade();
        bytes32 ref = keccak256("PAYOUT-1");
        bytes32 payout = keccak256("TK 29,700 TO RAHIM");
        // Only once the buyer's payment is confirmed.
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.TradeNotPaid.selector, 1));
        book.recordPayout(1, ref, payout);
        vm.prank(asha);
        book.confirmPayment(1, keccak256("REF-1"));
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, rahim, Roles.ACCOUNTS));
        book.recordPayout(1, ref, payout);
        vm.startPrank(asha);
        vm.expectRevert(OrderBook.ZeroValue.selector);
        book.recordPayout(1, bytes32(0), payout);
        vm.expectRevert(OrderBook.ZeroValue.selector);
        book.recordPayout(1, ref, bytes32(0));
        // A reference already used for a payment in.
        vm.expectRevert(abi.encodeWithSelector(OrderBook.PaymentRefAlreadyUsed.selector, keccak256("REF-1")));
        book.recordPayout(1, keccak256("REF-1"), payout);
        vm.expectEmit(address(book));
        emit OrderBook.SellerPaid(1, payout, ref, keccak256("STAFF-ACCOUNTS"));
        book.recordPayout(1, ref, payout);
        assertEq(book.payoutHash(1), payout);
        assertTrue(book.paymentRefUsed(ref));
        // Paid once only.
        vm.expectRevert(abi.encodeWithSelector(OrderBook.SellerAlreadyPaid.selector, 1));
        book.recordPayout(1, keccak256("PAYOUT-2"), payout);
        vm.stopPrank();
    }

    function test_AnUnpaidTradeGoesBackToTheSeller() public {
        _waitingTrade();
        uint64 due = book.getTrade(1).dueAt;
        assertEq(due, START + 5 days);
        // Not before its deadline.
        vm.warp(due - 1);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.PaymentNotYetDue.selector, 1, due));
        book.expireTrade(1);
        // At it, too late to confirm; anyone ends it.
        vm.warp(due);
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.PaymentOverdue.selector, 1, due));
        book.confirmPayment(1, keccak256("REF-1"));
        vm.expectEmit(address(book));
        emit OrderBook.TradeExpired(1);
        vm.prank(stranger);
        book.expireTrade(1);
        assertEq(_tradeStatus(1), uint8(OrderBook.TradeStatus.Expired));
        // The kilograms are Rahim's again, free to sell; the price never counted.
        assertEq(receipts.lockedQuantity(R1), 0);
        assertEq(receipts.getReceipt(R1).quantity, 5_000);
        assertFalse(book.getMarket(MAIZE).traded);
        // The orders stay filled.
        assertEq(_status(A1), uint8(OrderBook.Status.Filled));
        assertEq(_status(B1), uint8(OrderBook.Status.Filled));
        vm.expectRevert(abi.encodeWithSelector(OrderBook.TradeNotAwaitingPayment.selector, 1));
        book.expireTrade(1);
        _askMin(rahim, A2, R1, 5_000, 100, 30_00);
        assertEq(receipts.lockedQuantity(R1), 5_000);
    }

    function test_TheClockPausesWhileAPaymentIsUnderReview() public {
        _waitingTrade();
        uint64 due = book.getTrade(1).dueAt;
        // Not the seller, nor anyone else; the buyer or Accounts.
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotAuthorized.selector, rahim));
        book.pausePaymentClock(1);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotAuthorized.selector, stranger));
        book.pausePaymentClock(1);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.TradeNotAwaitingPayment.selector, 2));
        book.pausePaymentClock(2);

        // A day in, Sabbir sends a proof: 4 days left, held.
        vm.warp(START + 1 days);
        vm.expectEmit(address(book));
        emit OrderBook.TradeClockPaused(1, 4 days, SABBIR);
        vm.prank(sabbir);
        book.pausePaymentClock(1);
        assertEq(book.pausedRemaining(1), 4 days);
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.ClockPaused.selector, 1));
        book.pausePaymentClock(1);
        // Past the old deadline, it can't lapse.
        vm.warp(due + 1 days);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.ClockPaused.selector, 1));
        book.expireTrade(1);
        // Accounts restarts the clock: the deadline moves on by the pause.
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, sabbir, Roles.ACCOUNTS));
        book.resumePaymentClock(1);
        uint64 newDue = uint64(block.timestamp) + 4 days;
        vm.expectEmit(address(book));
        emit OrderBook.TradeClockResumed(1, newDue, keccak256("STAFF-ACCOUNTS"));
        vm.prank(asha);
        book.resumePaymentClock(1);
        assertEq(book.getTrade(1).dueAt, newDue);
        assertEq(book.pausedRemaining(1), 0);
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.ClockNotPaused.selector, 1));
        book.resumePaymentClock(1);

        // Accounts pauses it too; then confirms whatever the time.
        vm.prank(asha);
        book.pausePaymentClock(1);
        vm.warp(newDue + 30 days);
        _pay(1);
        assertEq(_tradeStatus(1), uint8(OrderBook.TradeStatus.Paid));
        assertEq(book.pausedRemaining(1), 0);
    }

    function test_AnOverdueClockIsNotPaused() public {
        _waitingTrade();
        uint64 due = book.getTrade(1).dueAt;
        vm.warp(due);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.PaymentOverdue.selector, 1, due));
        book.pausePaymentClock(1);
    }

    function test_ASaleMadeInTheReceiptsTermCompletesAfterIt() public {
        // A receipt held 7 days; sold on day 6, paid on day 9.
        _receipt(R1, 1_000, 7);
        _askMin(rahim, A1, R1, 1_000, 100, 30_00);
        vm.warp(START + 6 days);
        _bid(sabbir, B1, 1_000, 30_00);
        vm.warp(START + 9 days);
        _pay(1);
        WarehouseReceipt.Receipt memory mine = receipts.getReceipt(book.getTrade(1).newReceiptId);
        assertEq(mine.owner, SABBIR);
        assertEq(mine.expiresAt, START + 7 days);
    }

    // --- property ---------------------------------------------------------------

    /// Whatever prices come and go, each side stays in price order, and each
    /// level holds the kilograms of its orders.
    function testFuzz_TheBookStaysInOrder(uint8[12] memory ticks, uint16 cancels) public {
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
    }

    /// Whatever is bought and sold, paid for or not yet, no kilogram is
    /// made or lost, the kilograms held are exactly what open asks have left
    /// and trades still waiting for payment, and the book never sits crossed.
    function testFuzz_TradingKeepsEverythingAccountedFor(uint8[10] memory ticks, uint8[10] memory sizes, uint16 sides)
        public
    {
        _receiptOf(RAHIM, R1, 10_000);
        _receiptOf(KARIM, R2, 10_000);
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

            // Every other trade is paid; the rest wait.
            for (uint256 id = 2; id <= book.tradeCount(); id += 2) {
                if (book.getTrade(id).status == OrderBook.TradeStatus.AwaitingPayment) _pay(id);
            }

            uint256 held;
            for (uint256 j = 0; j <= i; ++j) {
                OrderBook.Order memory o = book.getOrder(ids[j]);
                if (o.side == ASK && o.status == OrderBook.Status.Open) held += o.remaining;
            }
            for (uint256 id = 1; id <= book.tradeCount(); ++id) {
                OrderBook.Trade memory t = book.getTrade(id);
                if (t.status == OrderBook.TradeStatus.AwaitingPayment) held += t.quantity;
            }
            assertEq(receipts.lockedQuantity(R1) + receipts.lockedQuantity(R2), held);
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

    // --- A lender selling the crop it holds --------------------------------------

    bytes32 constant SONALI = keccak256("LENDER-SONALI");

    /// The desk linked, `who` acting for `lender`, which holds all of `id`
    /// (taken from Rahim as a loan settlement would).
    function _lenderHolds(bytes32 lender, address who, bytes32 id, uint256 kg) internal returns (FakeDesk desk) {
        desk = new FakeDesk();
        desk.place(lender, who);
        vm.startPrank(superAdmin);
        book.setLenderDesk(desk);
        receipts.setLenderDesk(desk);
        vm.stopPrank();
        _receiptOf(RAHIM, id, kg);
        vm.prank(rahim);
        receipts.choosePurpose(id, WarehouseReceipt.Purpose.LoanSettlement);
        vm.prank(mover);
        receipts.takeForSettlement(id, kg, lender);
    }

    function test_OnlyTheSuperAdminLinksTheLenderDesk() public {
        FakeDesk desk = new FakeDesk();
        bytes32 superRole = registry.DEFAULT_ADMIN_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, superRole));
        book.setLenderDesk(desk);
        vm.startPrank(superAdmin);
        vm.expectRevert(OrderBook.ZeroValue.selector);
        book.setLenderDesk(ILenderDesk(address(0)));
        vm.expectEmit(address(book));
        emit OrderBook.LenderDeskSet(address(desk));
        book.setLenderDesk(desk);
        vm.stopPrank();
        assertEq(address(book.lenderDesk()), address(desk));
    }

    function test_WeGroSellsItsOwnCropWithNoCommissionAndNoPayout() public {
        bytes32 wegro = book.WEGRO();
        _lenderHolds(wegro, admin, R1, 1_000);
        // The seller who settled with it, and a stranger, may not sell it.
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotYourReceipt.selector, R1));
        book.placeAsk(A1, R1, 500, 100, 30_00, _in(7), 0);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotATrader.selector, bytes32(0)));
        book.placeAsk(A1, R1, 500, 100, 30_00, _in(7), 0);

        // An admin acts for WeGro: the order is WeGro's.
        _askMin(admin, A1, R1, 500, 100, 30_00);
        assertEq(book.getOrder(A1).owner, wegro);
        _bid(sabbir, B1, 500, 30_00);
        assertEq(book.getTrade(1).seller, wegro);
        vm.prank(asha);
        book.confirmPayment(1, keccak256("REF-1"));
        assertEq(book.tradeCommissionBps(1), 0);
        // The money is WeGro's already: nobody is paid out.
        vm.prank(asha);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NoPayoutToWeGro.selector, 1));
        book.recordPayout(1, keccak256("PAYOUT-1"), keccak256("TK 15,000"));
    }

    function test_ABankSellsItsCropLikeASellerAndItsStaffCancel() public {
        address rupa = makeAddr("rupa");
        _lenderHolds(SONALI, rupa, R1, 1_000);
        _askMin(rupa, A1, R1, 500, 100, 31_00);
        // Only who acts for the bank cancels its order.
        vm.prank(karim);
        vm.expectRevert(abi.encodeWithSelector(OrderBook.NotYourOrder.selector, A1));
        book.cancelOrder(A1);
        vm.prank(rupa);
        book.cancelOrder(A1);
        assertEq(uint8(book.getOrder(A1).status), uint8(OrderBook.Status.Cancelled));

        // Sold, the bank pays the commission and is paid out, as a seller is.
        _askMin(rupa, A2, R1, 500, 100, 30_00);
        _bid(sabbir, B1, 500, 30_00);
        assertEq(book.getTrade(1).seller, SONALI);
        vm.startPrank(asha);
        book.confirmPayment(1, keccak256("REF-1"));
        assertEq(book.tradeCommissionBps(1), 100);
        book.recordPayout(1, keccak256("PAYOUT-1"), keccak256("TK 14,850 TO SONALI"));
        vm.stopPrank();
        assertEq(book.payoutHash(1), keccak256("TK 14,850 TO SONALI"));
    }
}
