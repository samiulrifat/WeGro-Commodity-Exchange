// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";
import {ProductRegistry} from "../catalog/ProductRegistry.sol";
import {WarehouseReceipt} from "../warehouse/WarehouseReceipt.sol";
import {ILenderDesk} from "../lending/ILenderDesk.sol";

/// @title OrderBook
/// @notice The exchange's order book: one per standard product, bids to buy
/// and asks to sell, limit orders only. A bid holds no money: the buyer pays
/// WeGro for each trade outside the ledger. An ask locks kilograms of the
/// seller's receipt in WarehouseReceipt and names the least the seller sells
/// to any one buyer.
/// Quantities are in kg: a bid any whole kg, an ask whole units of its
/// receipt (the kg one warehouse unit holds, set at the QC). Each fill is the
/// most whole units of the seller's receipt that fit, never more than the
/// buyer asked; what can't be filled stays open. Prices in poisha per the
/// product's price unit, on its tick, within its daily price limit of the
/// reference price; each order ends on a date its owner chose, at most 30 days
/// ahead (an ask's no later than its receipt's term). Cancelling or ending an
/// order unlocks what is left. Orders at one price wait in the order they came.
///
/// A new order meets the other side at once, best price first and, at one
/// price, the order that came first; it trades at the waiting order's price,
/// as much as both have, and the rest waits in the book. A trade then waits
/// for the buyer's payment, its kilograms held on the seller's receipt: the
/// buyer has PAYMENT_PERIOD to pay WeGro. Once Accounts confirms the payment,
/// the kilograms split off the seller's receipt into a new receipt held by the
/// buyer, and the trade's price counts as the product's last. Unpaid past its
/// deadline, anyone ends the trade and the kilograms go back to the seller,
/// free to sell again. While a payment is under review the clock is paused.
/// Each paid trade keeps WeGro's commission rate at the time (set by the
/// super admin); once Accounts pays the seller outside the ledger, the
/// payout is recorded only as a fingerprint of its amount and reference.
/// A trader's orders never meet each other: an order that
/// would cross the trader's own on the other side is refused. At most
/// `maxMatches` waiting orders are met per transaction; past that, the order
/// waits and `matchMore` carries on.
contract OrderBook is AccessGuarded {
    enum Side {
        Bid,
        Ask
    }

    enum Status {
        None,
        Open,
        Filled,
        Cancelled,
        Expired,
        Stopped // by the order book: see StopReason
    }

    enum StopReason {
        OwnerNotVerified // the owner's access was revoked
    }

    enum TradeStatus {
        None,
        AwaitingPayment,
        Paid,
        Expired // unpaid past its deadline: the crop went back to the seller
    }

    struct Trade {
        bytes32 productId;
        bytes32 buyer;
        bytes32 seller;
        bytes32 receiptId; // the seller's receipt the kilograms are held on
        bytes32 newReceiptId; // the buyer's receipt, once paid
        bytes32 paymentRefHash; // fingerprint of the payment's reference, once paid
        TradeStatus status;
        uint64 price;
        uint64 tradedAt;
        uint64 dueAt; // the buyer pays before this; moves on after a pause
        uint256 quantity; // kg
        uint256 total; // poisha
    }

    struct Order {
        bytes32 productId;
        bytes32 owner; // participant id
        bytes32 receiptId; // an ask's receipt; zero for a bid
        Side side;
        Status status;
        uint32 termsVersion; // the product's terms it was placed under
        uint64 price; // poisha per the product's price unit
        uint64 placedAt;
        uint64 expiresAt;
        uint256 quantity; // kg
        uint256 remaining; // kg not yet traded
        uint256 minQuantity; // an ask's least kg to any one buyer; zero for a bid
        uint256 unitSize; // an ask's receipt's kg per warehouse unit; zero for a bid
    }

    /// @notice The orders waiting at one price on one side, oldest first.
    struct Level {
        uint64 better; // the next better price on this side; 0 at the best
        uint64 worse; // the next worse price; 0 at the worst
        bytes32 head;
        bytes32 tail;
        uint256 quantity; // kg remaining at this price
        uint32 orders;
    }

    struct Book {
        uint64 best; // 0 when empty
        mapping(uint64 price => Level) levels;
    }

    /// @notice A product's prices the daily limit is measured from.
    struct Market {
        uint64 lastPrice; // the last trade's price; before any, the opening price
        uint64 previousClose; // the last price before `lastDay`
        uint32 lastDay; // the day (Dhaka time) of the last trade
        bool traded;
    }

    /// @notice The furthest an order's end may be.
    uint64 public constant MAX_ORDER_TERM = 30 days;
    /// @notice The time a buyer has to pay for a trade.
    uint64 public constant PAYMENT_PERIOD = 5 days;
    uint32 public constant MAX_MATCHES_CAP = 100;
    /// @notice The highest commission rate, in basis points: 10%.
    uint16 public constant MAX_COMMISSION_BPS = 1_000;
    /// @notice Days run on Dhaka time (UTC+6).
    uint256 private constant DAY_OFFSET = 6 hours;
    uint256 private constant BPS = 10_000;

    WarehouseReceipt public immutable warehouse;
    ProductRegistry public immutable products;
    /// @notice Who acts for a lender selling the crop it holds (the loan book).
    ILenderDesk public lenderDesk;
    /// @notice WeGro's id as a lender (as in the loan book): its own crop
    /// sells with no commission and no payout, the money already WeGro's.
    bytes32 public constant WEGRO = bytes32(uint256(0x00000000000040008000000000000001));

    /// @notice Waiting orders met per transaction, at most.
    uint32 public maxMatches = 20;
    /// @notice Trades so far; each trade's id is its number.
    uint256 public tradeCount;

    mapping(bytes32 orderId => Order) private _orders;
    /// @dev Each order's neighbours at its price, in time order.
    mapping(bytes32 orderId => bytes32) private _next;
    mapping(bytes32 orderId => bytes32) private _prev;
    mapping(bytes32 productId => mapping(Side => Book)) private _books;
    mapping(bytes32 productId => Market) private _markets;
    /// @dev Each trader's open orders per product and side, and where each sits
    /// in its list (position + 1).
    mapping(bytes32 productId => mapping(bytes32 owner => mapping(Side => bytes32[]))) private _own;
    mapping(bytes32 orderId => uint256) private _ownIndex;
    mapping(uint256 tradeId => Trade) private _trades;
    /// @notice A trade's time left to pay while its clock is paused; 0 when
    /// running.
    mapping(uint256 tradeId => uint64) public pausedRemaining;
    /// @notice Payment references already used, by fingerprint.
    mapping(bytes32 refHash => bool) public paymentRefUsed;
    /// @notice WeGro's commission on a trade, in basis points of its total:
    /// 1% to start.
    uint16 public commissionBps = 100;
    /// @notice The commission rate each paid trade was realized at.
    mapping(uint256 tradeId => uint16) public tradeCommissionBps;
    /// @notice Each paid trade's payout to its seller, as a keyed fingerprint
    /// of the amount and reference; zero until the seller is paid.
    mapping(uint256 tradeId => bytes32) public payoutHash;

    event OrderPlaced(
        bytes32 indexed orderId,
        bytes32 indexed productId,
        bytes32 indexed owner,
        Side side,
        uint64 price,
        uint256 quantity,
        uint256 minQuantity,
        bytes32 receiptId,
        uint64 expiresAt
    );
    /// @notice What was left leaves the book: an ask's `remaining` kg are
    /// unlocked on its receipt.
    event OrderCancelled(bytes32 indexed orderId, bytes32 indexed owner, uint256 remaining);
    event OrderExpired(bytes32 indexed orderId, bytes32 indexed owner, uint256 remaining);
    event OrderStopped(bytes32 indexed orderId, bytes32 indexed owner, uint256 remaining, StopReason reason);
    /// @notice All of it traded.
    event OrderFilled(bytes32 indexed orderId, bytes32 indexed owner);
    /// @notice One trade made: it waits for the buyer's payment until `dueAt`,
    /// its kilograms held on `receiptId`.
    event Traded(
        uint256 indexed tradeId,
        bytes32 indexed productId,
        bytes32 bidId,
        bytes32 askId,
        bytes32 buyer,
        bytes32 seller,
        bytes32 receiptId,
        uint256 quantity,
        uint64 price,
        uint256 total,
        uint64 dueAt
    );
    /// @notice Accounts confirmed the buyer's payment: `newReceiptId` is the
    /// buyer's receipt for the trade.
    event TradePaid(
        uint256 indexed tradeId, bytes32 newReceiptId, bytes32 paymentRefHash, uint16 commissionBps, bytes32 confirmedBy
    );
    event SellerPaid(uint256 indexed tradeId, bytes32 payoutHash, bytes32 refHash, bytes32 paidBy);
    event CommissionRateSet(uint16 commissionBps, bytes32 setBy);
    event LenderDeskSet(address desk);
    /// @notice Unpaid past its deadline: the kilograms went back to the seller.
    event TradeExpired(uint256 indexed tradeId);
    event TradeClockPaused(uint256 indexed tradeId, uint64 remaining, bytes32 pausedBy);
    event TradeClockResumed(uint256 indexed tradeId, uint64 dueAt, bytes32 resumedBy);
    /// @notice The order still crosses the other side after `maxMatches`
    /// meetings: `matchMore` carries on.
    event MatchingPaused(bytes32 indexed orderId);
    event OpeningPriceSet(bytes32 indexed productId, uint64 price, bytes32 setBy);
    event MaxMatchesSet(uint32 maxMatches);

    error ZeroDependency();
    error ZeroValue();
    error NotAuthorized(address account);
    error InvalidMaxMatches(uint32 maxMatches);
    error OrderExists(bytes32 orderId);
    error OrderNotOpen(bytes32 orderId);
    error NotYourOrder(bytes32 orderId);
    error NotYetExpired(bytes32 orderId, uint64 expiresAt);
    error NotABuyer(bytes32 participantId);
    error NotATrader(bytes32 participantId);
    error NotYourReceipt(bytes32 receiptId);
    error ProductPaused(bytes32 productId);
    error NotWholeUnits(uint256 quantity);
    error InvalidMinimum(uint256 minQuantity, uint256 quantity);
    error OffTick(uint64 price, uint64 tick);
    error NoReferencePrice(bytes32 productId);
    error OutsidePriceLimit(uint64 price, uint256 low, uint256 high);
    error InvalidExpiry(uint64 expiresAt);
    error ZeroTotal(uint256 quantity, uint64 price);
    error CrossesOwnOrder(bytes32 orderId);
    error AlreadyTraded(bytes32 productId);
    error TradeNotAwaitingPayment(uint256 tradeId);
    error PaymentOverdue(uint256 tradeId, uint64 dueAt);
    error PaymentNotYetDue(uint256 tradeId, uint64 dueAt);
    error ClockPaused(uint256 tradeId);
    error ClockNotPaused(uint256 tradeId);
    error PaymentRefAlreadyUsed(bytes32 refHash);
    error InvalidCommissionRate(uint16 commissionBps);
    error TradeNotPaid(uint256 tradeId);
    error SellerAlreadyPaid(uint256 tradeId);
    error NoPayoutToWeGro(uint256 tradeId);

    constructor(AccessRegistry registry_, WarehouseReceipt warehouse_, ProductRegistry products_)
        AccessGuarded(registry_)
    {
        if (address(warehouse_) == address(0) || address(products_) == address(0)) revert ZeroDependency();
        warehouse = warehouse_;
        products = products_;
    }

    // --- Settings ---

    /// @notice Link the loan book, which says who acts for a lender selling
    /// the crop it holds.
    function setLenderDesk(ILenderDesk desk) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (address(desk) == address(0)) revert ZeroValue();
        lenderDesk = desk;
        emit LenderDeskSet(address(desk));
    }

    /// @notice An admin sets the price a product's daily limit is measured
    /// from until it first trades: no order is taken before one is set.
    function setOpeningPrice(bytes32 productId, uint64 price) external onlyRole(Roles.ADMIN) {
        (, ProductRegistry.Terms memory terms) = products.getProduct(productId);
        if (price == 0 || price % terms.tick != 0) revert OffTick(price, terms.tick);
        Market storage m = _markets[productId];
        if (m.traded) revert AlreadyTraded(productId);
        m.lastPrice = price;
        emit OpeningPriceSet(productId, price, _callerId());
    }

    /// @notice The super admin sets WeGro's commission rate for trades paid
    /// from now on; each paid trade keeps the rate it was realized at.
    function setCommissionRate(uint16 bps) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (bps > MAX_COMMISSION_BPS) revert InvalidCommissionRate(bps);
        commissionBps = bps;
        emit CommissionRateSet(bps, _callerId());
    }

    /// @notice An admin sets how many waiting orders one transaction meets.
    function setMaxMatches(uint32 n) external onlyRole(Roles.ADMIN) {
        if (n == 0 || n > MAX_MATCHES_CAP) revert InvalidMaxMatches(n);
        maxMatches = n;
        emit MaxMatchesSet(n);
    }

    // --- Placing orders ---

    /// @notice A verified buyer offers to buy `quantity` kg of a product at up
    /// to `price`, until `expiresAt`; it then meets the asks it crosses. `hint` is a price already in the book at
    /// or better than `price` on this side, to start looking for its place from
    /// (0 or a stale one: the best). Returns whether matching paused.
    function placeBid(
        bytes32 orderId,
        bytes32 productId,
        uint256 quantity,
        uint64 price,
        uint64 expiresAt,
        uint64 hint
    ) external returns (bool more) {
        bytes32 me = registry.participantOf(msg.sender);
        if (!registry.isVerifiedAs(me, Roles.BUYER)) revert NotABuyer(me);
        (uint32 version, uint64 priceUnitSize) = _check(orderId, productId, quantity, price, expiresAt);
        _checkOwn(productId, me, Side.Bid, price);
        if (quantity * price / priceUnitSize == 0) revert ZeroTotal(quantity, price);
        _place(orderId, Order({
            productId: productId,
            owner: me,
            receiptId: bytes32(0),
            side: Side.Bid,
            status: Status.Open,
            termsVersion: version,
            price: price,
            placedAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            quantity: quantity,
            remaining: quantity,
            minQuantity: 0,
            unitSize: 0
        }), hint);
        return _match(orderId);
    }

    /// @notice The holder of a receipt, a verified buyer or seller (or, for a
    /// lender's receipt, who acts for the lender), offers to sell `quantity` kg of it at no less than `price`, and no less than
    /// `minQuantity` kg to any one buyer (when less than that is left, a buyer
    /// may take all of it), until `expiresAt`, no later than the receipt's
    /// term. The kilograms are locked on the receipt; it then meets the bids it
    /// crosses. `hint` as for a bid. Returns whether matching paused.
    function placeAsk(
        bytes32 orderId,
        bytes32 receiptId,
        uint256 quantity,
        uint256 minQuantity,
        uint64 price,
        uint64 expiresAt,
        uint64 hint
    ) external returns (bool more) {
        WarehouseReceipt.Receipt memory r = warehouse.getReceipt(receiptId);
        bytes32 me = registry.participantOf(msg.sender);
        if (_actsForLender(r.owner)) {
            // The order is the lender's: it is the seller of what fills.
            me = r.owner;
        } else {
            if (!_isTrader(me)) revert NotATrader(me);
            if (r.owner != me) revert NotYourReceipt(receiptId);
        }
        (uint32 version,) = _check(orderId, r.productId, quantity, price, expiresAt);
        uint256 unitSize = warehouse.unitSizeOf(receiptId);
        if (quantity % unitSize != 0) revert NotWholeUnits(quantity);
        if (minQuantity == 0 || minQuantity % unitSize != 0 || minQuantity > quantity) {
            revert InvalidMinimum(minQuantity, quantity);
        }
        if (expiresAt > r.expiresAt) revert InvalidExpiry(expiresAt);
        _checkOwn(r.productId, me, Side.Ask, price);
        // Issued, within its term, and that many kg not held already.
        warehouse.lockUnits(receiptId, quantity);
        _place(orderId, Order({
            productId: r.productId,
            owner: me,
            receiptId: receiptId,
            side: Side.Ask,
            status: Status.Open,
            termsVersion: version,
            price: price,
            placedAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            quantity: quantity,
            remaining: quantity,
            minQuantity: minQuantity,
            unitSize: unitSize
        }), hint);
        return _match(orderId);
    }

    /// @notice Anyone carries on matching an open order that paused. An order
    /// past its end is ended instead. Returns whether it paused again.
    function matchMore(bytes32 orderId) external returns (bool more) {
        Order storage o = _open(orderId);
        if (block.timestamp >= o.expiresAt) {
            _expire(orderId, o);
            return false;
        }
        return _match(orderId);
    }

    // --- Ending orders ---

    /// @notice The owner cancels an open order: what is left is unlocked.
    function cancelOrder(bytes32 orderId) external {
        Order storage o = _open(orderId);
        if (registry.participantOf(msg.sender) != o.owner && !_actsForLender(o.owner)) revert NotYourOrder(orderId);
        _close(orderId, o, Status.Cancelled);
        emit OrderCancelled(orderId, o.owner, o.remaining);
    }

    /// @notice Anyone ends an open order past its end: what is left is unlocked.
    function expireOrder(bytes32 orderId) external {
        Order storage o = _open(orderId);
        if (block.timestamp < o.expiresAt) revert NotYetExpired(orderId, o.expiresAt);
        _expire(orderId, o);
    }

    // --- Paying for trades ---

    /// @notice Accounts confirms the buyer paid for a trade: the kilograms
    /// split off the seller's receipt into a new receipt for the buyer, and the
    /// trade's price becomes the product's last. Before the deadline, or
    /// whatever the time while the clock is paused.
    function confirmPayment(uint256 tradeId, bytes32 paymentRefHash) external onlyRole(Roles.ACCOUNTS) {
        Trade storage t = _awaiting(tradeId);
        if (pausedRemaining[tradeId] == 0 && block.timestamp >= t.dueAt) revert PaymentOverdue(tradeId, t.dueAt);
        if (paymentRefHash == bytes32(0)) revert ZeroValue();
        if (paymentRefUsed[paymentRefHash]) revert PaymentRefAlreadyUsed(paymentRefHash);
        paymentRefUsed[paymentRefHash] = true;
        delete pausedRemaining[tradeId];
        t.status = TradeStatus.Paid;
        t.paymentRefHash = paymentRefHash;
        t.newReceiptId = warehouse.transferLocked(t.receiptId, t.quantity, t.buyer);
        // WeGro selling its own crop takes no commission from itself.
        uint16 bps = t.seller == WEGRO ? 0 : commissionBps;
        tradeCommissionBps[tradeId] = bps;
        _recordPrice(t.productId, t.price);
        emit TradePaid(tradeId, t.newReceiptId, paymentRefHash, bps, _callerId());
    }

    /// @notice Accounts paid a paid trade's seller (outside the ledger), once:
    /// the reference is used once, the amount kept only in the fingerprint.
    function recordPayout(uint256 tradeId, bytes32 refHash, bytes32 payout) external onlyRole(Roles.ACCOUNTS) {
        if (_trades[tradeId].status != TradeStatus.Paid) revert TradeNotPaid(tradeId);
        if (_trades[tradeId].seller == WEGRO) revert NoPayoutToWeGro(tradeId);
        if (payoutHash[tradeId] != bytes32(0)) revert SellerAlreadyPaid(tradeId);
        if (refHash == bytes32(0) || payout == bytes32(0)) revert ZeroValue();
        if (paymentRefUsed[refHash]) revert PaymentRefAlreadyUsed(refHash);
        paymentRefUsed[refHash] = true;
        payoutHash[tradeId] = payout;
        emit SellerPaid(tradeId, payout, refHash, _callerId());
    }

    /// @notice The buyer, for their own trade, or Accounts stops the clock
    /// while a payment is under review.
    function pausePaymentClock(uint256 tradeId) external {
        Trade storage t = _awaiting(tradeId);
        bytes32 me = _callerId();
        if (me != t.buyer && !_hasRole(Roles.ACCOUNTS)) revert NotAuthorized(msg.sender);
        if (pausedRemaining[tradeId] != 0) revert ClockPaused(tradeId);
        if (block.timestamp >= t.dueAt) revert PaymentOverdue(tradeId, t.dueAt);
        uint64 remaining = t.dueAt - uint64(block.timestamp);
        pausedRemaining[tradeId] = remaining;
        emit TradeClockPaused(tradeId, remaining, me);
    }

    /// @notice Accounts restarts the clock once no payment is under review:
    /// the deadline moves on by the time it was stopped.
    function resumePaymentClock(uint256 tradeId) external onlyRole(Roles.ACCOUNTS) {
        Trade storage t = _awaiting(tradeId);
        uint64 remaining = pausedRemaining[tradeId];
        if (remaining == 0) revert ClockNotPaused(tradeId);
        delete pausedRemaining[tradeId];
        t.dueAt = uint64(block.timestamp) + remaining;
        emit TradeClockResumed(tradeId, t.dueAt, _callerId());
    }

    /// @notice Anyone ends a trade left unpaid past its deadline, its clock
    /// running: the kilograms go back to the seller's receipt, free to sell.
    function expireTrade(uint256 tradeId) external {
        Trade storage t = _awaiting(tradeId);
        if (pausedRemaining[tradeId] != 0) revert ClockPaused(tradeId);
        if (block.timestamp < t.dueAt) revert PaymentNotYetDue(tradeId, t.dueAt);
        t.status = TradeStatus.Expired;
        warehouse.unlockUnits(t.receiptId, t.quantity);
        emit TradeExpired(tradeId);
    }

    // --- Views ---

    function getTrade(uint256 tradeId) external view returns (Trade memory) {
        return _trades[tradeId];
    }

    function getOrder(bytes32 orderId) external view returns (Order memory) {
        return _orders[orderId];
    }

    function getMarket(bytes32 productId) external view returns (Market memory) {
        return _markets[productId];
    }

    /// @notice The best price on one side of a product's book; 0 when empty.
    function bestPrice(bytes32 productId, Side side) external view returns (uint64) {
        return _books[productId][side].best;
    }

    function getLevel(bytes32 productId, Side side, uint64 price) external view returns (Level memory) {
        return _books[productId][side].levels[price];
    }

    /// @notice The orders waiting at one price, oldest first.
    function ordersAt(bytes32 productId, Side side, uint64 price) external view returns (bytes32[] memory ids) {
        Level storage l = _books[productId][side].levels[price];
        ids = new bytes32[](l.orders);
        bytes32 id = l.head;
        for (uint256 i = 0; i < ids.length; ++i) {
            ids[i] = id;
            id = _next[id];
        }
    }

    /// @notice A trader's open orders on one side of a product's book.
    function openOrdersOf(bytes32 productId, bytes32 owner, Side side) external view returns (bytes32[] memory) {
        return _own[productId][owner][side];
    }

    /// @notice Up to `maxLevels` prices on one side, best first, with the kg
    /// waiting at each. Never who.
    function depth(bytes32 productId, Side side, uint256 maxLevels)
        external
        view
        returns (uint64[] memory prices, uint256[] memory quantities)
    {
        Book storage book = _books[productId][side];
        uint256 n = 0;
        for (uint64 p = book.best; p != 0 && n < maxLevels; p = book.levels[p].worse) ++n;
        prices = new uint64[](n);
        quantities = new uint256[](n);
        uint64 price = book.best;
        for (uint256 i = 0; i < n; ++i) {
            prices[i] = price;
            quantities[i] = book.levels[price].quantity;
            price = book.levels[price].worse;
        }
    }

    /// @notice The price today's limit is measured from: the last trade's
    /// price before today (Dhaka time), or the opening price before any trade;
    /// 0 when none is set.
    function referencePrice(bytes32 productId) public view returns (uint64) {
        Market storage m = _markets[productId];
        return m.lastDay == _today() ? m.previousClose : m.lastPrice;
    }

    // --- Matching ---

    /// @dev The order meets the other side's waiting orders it crosses, best
    /// price first and oldest first at each price, at most `maxMatches` of
    /// them. Returns true when it paused with more to meet.
    function _match(bytes32 takerId) private returns (bool more) {
        Order storage t = _orders[takerId];
        if (!_verified(t)) {
            _stop(takerId, t, StopReason.OwnerNotVerified);
            return false;
        }
        Book storage other = _books[t.productId][t.side == Side.Bid ? Side.Ask : Side.Bid];
        uint64 unit = _priceUnit(t.productId);
        uint256 steps = 0;
        uint64 price = other.best;
        while (price != 0 && t.status == Status.Open && _crosses(t.side, t.price, price)) {
            uint64 worse = other.levels[price].worse;
            bytes32 id = other.levels[price].head;
            while (id != bytes32(0) && t.status == Status.Open) {
                if (steps == maxMatches) {
                    emit MatchingPaused(takerId);
                    return true;
                }
                ++steps;
                bytes32 next = _next[id];
                _meet(takerId, id, unit);
                id = next;
            }
            price = worse;
        }
        return false;
    }

    /// @dev One waiting order met: ended if past its end or its owner was
    /// revoked; passed over if the ask's minimum can't be met; else traded.
    function _meet(bytes32 takerId, bytes32 makerId, uint64 unit) private {
        Order storage m = _orders[makerId];
        if (block.timestamp >= m.expiresAt) return _expire(makerId, m);
        if (!_verified(m)) return _stop(makerId, m, StopReason.OwnerNotVerified);
        Order storage t = _orders[takerId];
        (bytes32 bidId, bytes32 askId) = t.side == Side.Bid ? (takerId, makerId) : (makerId, takerId);
        Order storage ask = _orders[askId];
        uint256 quantity = t.remaining < m.remaining ? t.remaining : m.remaining;
        // Whole units of the seller's receipt, never more than the buyer asked.
        quantity -= quantity % ask.unitSize;
        if (quantity == 0) return;
        // At least the seller's minimum, or all the ask has left.
        if (quantity < ask.minQuantity && quantity != ask.remaining) return;
        _trade(bidId, askId, quantity, m.price, quantity * m.price / unit);
    }

    /// @dev One trade of `quantity` kg at `price` (worth `total`), waiting
    /// for the buyer's payment: the kilograms stay held on the ask's receipt.
    function _trade(bytes32 bidId, bytes32 askId, uint256 quantity, uint64 price, uint256 total) private {
        Order storage bid = _orders[bidId];
        Order storage ask = _orders[askId];
        uint256 tradeId = ++tradeCount;
        uint64 dueAt = uint64(block.timestamp) + PAYMENT_PERIOD;
        _trades[tradeId] = Trade({
            productId: bid.productId,
            buyer: bid.owner,
            seller: ask.owner,
            receiptId: ask.receiptId,
            newReceiptId: bytes32(0),
            paymentRefHash: bytes32(0),
            status: TradeStatus.AwaitingPayment,
            price: price,
            tradedAt: uint64(block.timestamp),
            dueAt: dueAt,
            quantity: quantity,
            total: total
        });
        emit Traded(
            tradeId, bid.productId, bidId, askId, bid.owner, ask.owner, ask.receiptId, quantity, price, total, dueAt
        );
        _fill(bidId, bid, quantity);
        _fill(askId, ask, quantity);
    }

    /// @dev Takes `quantity` off an order; at 0 it is filled and leaves the
    /// book.
    function _fill(bytes32 orderId, Order storage o, uint256 quantity) private {
        o.remaining -= quantity;
        _books[o.productId][o.side].levels[o.price].quantity -= quantity;
        if (o.remaining == 0) {
            _close(orderId, o, Status.Filled);
            emit OrderFilled(orderId, o.owner);
        }
    }

    /// @dev The trade's price becomes the product's last; on a new day, the
    /// last price before it becomes the previous close.
    function _recordPrice(bytes32 productId, uint64 price) private {
        Market storage m = _markets[productId];
        uint32 today = _today();
        if (m.lastDay != today) {
            m.previousClose = m.lastPrice;
            m.lastDay = today;
        }
        m.lastPrice = price;
        m.traded = true;
    }

    // --- Internals ---

    /// @dev What every order must meet: a new id, some kg, an active
    /// product, a price on its tick and within today's limit, and an end
    /// ahead but at most MAX_ORDER_TERM away. Returns the terms' version and
    /// price unit.
    function _check(bytes32 orderId, bytes32 productId, uint256 quantity, uint64 price, uint64 expiresAt)
        private
        view
        returns (uint32 version, uint64 priceUnitSize)
    {
        if (orderId == bytes32(0)) revert ZeroValue();
        if (_orders[orderId].status != Status.None) revert OrderExists(orderId);
        if (quantity == 0) revert NotWholeUnits(quantity);
        (ProductRegistry.Product memory product, ProductRegistry.Terms memory terms) = products.getProduct(productId);
        if (!terms.active) revert ProductPaused(productId);
        if (price == 0 || price % terms.tick != 0) revert OffTick(price, terms.tick);
        uint256 ref = referencePrice(productId);
        if (ref == 0) revert NoReferencePrice(productId);
        uint256 band = ref * terms.priceLimitBps / BPS;
        if (price < ref - band || price > ref + band) revert OutsidePriceLimit(price, ref - band, ref + band);
        if (expiresAt <= block.timestamp || expiresAt > block.timestamp + MAX_ORDER_TERM) {
            revert InvalidExpiry(expiresAt);
        }
        return (product.version, terms.priceUnitSize);
    }

    /// @dev Refuses an order that would cross one of the trader's own open
    /// orders (not past its end) on the other side.
    function _checkOwn(bytes32 productId, bytes32 owner, Side side, uint64 price) private view {
        bytes32[] storage theirs = _own[productId][owner][side == Side.Bid ? Side.Ask : Side.Bid];
        for (uint256 i = 0; i < theirs.length; ++i) {
            Order storage o = _orders[theirs[i]];
            if (block.timestamp < o.expiresAt && _crosses(side, price, o.price)) revert CrossesOwnOrder(theirs[i]);
        }
    }

    function _place(bytes32 orderId, Order memory o, uint64 hint) private {
        _orders[orderId] = o;
        _enqueue(orderId, o, hint);
        emit OrderPlaced(
            orderId, o.productId, o.owner, o.side, o.price, o.quantity, o.minQuantity, o.receiptId, o.expiresAt
        );
    }

    function _expire(bytes32 orderId, Order storage o) private {
        _close(orderId, o, Status.Expired);
        emit OrderExpired(orderId, o.owner, o.remaining);
    }

    function _stop(bytes32 orderId, Order storage o, StopReason reason) private {
        _close(orderId, o, Status.Stopped);
        emit OrderStopped(orderId, o.owner, o.remaining, reason);
    }

    /// @dev Takes an open order out of the book and unlocks an ask's
    /// remaining kg on its receipt.
    function _close(bytes32 orderId, Order storage o, Status status) private {
        _dequeue(orderId, o);
        o.status = status;
        if (o.side == Side.Ask && o.remaining != 0) warehouse.unlockUnits(o.receiptId, o.remaining);
    }

    /// @dev Adds the order at the back of its price level, making the level
    /// (in price order) if it is new, and to its owner's open orders.
    function _enqueue(bytes32 orderId, Order memory o, uint64 hint) private {
        Book storage book = _books[o.productId][o.side];
        Level storage level = book.levels[o.price];
        if (level.orders == 0) _insertLevel(book, o.side, o.price, hint);
        if (level.tail == bytes32(0)) {
            level.head = orderId;
        } else {
            _next[level.tail] = orderId;
            _prev[orderId] = level.tail;
        }
        level.tail = orderId;
        level.quantity += o.remaining;
        level.orders += 1;
        bytes32[] storage mine = _own[o.productId][o.owner][o.side];
        mine.push(orderId);
        _ownIndex[orderId] = mine.length;
    }

    /// @dev Takes the order out of its price level, the level out of the book
    /// once empty, and the order out of its owner's open orders.
    function _dequeue(bytes32 orderId, Order storage o) private {
        Book storage book = _books[o.productId][o.side];
        Level storage level = book.levels[o.price];
        bytes32 before = _prev[orderId];
        bytes32 after_ = _next[orderId];
        if (before == bytes32(0)) level.head = after_;
        else _next[before] = after_;
        if (after_ == bytes32(0)) level.tail = before;
        else _prev[after_] = before;
        delete _prev[orderId];
        delete _next[orderId];
        level.quantity -= o.remaining;
        level.orders -= 1;
        if (level.orders == 0) _removeLevel(book, o.price);

        bytes32[] storage mine = _own[o.productId][o.owner][o.side];
        uint256 index = _ownIndex[orderId] - 1;
        bytes32 last = mine[mine.length - 1];
        mine[index] = last;
        _ownIndex[last] = index + 1;
        mine.pop();
        delete _ownIndex[orderId];
    }

    /// @dev Links a new price into the side's sorted list, looking from
    /// `hint` when it is a level at or better than `price`, else from the best.
    function _insertLevel(Book storage book, Side side, uint64 price, uint64 hint) private {
        Level storage level = book.levels[price];
        uint64 best = book.best;
        if (best == 0 || _better(side, price, best)) {
            level.worse = best;
            if (best != 0) book.levels[best].better = price;
            book.best = price;
            return;
        }
        uint64 at = (hint != 0 && book.levels[hint].orders != 0 && _better(side, hint, price)) ? hint : best;
        uint64 worse = book.levels[at].worse;
        while (worse != 0 && _better(side, worse, price)) {
            at = worse;
            worse = book.levels[at].worse;
        }
        level.better = at;
        level.worse = worse;
        book.levels[at].worse = price;
        if (worse != 0) book.levels[worse].better = price;
    }

    function _removeLevel(Book storage book, uint64 price) private {
        Level storage level = book.levels[price];
        uint64 better = level.better;
        uint64 worse = level.worse;
        if (better == 0) book.best = worse;
        else book.levels[better].worse = worse;
        if (worse != 0) book.levels[worse].better = better;
        delete book.levels[price];
    }

    /// @dev Whether `a` is a better price than `b` on this side: higher for a
    /// bid, lower for an ask.
    function _better(Side side, uint64 a, uint64 b) private pure returns (bool) {
        return side == Side.Bid ? a > b : a < b;
    }

    /// @dev Whether an order on `side` at `price` would trade with a waiting
    /// order on the other side at `other`.
    function _crosses(Side side, uint64 price, uint64 other) private pure returns (bool) {
        return side == Side.Bid ? other <= price : other >= price;
    }

    /// @dev The owner may still trade: a verified buyer for a bid, a verified
    /// buyer or seller (or a lender, selling its own crop) for an ask.
    function _verified(Order storage o) private view returns (bool) {
        if (o.side == Side.Bid) return registry.isVerifiedAs(o.owner, Roles.BUYER);
        return _isTrader(o.owner) || (address(lenderDesk) != address(0) && lenderDesk.isLender(o.owner));
    }

    /// @dev The caller acts for `owner` as a lender: WeGro or a partner bank.
    function _actsForLender(bytes32 owner) private view returns (bool) {
        return address(lenderDesk) != address(0) && lenderDesk.actsFor(owner, msg.sender);
    }

    function _isTrader(bytes32 id) private view returns (bool) {
        return registry.isVerifiedAs(id, Roles.BUYER) || registry.isVerifiedAs(id, Roles.SELLER);
    }

    /// @dev The product's price unit under its current terms.
    function _priceUnit(bytes32 productId) private view returns (uint64) {
        (, ProductRegistry.Terms memory terms) = products.getProduct(productId);
        return terms.priceUnitSize;
    }

    /// @dev Today's number, on Dhaka time.
    function _today() private view returns (uint32) {
        return uint32((block.timestamp + DAY_OFFSET) / 1 days);
    }

    function _awaiting(uint256 tradeId) private view returns (Trade storage t) {
        t = _trades[tradeId];
        if (t.status != TradeStatus.AwaitingPayment) revert TradeNotAwaitingPayment(tradeId);
    }

    function _open(bytes32 orderId) private view returns (Order storage o) {
        o = _orders[orderId];
        if (o.status != Status.Open) revert OrderNotOpen(orderId);
    }
}
