// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";
import {WarehouseReceipt} from "../warehouse/WarehouseReceipt.sol";

/// @title TradeLedger
/// @notice The platform marketplace: listings, offers, buyer payment, delivery and
/// the seller's payout. Every listing is a seller's (Seller role), who decides its
/// offers: their warehouse receipt, live at once, or produce of their own, which
/// waits for an admin's approval and is handed over by the seller.
/// Buyers offer their own quantity and unit price. An approved offer is a deal that
/// reserves its quantity until a payment deadline (`dealTtl` after approval); an
/// unpaid deal past it can be expired by anyone, returning its quantity. A deal's
/// clock stops while a payment proof is reviewed (`pauseDeal`, `resumeDeal`). Per
/// deal, Accounts confirms the buyer paid before the deadline or on hold (hash only;
/// a receipt splits off to the buyer), then the buyer and the handler (the receipt's
/// warehouse site, or the external seller) each confirm delivery. Accounts then pays
/// the seller the deal amount less the seller fee. A listing whose whole quantity is
/// paid for closes as SoldOut. Every approved deal carries a fixed platform fee on
/// each side, by its total (slabs set by the super admin). Amounts are in poisha.
contract TradeLedger is AccessGuarded {
    enum ListingStatus {
        None,
        Open,
        Cancelled,
        SoldOut, // every unit paid for
        Pending, // an external seller's listing, waiting for an admin
        Rejected // an external seller's listing an admin turned down
    }

    enum OfferStatus {
        None,
        Pending,
        Withdrawn,
        Rejected,
        Approved, // a deal: quantity reserved, awaiting payment
        Cancelled, // an approved deal the buyer never paid
        Paid,
        Delivered,
        Expired, // an approved deal left unpaid past its deadline
        SellerPaid // the seller was paid after delivery
    }

    struct Listing {
        bytes32 receiptId; // 0 = a seller's own produce, outside a warehouse
        bytes32 seller; // the receipt's owner, or the seller of their own produce
        bytes32 produceCode;
        uint256 quantity; // listed in total
        uint256 available; // not yet reserved by an approved offer
        uint256 askingUnitPrice;
        uint32 unpaidDeals;
        ListingStatus status;
        uint64 createdAt;
        bytes32 detailsHash; // external listing: its description, district and photos; else 0
    }

    struct Offer {
        uint256 listingId;
        bytes32 buyerId;
        uint256 quantity;
        uint256 unitPrice;
        OfferStatus status;
        uint64 madeAt;
        uint64 paymentDueAt; // set on approval; payment must be confirmed before it
        bytes32 paymentRefHash;
        bytes32 receiptPartId; // receipt split off to the buyer on payment
        uint256 buyerFee; // fixed on approval, by the deal total
        uint256 sellerFee; // fixed on approval, by the deal total
    }

    struct Delivery {
        uint256 buyerQuantity;
        bytes32 buyerQualityHash;
        uint256 handlerQuantity;
        bytes32 handlerQualityHash;
        bytes32 handlerId;
    }

    struct BuyerRequest {
        bytes32 buyerId;
        bytes32 produceCode;
        uint256 quantity;
        uint256 maxUnitPrice;
        uint64 validUntil;
        bool cancelled;
    }

    WarehouseReceipt public immutable receipts;

    /// @notice How long a buyer has to pay for an approved deal.
    uint64 public dealTtl;

    uint256 public nextListingId = 1;
    uint256 public nextOfferId = 1;
    uint256 public nextRequestId = 1;

    mapping(uint256 listingId => Listing) private _listings;
    mapping(uint256 offerId => Offer) private _offers;
    mapping(uint256 offerId => Delivery) private _deliveries;
    mapping(uint256 requestId => BuyerRequest) private _requests;
    mapping(bytes32 paymentRefHash => bool) public paymentRefUsed;
    /// @notice Seconds left to pay when a deal's clock was stopped for a payment
    /// under review; 0 while the clock runs.
    mapping(uint256 offerId => uint64) public pausedRemaining;
    /// @notice Platform fees earned: buyer fees on payment, seller fees on payout.
    uint256 public feesEarned;

    /// @notice Fee slabs: a deal total up to caps[i] pays fees[i]; above the last
    /// cap, the last fee. One fee per side.
    uint256[] private _feeCaps;
    uint256[] private _feeAmounts;
    uint256 public constant MAX_FEE_SLABS = 20;

    event ListingCreated(
        uint256 indexed listingId,
        bytes32 indexed receiptId,
        bytes32 seller,
        bytes32 produceCode,
        uint256 quantity,
        uint256 askingUnitPrice,
        address listedBy
    );
    event ListingCancelled(uint256 indexed listingId, uint256 unsold, address indexed cancelledBy);
    event ExternalListingCreated(uint256 indexed listingId, bytes32 indexed seller, bytes32 detailsHash);
    event ListingApproved(uint256 indexed listingId, address indexed approvedBy);
    event ListingRejected(uint256 indexed listingId, address indexed rejectedBy);
    event FeeSlabsSet(uint256[] caps, uint256[] fees);
    event SellerPaid(
        uint256 indexed offerId, bytes32 indexed seller, uint256 amount, bytes32 paymentRefHash, address paidBy
    );
    event ListingSoldOut(uint256 indexed listingId);
    event OfferMade(
        uint256 indexed offerId, uint256 indexed listingId, bytes32 indexed buyerId, uint256 quantity, uint256 unitPrice
    );
    event OfferWithdrawn(uint256 indexed offerId);
    event OfferRejected(uint256 indexed offerId, address indexed rejectedBy);
    event OfferApproved(
        uint256 indexed offerId,
        uint256 indexed listingId,
        address indexed approvedBy,
        uint64 paymentDueAt,
        uint256 buyerFee,
        uint256 sellerFee
    );
    event DealCancelled(uint256 indexed offerId, address indexed cancelledBy);
    event DealExpired(uint256 indexed offerId);
    event DealPaused(uint256 indexed offerId, uint64 remaining, address indexed pausedBy);
    event DealResumed(uint256 indexed offerId, uint64 paymentDueAt, address indexed resumedBy);
    event DealTtlUpdated(uint64 previousTtl, uint64 newTtl);
    event BuyerPaymentConfirmed(uint256 indexed offerId, bytes32 paymentRefHash, bytes32 receiptPartId, address confirmedBy);
    event DeliveryConfirmed(
        uint256 indexed offerId, bytes32 indexed confirmedBy, bool isBuyer, uint256 quantity, bytes32 qualityHash
    );
    event DealDelivered(uint256 indexed offerId, uint256 amount);
    event RequestPosted(
        uint256 indexed requestId,
        bytes32 indexed buyerId,
        bytes32 produceCode,
        uint256 quantity,
        uint256 maxUnitPrice,
        uint64 validUntil
    );
    event RequestCancelled(uint256 indexed requestId);

    error ZeroValue();
    error ZeroDependency();
    error ListingNotFound(uint256 listingId);
    error ListingClosed(uint256 listingId);
    error ExceedsAvailable(uint256 requested, uint256 available);
    error DealsPending(uint256 listingId, uint32 unpaidDeals);
    error OfferNotFound(uint256 offerId);
    error WrongOfferStatus(uint256 offerId, OfferStatus status);
    error RequestNotFound(uint256 requestId);
    error RequestClosed(uint256 requestId);
    error InvalidValidUntil(uint64 validUntil);
    error PaymentRefAlreadyUsed(bytes32 paymentRefHash);
    error AlreadyConfirmed(uint256 offerId);
    error PaymentOverdue(uint256 offerId, uint64 paymentDueAt);
    error DealNotYetDue(uint256 offerId, uint64 paymentDueAt);
    error DealOnHold(uint256 offerId);
    error DealNotOnHold(uint256 offerId);
    error NotAuthorized(address account);
    error OwnListing(uint256 listingId);
    error NotPendingListing(uint256 listingId);
    error BadFeeSlabs();

    constructor(AccessRegistry registry_, WarehouseReceipt receipts_, uint64 dealTtl_) AccessGuarded(registry_) {
        if (address(receipts_) == address(0)) revert ZeroDependency();
        if (dealTtl_ == 0) revert ZeroValue();
        receipts = receipts_;
        dealTtl = dealTtl_;
        // The agreed starting slabs, per side (poisha): up to Tk 5,000 pays Tk 20;
        // to 25,000, Tk 75; to 1,00,000, Tk 250; to 5,00,000, Tk 750; above, Tk 1,500.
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

    /// @notice The super admin sets the fee slabs; deals already approved keep theirs.
    function setFeeSlabs(uint256[] calldata caps, uint256[] calldata fees) external {
        if (!_isSuperAdmin()) revert NotAuthorized(msg.sender);
        _setFeeSlabs(caps, fees);
    }

    /// @notice The fee one side pays on a deal of this total.
    function feeFor(uint256 total) public view returns (uint256) {
        uint256 n = _feeCaps.length;
        for (uint256 i = 0; i < n; ++i) {
            if (total <= _feeCaps[i]) return _feeAmounts[i];
        }
        return _feeAmounts.length == 0 ? 0 : _feeAmounts[n];
    }

    function getFeeSlabs() external view returns (uint256[] memory caps, uint256[] memory fees) {
        return (_feeCaps, _feeAmounts);
    }

    /// @notice Applies to deals approved from now on; existing deadlines stay.
    function setDealTtl(uint64 newTtl) external onlyRole(Roles.ADMIN) {
        if (newTtl == 0) revert ZeroValue();
        emit DealTtlUpdated(dealTtl, newTtl);
        dealTtl = newTtl;
    }

    /// @notice A seller lists a warehouse receipt they own. Locks the receipt.
    function listReceipt(bytes32 receiptId, uint256 askingUnitPrice) external returns (uint256 listingId) {
        if (askingUnitPrice == 0) revert ZeroValue();
        WarehouseReceipt.Receipt memory r = receipts.getReceipt(receiptId);
        if (!receipts.isOwnerSide(r.owner, msg.sender)) revert NotAuthorized(msg.sender);

        receipts.setListed(receiptId, true); // must be Issued and not expired
        listingId = _createListing(
            receiptId,
            r.owner,
            r.produceCode,
            r.quantity,
            askingUnitPrice,
            ListingStatus.Open,
            bytes32(0)
        );
    }

    /// @notice An external seller lists produce of their own. Buyers see it once
    /// an admin approves it.
    function listExternal(bytes32 produceCode, uint256 quantity, uint256 askingUnitPrice, bytes32 detailsHash)
        external
        onlyRole(Roles.SELLER)
        returns (uint256 listingId)
    {
        if (produceCode == bytes32(0) || quantity == 0 || askingUnitPrice == 0 || detailsHash == bytes32(0)) {
            revert ZeroValue();
        }
        bytes32 seller = _callerId();
        listingId = _createListing(
            bytes32(0),
            seller,
            produceCode,
            quantity,
            askingUnitPrice,
            ListingStatus.Pending,
            detailsHash
        );
        emit ExternalListingCreated(listingId, seller, detailsHash);
    }

    /// @notice An admin lets an external seller's listing go live.
    function approveListing(uint256 listingId) external onlyRole(Roles.ADMIN) {
        Listing storage l = _pendingListing(listingId);
        l.status = ListingStatus.Open;
        emit ListingApproved(listingId, msg.sender);
    }

    /// @notice An admin turns an external seller's listing down.
    function rejectListing(uint256 listingId) external onlyRole(Roles.ADMIN) {
        Listing storage l = _pendingListing(listingId);
        l.status = ListingStatus.Rejected;
        emit ListingRejected(listingId, msg.sender);
    }

    /// @notice Stop selling what is left: the seller's side or an admin. Needs no
    /// unpaid deals (an admin cancels those first). An unsold receipt goes back to
    /// its owner with the remaining quantity; paid deals carry on to delivery.
    function cancelListing(uint256 listingId) external {
        Listing storage l = _listings[listingId];
        if (l.status == ListingStatus.None) revert ListingNotFound(listingId);
        if (l.status != ListingStatus.Open && l.status != ListingStatus.Pending) revert ListingClosed(listingId);
        if (!_hasRole(Roles.ADMIN) && !_isSellerSide(l)) revert NotAuthorized(msg.sender);
        if (l.unpaidDeals != 0) revert DealsPending(listingId, l.unpaidDeals);

        l.status = ListingStatus.Cancelled;
        if (l.receiptId != bytes32(0)) receipts.setListed(l.receiptId, false);
        emit ListingCancelled(listingId, l.available, msg.sender);
    }

    // --- Offers ---

    /// @notice A buyer offers a quantity (all or part of what is available) at their own unit price.
    function makeOffer(uint256 listingId, uint256 quantity, uint256 unitPrice)
        external
        onlyRole(Roles.BUYER)
        returns (uint256 offerId)
    {
        if (quantity == 0 || unitPrice == 0) revert ZeroValue();
        Listing storage l = _openListing(listingId);
        if (quantity > l.available) revert ExceedsAvailable(quantity, l.available);

        bytes32 buyerId = _callerId();
        // Someone who both buys and sells cannot deal with themselves.
        if (l.seller == buyerId) revert OwnListing(listingId);
        offerId = nextOfferId++;
        _offers[offerId] = Offer({
            listingId: listingId,
            buyerId: buyerId,
            quantity: quantity,
            unitPrice: unitPrice,
            status: OfferStatus.Pending,
            madeAt: uint64(block.timestamp),
            paymentDueAt: 0,
            paymentRefHash: bytes32(0),
            receiptPartId: bytes32(0),
            buyerFee: 0,
            sellerFee: 0
        });
        emit OfferMade(offerId, listingId, buyerId, quantity, unitPrice);
    }

    function withdrawOffer(uint256 offerId) external onlyRole(Roles.BUYER) {
        Offer storage o = _offerIn(offerId, OfferStatus.Pending);
        if (o.buyerId != _callerId()) revert NotAuthorized(msg.sender);
        o.status = OfferStatus.Withdrawn;
        emit OfferWithdrawn(offerId);
    }

    /// @notice The listing's decider turns an offer down: a WeGro admin, or the
    /// external seller on their own listing.
    function rejectOffer(uint256 offerId) external {
        Offer storage o = _offerIn(offerId, OfferStatus.Pending);
        _requireDecider(_listings[o.listingId]);
        o.status = OfferStatus.Rejected;
        emit OfferRejected(offerId, msg.sender);
    }

    /// @notice The listing's decider (a WeGro admin, or the external seller)
    /// approves an offer: its quantity is reserved for that buyer, and the
    /// platform fee on each side is fixed by the deal total.
    function approveOffer(uint256 offerId) external {
        Offer storage o = _offerIn(offerId, OfferStatus.Pending);
        Listing storage l = _openListing(o.listingId);
        _requireDecider(l);
        if (o.quantity > l.available) revert ExceedsAvailable(o.quantity, l.available);

        l.available -= o.quantity;
        l.unpaidDeals++;
        uint256 fee = feeFor(o.quantity * o.unitPrice);
        o.buyerFee = fee;
        o.sellerFee = fee;
        o.status = OfferStatus.Approved;
        o.paymentDueAt = uint64(block.timestamp) + dealTtl;
        emit OfferApproved(offerId, o.listingId, msg.sender, o.paymentDueAt, o.buyerFee, o.sellerFee);
    }

    /// @notice An admin cancels an approved deal the buyer never paid; its
    /// quantity returns to the listing, even while a payment is under review.
    function cancelDeal(uint256 offerId) external onlyRole(Roles.ADMIN) {
        Offer storage o = _offerIn(offerId, OfferStatus.Approved);
        delete pausedRemaining[offerId];
        _releaseDeal(o, OfferStatus.Cancelled);
        emit DealCancelled(offerId, msg.sender);
    }

    /// @notice Stops a deal's clock while a payment proof is reviewed: the buyer
    /// who made it (sending the proof) or Accounts, before its deadline.
    function pauseDeal(uint256 offerId) external {
        Offer storage o = _offerIn(offerId, OfferStatus.Approved);
        bool ownDeal = _hasRole(Roles.BUYER) && o.buyerId == _callerId();
        if (!ownDeal && !_hasRole(Roles.ACCOUNTS)) revert NotAuthorized(msg.sender);
        if (pausedRemaining[offerId] != 0) revert DealOnHold(offerId);
        if (block.timestamp >= o.paymentDueAt) revert PaymentOverdue(offerId, o.paymentDueAt);
        uint64 remaining = o.paymentDueAt - uint64(block.timestamp);
        pausedRemaining[offerId] = remaining;
        emit DealPaused(offerId, remaining, msg.sender);
    }

    /// @notice Accounts restarts the clock once no proof is under review: the
    /// deadline moves on by the time it was stopped.
    function resumeDeal(uint256 offerId) external onlyRole(Roles.ACCOUNTS) {
        Offer storage o = _offerIn(offerId, OfferStatus.Approved);
        uint64 remaining = pausedRemaining[offerId];
        if (remaining == 0) revert DealNotOnHold(offerId);
        delete pausedRemaining[offerId];
        o.paymentDueAt = uint64(block.timestamp) + remaining;
        emit DealResumed(offerId, o.paymentDueAt, msg.sender);
    }

    /// @notice Release a deal left unpaid past its deadline. Callable by anyone;
    /// not one on hold.
    function expireDeal(uint256 offerId) external {
        Offer storage o = _offerIn(offerId, OfferStatus.Approved);
        if (pausedRemaining[offerId] != 0) revert DealOnHold(offerId);
        if (block.timestamp < o.paymentDueAt) revert DealNotYetDue(offerId, o.paymentDueAt);
        _releaseDeal(o, OfferStatus.Expired);
        emit DealExpired(offerId);
    }

    /// @notice Accounts saw the buyer pay for a deal. For a receipt, the sold
    /// quantity splits off into a receipt owned by the buyer. A deal on hold
    /// (payment under review) is confirmed whatever the time.
    function confirmBuyerPayment(uint256 offerId, bytes32 paymentRefHash) external onlyRole(Roles.ACCOUNTS) {
        Offer storage o = _offerIn(offerId, OfferStatus.Approved);
        if (pausedRemaining[offerId] == 0 && block.timestamp >= o.paymentDueAt) {
            revert PaymentOverdue(offerId, o.paymentDueAt);
        }
        delete pausedRemaining[offerId];
        if (paymentRefHash == bytes32(0)) revert ZeroValue();
        if (paymentRefUsed[paymentRefHash]) revert PaymentRefAlreadyUsed(paymentRefHash);
        paymentRefUsed[paymentRefHash] = true;

        Listing storage l = _listings[o.listingId];
        l.unpaidDeals--;
        o.status = OfferStatus.Paid;
        o.paymentRefHash = paymentRefHash;
        feesEarned += o.buyerFee;
        if (l.receiptId != bytes32(0)) o.receiptPartId = receipts.sellPart(l.receiptId, o.quantity, o.buyerId);
        emit BuyerPaymentConfirmed(offerId, paymentRefHash, o.receiptPartId, msg.sender);

        if (l.available == 0 && l.unpaidDeals == 0) {
            l.status = ListingStatus.SoldOut;
            emit ListingSoldOut(o.listingId);
        }
    }

    /// @notice The buyer, and the handler (an operator of the receipt's warehouse
    /// site, or the external seller), each confirm the quantity and quality delivered. Both done: Delivered, receipt part Collected.
    function confirmDelivery(uint256 offerId, uint256 quantity, bytes32 qualityHash) external {
        if (quantity == 0 || qualityHash == bytes32(0)) revert ZeroValue();
        Offer storage o = _offerIn(offerId, OfferStatus.Paid);
        Listing storage l = _listings[o.listingId];
        Delivery storage d = _deliveries[offerId];
        bytes32 caller = _callerId();

        bool isBuyer = _hasRole(Roles.BUYER) && caller == o.buyerId;
        if (isBuyer) {
            if (d.buyerQuantity != 0) revert AlreadyConfirmed(offerId);
            d.buyerQuantity = quantity;
            d.buyerQualityHash = qualityHash;
        } else if (_isHandler(l, caller)) {
            if (d.handlerQuantity != 0) revert AlreadyConfirmed(offerId);
            d.handlerQuantity = quantity;
            d.handlerQualityHash = qualityHash;
            d.handlerId = caller;
        } else {
            revert NotAuthorized(msg.sender);
        }
        emit DeliveryConfirmed(offerId, caller, isBuyer, quantity, qualityHash);

        if (d.buyerQuantity != 0 && d.handlerQuantity != 0) {
            o.status = OfferStatus.Delivered;
            if (o.receiptPartId != bytes32(0)) receipts.collectSold(o.receiptPartId, d.handlerId);
            emit DealDelivered(offerId, o.quantity * o.unitPrice);
        }
    }

    /// @notice Accounts paid the seller for a delivered deal: the deal amount less
    /// the seller fee (the reference only as a hash).
    function recordSellerPayout(uint256 offerId, bytes32 paymentRefHash) external onlyRole(Roles.ACCOUNTS) {
        Offer storage o = _offerIn(offerId, OfferStatus.Delivered);
        Listing storage l = _listings[o.listingId];
        if (paymentRefHash == bytes32(0)) revert ZeroValue();
        if (paymentRefUsed[paymentRefHash]) revert PaymentRefAlreadyUsed(paymentRefHash);
        paymentRefUsed[paymentRefHash] = true;

        o.status = OfferStatus.SellerPaid;
        feesEarned += o.sellerFee;
        emit SellerPaid(offerId, l.seller, o.quantity * o.unitPrice - o.sellerFee, paymentRefHash, msg.sender);
    }

    function postRequest(bytes32 produceCode, uint256 quantity, uint256 maxUnitPrice, uint64 validUntil)
        external
        onlyRole(Roles.BUYER)
        returns (uint256 requestId)
    {
        if (produceCode == bytes32(0) || quantity == 0 || maxUnitPrice == 0) revert ZeroValue();
        if (validUntil <= block.timestamp) revert InvalidValidUntil(validUntil);
        bytes32 buyerId = _callerId();
        requestId = nextRequestId++;
        _requests[requestId] = BuyerRequest({
            buyerId: buyerId,
            produceCode: produceCode,
            quantity: quantity,
            maxUnitPrice: maxUnitPrice,
            validUntil: validUntil,
            cancelled: false
        });
        emit RequestPosted(requestId, buyerId, produceCode, quantity, maxUnitPrice, validUntil);
    }

    function cancelRequest(uint256 requestId) external onlyRole(Roles.BUYER) {
        BuyerRequest storage q = _requests[requestId];
        if (q.buyerId == bytes32(0)) revert RequestNotFound(requestId);
        if (q.buyerId != _callerId()) revert NotAuthorized(msg.sender);
        if (q.cancelled) revert RequestClosed(requestId);
        q.cancelled = true;
        emit RequestCancelled(requestId);
    }

    // --- Views ---

    function getListing(uint256 listingId) external view returns (Listing memory) {
        return _listings[listingId];
    }

    function getOffer(uint256 offerId) external view returns (Offer memory) {
        return _offers[offerId];
    }

    function getDelivery(uint256 offerId) external view returns (Delivery memory) {
        return _deliveries[offerId];
    }

    function getRequest(uint256 requestId) external view returns (BuyerRequest memory) {
        return _requests[requestId];
    }

    /// @notice True while a request can still be answered.
    function isRequestOpen(uint256 requestId) external view returns (bool) {
        BuyerRequest storage q = _requests[requestId];
        return q.buyerId != bytes32(0) && !q.cancelled && block.timestamp < q.validUntil;
    }

    // --- Internals ---

    function _createListing(
        bytes32 receiptId,
        bytes32 seller,
        bytes32 produceCode,
        uint256 quantity,
        uint256 askingUnitPrice,
        ListingStatus status,
        bytes32 detailsHash
    ) private returns (uint256 listingId) {
        listingId = nextListingId++;
        _listings[listingId] = Listing({
            receiptId: receiptId,
            seller: seller,
            produceCode: produceCode,
            quantity: quantity,
            available: quantity,
            askingUnitPrice: askingUnitPrice,
            unpaidDeals: 0,
            status: status,
            createdAt: uint64(block.timestamp),
            detailsHash: detailsHash
        });
        emit ListingCreated(listingId, receiptId, seller, produceCode, quantity, askingUnitPrice, msg.sender);
    }

    /// @dev An unpaid deal's quantity returns to its listing.
    function _releaseDeal(Offer storage o, OfferStatus status) private {
        Listing storage l = _listings[o.listingId];
        l.available += o.quantity;
        l.unpaidDeals--;
        o.status = status;
    }

    function _setFeeSlabs(uint256[] memory caps, uint256[] memory fees) private {
        if (fees.length != caps.length + 1 || fees.length > MAX_FEE_SLABS) revert BadFeeSlabs();
        for (uint256 i = 1; i < caps.length; ++i) {
            if (caps[i] <= caps[i - 1]) revert BadFeeSlabs();
        }
        if (caps.length > 0 && caps[0] == 0) revert BadFeeSlabs();
        _feeCaps = caps;
        _feeAmounts = fees;
        emit FeeSlabsSet(caps, fees);
    }

    /// @dev An external seller's listing: it sells no receipt.
    function _isExternal(Listing storage l) private view returns (bool) {
        return l.receiptId == bytes32(0);
    }

    /// @dev Who decides offers: the listing's seller.
    function _requireDecider(Listing storage l) private view {
        if (!_isSellerSide(l)) revert NotAuthorized(msg.sender);
    }

    function _pendingListing(uint256 listingId) private view returns (Listing storage l) {
        l = _listings[listingId];
        if (l.status == ListingStatus.None) revert ListingNotFound(listingId);
        if (l.status != ListingStatus.Pending) revert NotPendingListing(listingId);
    }

    function _isSellerSide(Listing storage l) private view returns (bool) {
        return _hasRole(Roles.SELLER) && _callerId() == l.seller;
    }

    /// @dev Receipt: an operator of the issuing site. External: the seller.
    function _isHandler(Listing storage l, bytes32 caller) private view returns (bool) {
        if (_isExternal(l)) return _hasRole(Roles.SELLER) && caller == l.seller;
        bytes32 siteId = receipts.getReceipt(l.receiptId).siteId;
        return _hasRole(Roles.WAREHOUSE) && receipts.siteOf(caller) == siteId;
    }

    function _openListing(uint256 listingId) private view returns (Listing storage l) {
        l = _listings[listingId];
        if (l.status == ListingStatus.None) revert ListingNotFound(listingId);
        if (l.status != ListingStatus.Open) revert ListingClosed(listingId);
    }

    function _offerIn(uint256 offerId, OfferStatus expected) private view returns (Offer storage o) {
        o = _offers[offerId];
        if (o.status == OfferStatus.None) revert OfferNotFound(offerId);
        if (o.status != expected) revert WrongOfferStatus(offerId, o.status);
    }
}
