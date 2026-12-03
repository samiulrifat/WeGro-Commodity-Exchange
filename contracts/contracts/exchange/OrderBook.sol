// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";
import {CashLedger} from "../cash/CashLedger.sol";
import {ProductRegistry} from "../catalog/ProductRegistry.sol";
import {WarehouseReceipt} from "../warehouse/WarehouseReceipt.sol";

/// @title OrderBook
/// @notice The exchange's order book: one per standard product, bids to buy
/// and asks to sell, limit orders only. A bid locks its money plus the buyer's
/// fee in CashLedger; an ask locks kilograms of the seller's receipt in
/// WarehouseReceipt and names the least the seller sells to any one buyer.
/// Quantities are in kg, whole units of 100 kg; prices in poisha per the
/// product's price unit, on its tick, within its daily price limit of the
/// reference price; each order ends on a date its owner chose, at most 30 days
/// ahead (an ask's no later than its receipt's term). Cancelling or ending an
/// order unlocks what is left. Orders at one price wait in the order they came.
///
/// A new order meets the other side at once, best price first and, at one
/// price, the order that came first; it trades at the waiting order's price,
/// as much as both have, and the rest waits in the book. Each trade settles in
/// the same transaction: the buyer's money, less nothing, goes to the seller
/// less the seller's fee; both fees go to the exchange; the kilograms split
/// off the seller's receipt into a new receipt held by the buyer, one per
/// seller's receipt. A trader's orders never meet each other: an order that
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
        ShortOfMoney, // a bid could not pay a trade's fee, even from available money
        OwnerNotVerified // the owner's access was revoked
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
        uint256 locked; // a bid's money still held, fee included; zero for an ask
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

    /// @notice What a trade costs and pays.
    struct Money {
        uint256 total; // kg at the price
        uint256 buyerFee;
        uint256 sellerFee; // never more than the total
        uint256 fromLocked; // what the buyer pays out of the bid's money...
        uint256 fromAvailable; // ...and, when that falls short, out of available money
    }

    /// @notice Orders are in whole warehouse units of 100 kg.
    uint256 public constant UNIT_SIZE = 100;
    /// @notice The furthest an order's end may be.
    uint64 public constant MAX_ORDER_TERM = 30 days;
    uint256 public constant MAX_FEE_SLABS = 20;
    uint32 public constant MAX_MATCHES_CAP = 100;
    /// @notice Days run on Dhaka time (UTC+6).
    uint256 private constant DAY_OFFSET = 6 hours;
    uint256 private constant BPS = 10_000;

    CashLedger public immutable cash;
    WarehouseReceipt public immutable warehouse;
    ProductRegistry public immutable products;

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

    /// @notice Fee slabs: a trade's total up to caps[i] pays fees[i] on each
    /// side; above the last cap, the last fee.
    uint256[] private _feeCaps;
    uint256[] private _feeAmounts;

    event OrderPlaced(
        bytes32 indexed orderId,
        bytes32 indexed productId,
        bytes32 indexed owner,
        Side side,
        uint64 price,
        uint256 quantity,
        uint256 minQuantity,
        bytes32 receiptId,
        uint64 expiresAt,
        uint256 locked
    );
    /// @notice What was left is unlocked: a bid's money (`refund`), or an
    /// ask's `remaining` kg on its receipt (`refund` 0).
    event OrderCancelled(bytes32 indexed orderId, bytes32 indexed owner, uint256 remaining, uint256 refund);
    event OrderExpired(bytes32 indexed orderId, bytes32 indexed owner, uint256 remaining, uint256 refund);
    event OrderStopped(
        bytes32 indexed orderId, bytes32 indexed owner, uint256 remaining, uint256 refund, StopReason reason
    );
    /// @notice All of it traded; a bid's money not spent is unlocked (`refund`).
    event OrderFilled(bytes32 indexed orderId, bytes32 indexed owner, uint256 refund);
    /// @notice One trade, settled. `newReceiptId` is the buyer's receipt for it.
    event Traded(
        uint256 indexed tradeId,
        bytes32 indexed productId,
        bytes32 bidId,
        bytes32 askId,
        bytes32 buyer,
        bytes32 seller,
        bytes32 receiptId,
        bytes32 newReceiptId,
        uint256 quantity,
        uint64 price,
        uint256 total,
        uint256 buyerFee,
        uint256 sellerFee
    );
    /// @notice The order still crosses the other side after `maxMatches`
    /// meetings: `matchMore` carries on.
    event MatchingPaused(bytes32 indexed orderId);
    event OpeningPriceSet(bytes32 indexed productId, uint64 price, bytes32 setBy);
    event MaxMatchesSet(uint32 maxMatches);
    event FeeSlabsSet(uint256[] caps, uint256[] fees);

    error ZeroDependency();
    error ZeroValue();
    error NotAuthorized(address account);
    error BadFeeSlabs();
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

    constructor(AccessRegistry registry_, CashLedger cash_, WarehouseReceipt warehouse_, ProductRegistry products_)
        AccessGuarded(registry_)
    {
        if (address(cash_) == address(0) || address(warehouse_) == address(0) || address(products_) == address(0)) {
            revert ZeroDependency();
        }
        cash = cash_;
        warehouse = warehouse_;
        products = products_;
        // The agreed starting slabs, per side (poisha), as on the marketplace:
        // up to Tk 5,000 pays Tk 20; to 25,000, Tk 75; to 1,00,000, Tk 250; to
        // 5,00,000, Tk 750; above, Tk 1,500.
        uint256[] memory caps = new uint256[](4);
        caps[0] = 5_000_00;
        caps[1] = 25_000_00;
        caps[2] = 100_000_00;
        caps[3] = 500_000_00;
        uint256[] memory fees = new uint256[](5);
        fees[0] = 20_00;
        fees[1] = 75_00;
        fees[2] = 250_00;
        fees[3] = 750_00;
        fees[4] = 1_500_00;
        _setFeeSlabs(caps, fees);
    }

    // --- Settings ---

    /// @notice The super admin sets the fee slabs; each trade pays the fees of
    /// when it happens.
    function setFeeSlabs(uint256[] calldata caps, uint256[] calldata fees) external {
        if (!_isSuperAdmin()) revert NotAuthorized(msg.sender);
        _setFeeSlabs(caps, fees);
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

    /// @notice An admin sets how many waiting orders one transaction meets.
    function setMaxMatches(uint32 n) external onlyRole(Roles.ADMIN) {
        if (n == 0 || n > MAX_MATCHES_CAP) revert InvalidMaxMatches(n);
        maxMatches = n;
        emit MaxMatchesSet(n);
    }

    // --- Placing orders ---

    /// @notice A verified buyer offers to buy `quantity` kg of a product at up
    /// to `price`, until `expiresAt`. The money for it at that price, plus the
    /// buyer's fee on that total, is locked from their available balance; it
    /// then meets the asks it crosses. `hint` is a price already in the book at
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
        uint256 total = quantity * price / priceUnitSize;
        if (total == 0) revert ZeroTotal(quantity, price);
        uint256 locked = total + feeFor(total);
        cash.lockFunds(me, locked, orderId);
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
            locked: locked
        }), hint);
        return _match(orderId);
    }

    /// @notice The holder of a receipt, a verified buyer or seller, offers to
    /// sell `quantity` kg of it at no less than `price`, and no less than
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
        bytes32 me = registry.participantOf(msg.sender);
        if (!_isTrader(me)) revert NotATrader(me);
        WarehouseReceipt.Receipt memory r = warehouse.getReceipt(receiptId);
        if (r.owner != me) revert NotYourReceipt(receiptId);
        (uint32 version,) = _check(orderId, r.productId, quantity, price, expiresAt);
        if (minQuantity == 0 || minQuantity % UNIT_SIZE != 0 || minQuantity > quantity) {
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
            locked: 0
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
        if (registry.participantOf(msg.sender) != o.owner) revert NotYourOrder(orderId);
        uint256 refund = _close(orderId, o, Status.Cancelled);
        emit OrderCancelled(orderId, o.owner, o.remaining, refund);
    }

    /// @notice Anyone ends an open order past its end: what is left is unlocked.
    function expireOrder(bytes32 orderId) external {
        Order storage o = _open(orderId);
        if (block.timestamp < o.expiresAt) revert NotYetExpired(orderId, o.expiresAt);
        _expire(orderId, o);
    }

    // --- Views ---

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

    /// @notice What a bid of `quantity` kg at `price` locks: its total and the
    /// buyer's fee on it (at today's slabs).
    function bidCost(bytes32 productId, uint256 quantity, uint64 price)
        external
        view
        returns (uint256 total, uint256 fee)
    {
        total = quantity * price / _priceUnit(productId);
        fee = feeFor(total);
    }

    /// @notice The fee one side pays on a trade of this total.
    function feeFor(uint256 total) public view returns (uint256) {
        uint256 n = _feeCaps.length;
        for (uint256 i = 0; i < n; ++i) {
            if (total <= _feeCaps[i]) return _feeAmounts[i];
        }
        return _feeAmounts[n];
    }

    function getFeeSlabs() external view returns (uint256[] memory caps, uint256[] memory fees) {
        return (_feeCaps, _feeAmounts);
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
        // At least the seller's minimum, or all the ask has left.
        if (quantity < ask.minQuantity && quantity != ask.remaining) return;
        Order storage bid = _orders[bidId];
        if (!_trade(bidId, bid, askId, ask, quantity, m.price, unit)) {
            _stop(bidId, bid, StopReason.ShortOfMoney);
        }
    }

    /// @dev Settles one trade at `price`, or returns false when the buyer
    /// can't pay its fee even from their available money.
    function _trade(
        bytes32 bidId,
        Order storage bid,
        bytes32 askId,
        Order storage ask,
        uint256 quantity,
        uint64 price,
        uint64 unit
    ) private returns (bool) {
        Money memory money = _money(bid, quantity, price, unit);
        if (money.fromAvailable > cash.balanceOf(bid.owner).available) return false;
        bid.locked -= money.fromLocked;
        uint256 tradeId = ++tradeCount;
        cash.settleTrade(
            bytes32(tradeId),
            bid.owner,
            ask.owner,
            money.fromLocked,
            money.fromAvailable,
            money.total - money.sellerFee,
            money.buyerFee + money.sellerFee
        );
        bytes32 newReceiptId = warehouse.transferLocked(ask.receiptId, quantity, bid.owner);
        _recordPrice(bid.productId, price);
        emit Traded(
            tradeId,
            bid.productId,
            bidId,
            askId,
            bid.owner,
            ask.owner,
            ask.receiptId,
            newReceiptId,
            quantity,
            price,
            money.total,
            money.buyerFee,
            money.sellerFee
        );
        _fill(bidId, bid, quantity);
        _fill(askId, ask, quantity);
        return true;
    }

    /// @dev What a trade of `quantity` kg at `price` costs the buyer and pays
    /// the seller: the fee by slab on each side, the seller's never more than
    /// the total; paid from the bid's money first.
    function _money(Order storage bid, uint256 quantity, uint64 price, uint64 unit)
        private
        view
        returns (Money memory m)
    {
        m.total = quantity * price / unit;
        m.buyerFee = feeFor(m.total);
        m.sellerFee = m.buyerFee < m.total ? m.buyerFee : m.total;
        uint256 pay = m.total + m.buyerFee;
        m.fromLocked = pay < bid.locked ? pay : bid.locked;
        m.fromAvailable = pay - m.fromLocked;
    }

    /// @dev Takes `quantity` off an order; at 0 it is filled and leaves the
    /// book, a bid's unspent money unlocked.
    function _fill(bytes32 orderId, Order storage o, uint256 quantity) private {
        o.remaining -= quantity;
        _books[o.productId][o.side].levels[o.price].quantity -= quantity;
        if (o.remaining == 0) {
            uint256 refund = _close(orderId, o, Status.Filled);
            emit OrderFilled(orderId, o.owner, refund);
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

    /// @dev What every order must meet: a new id, whole units, an active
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
        if (quantity == 0 || quantity % UNIT_SIZE != 0) revert NotWholeUnits(quantity);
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
            orderId, o.productId, o.owner, o.side, o.price, o.quantity, o.minQuantity, o.receiptId, o.expiresAt, o.locked
        );
    }

    function _expire(bytes32 orderId, Order storage o) private {
        uint256 refund = _close(orderId, o, Status.Expired);
        emit OrderExpired(orderId, o.owner, o.remaining, refund);
    }

    function _stop(bytes32 orderId, Order storage o, StopReason reason) private {
        uint256 refund = _close(orderId, o, Status.Stopped);
        emit OrderStopped(orderId, o.owner, o.remaining, refund, reason);
    }

    /// @dev Takes an open order out of the book and unlocks what it still
    /// holds: a bid's money, which it returns, or an ask's remaining kg.
    function _close(bytes32 orderId, Order storage o, Status status) private returns (uint256 refund) {
        _dequeue(orderId, o);
        o.status = status;
        if (o.side == Side.Bid) {
            refund = o.locked;
            o.locked = 0;
            if (refund != 0) cash.unlockFunds(o.owner, refund, orderId);
        } else if (o.remaining != 0) {
            warehouse.unlockUnits(o.receiptId, o.remaining);
        }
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
    /// buyer or seller for an ask.
    function _verified(Order storage o) private view returns (bool) {
        return o.side == Side.Bid ? registry.isVerifiedAs(o.owner, Roles.BUYER) : _isTrader(o.owner);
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

    function _open(bytes32 orderId) private view returns (Order storage o) {
        o = _orders[orderId];
        if (o.status != Status.Open) revert OrderNotOpen(orderId);
    }

    function _setFeeSlabs(uint256[] memory caps, uint256[] memory fees) private {
        if (fees.length != caps.length + 1 || fees.length > MAX_FEE_SLABS) revert BadFeeSlabs();
        if (caps.length > 0 && caps[0] == 0) revert BadFeeSlabs();
        for (uint256 i = 1; i < caps.length; ++i) {
            if (caps[i] <= caps[i - 1]) revert BadFeeSlabs();
        }
        _feeCaps = caps;
        _feeAmounts = fees;
        emit FeeSlabsSet(caps, fees);
    }
}
