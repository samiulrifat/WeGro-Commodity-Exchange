// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";
import {ProductRegistry} from "../catalog/ProductRegistry.sol";

/// @title WarehouseReceipt
/// @notice One-of-a-kind receipts for stored crops and spices. Issuing takes two
/// people: an operator of an approved warehouse site records the intake of a
/// standard product (pending), and a quality inspector of that site confirms it,
/// which issues the receipt to the seller who deposited the crop, or rejects it.
/// Ownership moves only through linked contracts: a paid sale in TradeLedger
/// splits off a child receipt for the sold quantity, owned by the buyer, and the
/// order book moves whole units to a new holder (`transferPart`) and holds
/// kilograms for sell orders (`lockUnits`); the receipt shrinks, and is SoldOut
/// at 0. Extending a receipt's term takes two
/// people too: an operator of its site records a re-check, and an inspector of the
/// site confirms it. An operator collects an unsold receipt; a sold one is collected
/// through TradeLedger's delivery. Collected is final.
contract WarehouseReceipt is AccessGuarded {
    enum Status {
        None,
        Issued,
        Listed,
        Sold,
        Collected,
        SoldOut // every unit was split off to buyers
    }

    struct Receipt {
        bytes32 siteId;
        bytes32 owner; // participant id
        bytes32 produceCode;
        uint256 quantity; // in the catalog unit for produceCode
        bytes32 detailsHash; // intake record: quality, moisture, etc.
        uint64 issuedAt;
        uint64 expiresAt;
        Status status;
        bytes32 parentId; // the receipt this was split from, or 0
        bytes32 productId; // standard product in ProductRegistry
    }

    /// @notice A re-check an operator recorded, waiting for an inspector of the
    /// site; at most one per receipt at a time.
    struct Recheck {
        uint64 newExpiresAt;
        bytes32 recheckHash; // the re-check record: readings, bags, notes
        bytes32 recordedBy; // operator; zero when none is waiting
    }

    enum IntakeStatus {
        None,
        Pending,
        Confirmed,
        Rejected
    }

    /// @notice An intake an operator recorded, waiting for an inspector of the
    /// same site. Its id is the receipt id it will be issued under.
    struct Intake {
        bytes32 siteId;
        bytes32 owner; // the depositing seller
        bytes32 productId;
        uint256 quantity; // in the catalog unit of the product's crop
        uint64 expiresAt;
        bytes32 detailsHash; // intake record: readings, lots, bags, notes
        bytes32 recordedBy; // operator
        bytes32 decidedBy; // inspector, once confirmed or rejected
        IntakeStatus status;
    }

    /// @notice Contracts allowed to list and sell receipts (TradeLedger).
    mapping(address => bool) public isLinkedContract;
    mapping(bytes32 siteId => bytes32 detailsHash) public siteDetails;
    /// @notice A closed site takes no new goods and no new operators; its
    /// receipts stay valid and its operators still re-check and release them.
    mapping(bytes32 siteId => bool) public siteClosed;
    /// @notice Warehouse site an operator works at, or zero.
    mapping(bytes32 operatorId => bytes32 siteId) public siteOf;
    /// @notice Whether a quality inspector is assigned to a site. An inspector
    /// may cover several sites, and a site may have several inspectors.
    mapping(bytes32 siteId => mapping(bytes32 inspectorId => bool)) public inspects;
    mapping(bytes32 receiptId => Receipt) private _receipts;
    mapping(bytes32 receiptId => uint256) public splitCount;
    mapping(bytes32 receiptId => Intake) private _intakes;
    mapping(bytes32 receiptId => Recheck) private _rechecks;
    /// @notice The standard products receipts are issued for; set once.
    ProductRegistry public products;
    /// @notice Crop is stored in units of 100 kg (10 to a 1-tonne lot): intakes
    /// are whole units.
    uint256 public constant UNIT_SIZE = 100;
    /// @notice Kilograms of a receipt held for open sell orders in the order
    /// book (a linked contract): they can't be moved by anything else, and the
    /// receipt can't be listed or collected while any are held.
    mapping(bytes32 receiptId => uint256) public lockedQuantity;

    event SiteRegistered(bytes32 indexed siteId, bytes32 detailsHash);
    event SiteUpdated(bytes32 indexed siteId, bytes32 detailsHash);
    event SiteClosedSet(bytes32 indexed siteId, bool closed);
    event OperatorAssigned(bytes32 indexed operatorId, bytes32 indexed siteId);
    event InspectorAssigned(bytes32 indexed inspectorId, bytes32 indexed siteId, bool assigned);
    event LinkedContractSet(address indexed account, bool allowed);
    event ProductRegistrySet(address registry);
    event IntakeRecorded(
        bytes32 indexed receiptId,
        bytes32 indexed siteId,
        bytes32 indexed owner,
        bytes32 productId,
        uint256 quantity,
        uint64 expiresAt,
        bytes32 detailsHash,
        bytes32 recordedBy
    );
    event IntakeConfirmed(bytes32 indexed receiptId, bytes32 indexed inspectorId);
    event RecheckRecorded(bytes32 indexed receiptId, uint64 newExpiresAt, bytes32 recheckHash, bytes32 recordedBy);
    event RecheckRejected(bytes32 indexed receiptId, bytes32 indexed inspectorId, bytes32 reasonHash);
    event IntakeRejected(bytes32 indexed receiptId, bytes32 indexed inspectorId, bytes32 reasonHash);
    event ReceiptIssued(
        bytes32 indexed receiptId,
        bytes32 indexed siteId,
        bytes32 indexed owner,
        bytes32 produceCode,
        uint256 quantity,
        uint64 expiresAt,
        bytes32 detailsHash,
        bytes32 issuedBy
    );
    event ReceiptTransferred(bytes32 indexed receiptId, bytes32 indexed from, bytes32 indexed to, address by);
    event ExpiryExtended(bytes32 indexed receiptId, uint64 newExpiresAt, bytes32 recheckHash, bytes32 extendedBy);
    event ReceiptListed(bytes32 indexed receiptId, bool listed);
    event ReceiptSplit(bytes32 indexed parentId, bytes32 indexed childId, bytes32 indexed buyerId, uint256 quantity);
    /// @notice Part of a receipt now held by someone else, as a receipt of its own
    /// that can be traded again or collected.
    event PartTransferred(bytes32 indexed parentId, bytes32 indexed childId, bytes32 indexed to, uint256 quantity);
    event ReceiptCollected(bytes32 indexed receiptId, bytes32 collectedBy);
    event UnitsLocked(bytes32 indexed receiptId, uint256 quantity, address by);
    event UnitsUnlocked(bytes32 indexed receiptId, uint256 quantity, address by);

    error ZeroValue();
    error SiteExists(bytes32 siteId);
    error SiteNotFound(bytes32 siteId);
    error SiteIsClosed(bytes32 siteId);
    error NotAWarehouseOperator(bytes32 participantId);
    error NotAnInspector(bytes32 participantId);
    error InspectorUnchanged(bytes32 inspectorId, bytes32 siteId);
    error NotSiteOperator(address account);
    error ReceiptExists(bytes32 receiptId);
    error ReceiptNotFound(bytes32 receiptId);
    error WrongStatus(bytes32 receiptId, Status status);
    error ReceiptExpired(bytes32 receiptId);
    error NotASeller(bytes32 participantId);
    error InvalidExpiry(uint64 expiresAt);
    error InvalidRecipient(bytes32 to);
    error InvalidQuantity(uint256 requested, uint256 available);
    error NotAuthorized(address account);
    error ProductRegistryAlreadySet();
    error ProductRegistryNotSet();
    error ProductNotAtSite(bytes32 productId, bytes32 siteId);
    error NotSiteInspector(address account);
    error IntakeNotPending(bytes32 receiptId);
    error NotWholeUnits(uint256 quantity);
    error RecheckPending(bytes32 receiptId);
    error NoRecheckPending(bytes32 receiptId);
    error ReceiptLocked(bytes32 receiptId, uint256 locked);

    constructor(AccessRegistry registry_) AccessGuarded(registry_) {}

    // --- Setup ---

    function setLinkedContract(address account, bool allowed) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (account == address(0)) revert ZeroValue();
        isLinkedContract[account] = allowed;
        emit LinkedContractSet(account, allowed);
    }

    /// @notice Link the product registry, once (it is deployed after this
    /// contract, since it reads the sites held here).
    function setProductRegistry(ProductRegistry registry_) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (address(registry_) == address(0)) revert ZeroValue();
        if (address(products) != address(0)) revert ProductRegistryAlreadySet();
        products = registry_;
        emit ProductRegistrySet(address(registry_));
    }

    function registerSite(bytes32 siteId, bytes32 detailsHash) external onlyRole(Roles.ADMIN) {
        if (siteId == bytes32(0) || detailsHash == bytes32(0)) revert ZeroValue();
        if (siteDetails[siteId] != bytes32(0)) revert SiteExists(siteId);
        siteDetails[siteId] = detailsHash;
        emit SiteRegistered(siteId, detailsHash);
    }

    /// @notice New details for a site (its address, capacity...): their fingerprint.
    function updateSite(bytes32 siteId, bytes32 detailsHash) external onlyRole(Roles.ADMIN) {
        if (detailsHash == bytes32(0)) revert ZeroValue();
        if (siteDetails[siteId] == bytes32(0)) revert SiteNotFound(siteId);
        siteDetails[siteId] = detailsHash;
        emit SiteUpdated(siteId, detailsHash);
    }

    /// @notice Closes a site to new goods (or opens it again).
    function setSiteClosed(bytes32 siteId, bool closed) external onlyRole(Roles.ADMIN) {
        if (siteDetails[siteId] == bytes32(0)) revert SiteNotFound(siteId);
        siteClosed[siteId] = closed;
        emit SiteClosedSet(siteId, closed);
    }

    /// @notice Assign a warehouse operator to a site; zero removes them.
    function assignOperator(bytes32 operatorId, bytes32 siteId) external onlyRole(Roles.ADMIN) {
        if (!registry.isVerifiedAs(operatorId, Roles.WAREHOUSE)) revert NotAWarehouseOperator(operatorId);
        if (siteId != bytes32(0) && siteDetails[siteId] == bytes32(0)) revert SiteNotFound(siteId);
        if (siteClosed[siteId]) revert SiteIsClosed(siteId);
        siteOf[operatorId] = siteId;
        emit OperatorAssigned(operatorId, siteId);
    }

    /// @notice Assign a verified quality inspector to an open site, or take
    /// them off it (`assigned` false; allowed for anyone, closed site or not).
    function setInspector(bytes32 inspectorId, bytes32 siteId, bool assigned) external onlyRole(Roles.ADMIN) {
        if (siteDetails[siteId] == bytes32(0)) revert SiteNotFound(siteId);
        if (assigned) {
            if (!registry.isVerifiedAs(inspectorId, Roles.INSPECTOR)) revert NotAnInspector(inspectorId);
            if (siteClosed[siteId]) revert SiteIsClosed(siteId);
        }
        if (inspects[siteId][inspectorId] == assigned) revert InspectorUnchanged(inspectorId, siteId);
        inspects[siteId][inspectorId] = assigned;
        emit InspectorAssigned(inspectorId, siteId, assigned);
    }

    // --- Issuing ---

    /// @notice An operator records crop brought in by a verified seller as a
    /// standard product of their own site. Nothing is issued until an inspector
    /// of the site confirms it. Whether the crop meets the product's quality
    /// limits is checked by the backend and fingerprinted in `detailsHash`.
    function recordIntake(
        bytes32 receiptId,
        bytes32 owner,
        bytes32 productId,
        uint256 quantity,
        uint64 expiresAt,
        bytes32 detailsHash
    ) external onlyRole(Roles.WAREHOUSE) {
        if (receiptId == bytes32(0) || productId == bytes32(0) || quantity == 0 || detailsHash == bytes32(0)) {
            revert ZeroValue();
        }
        if (_intakes[receiptId].status != IntakeStatus.None || _receipts[receiptId].status != Status.None) {
            revert ReceiptExists(receiptId);
        }
        if (quantity % UNIT_SIZE != 0) revert NotWholeUnits(quantity);
        if (expiresAt <= block.timestamp) revert InvalidExpiry(expiresAt);
        bytes32 operatorId = _callerId();
        bytes32 siteId = siteOf[operatorId];
        if (siteId == bytes32(0)) revert NotSiteOperator(msg.sender);
        if (siteClosed[siteId]) revert SiteIsClosed(siteId);
        if (!registry.isVerifiedAs(owner, Roles.SELLER)) revert NotASeller(owner);
        _productAt(productId, siteId);

        _intakes[receiptId] = Intake({
            siteId: siteId,
            owner: owner,
            productId: productId,
            quantity: quantity,
            expiresAt: expiresAt,
            detailsHash: detailsHash,
            recordedBy: operatorId,
            decidedBy: bytes32(0),
            status: IntakeStatus.Pending
        });
        emit IntakeRecorded(receiptId, siteId, owner, productId, quantity, expiresAt, detailsHash, operatorId);
    }

    /// @notice A quality inspector of the intake's site confirms it, and the
    /// receipt is issued to the depositor. The operator who recorded it can
    /// never confirm it: inspectors and operators are different people.
    function confirmIntake(bytes32 receiptId) external {
        Intake storage i = _pending(receiptId);
        bytes32 inspectorId = _siteInspector(i.siteId);
        if (siteClosed[i.siteId]) revert SiteIsClosed(i.siteId);
        if (i.expiresAt <= block.timestamp) revert InvalidExpiry(i.expiresAt);
        if (!registry.isVerifiedAs(i.owner, Roles.SELLER)) revert NotASeller(i.owner);
        bytes32 produceCode = _productAt(i.productId, i.siteId);

        i.status = IntakeStatus.Confirmed;
        i.decidedBy = inspectorId;
        _receipts[receiptId] = Receipt({
            siteId: i.siteId,
            owner: i.owner,
            produceCode: produceCode,
            quantity: i.quantity,
            detailsHash: i.detailsHash,
            issuedAt: uint64(block.timestamp),
            expiresAt: i.expiresAt,
            status: Status.Issued,
            parentId: bytes32(0),
            productId: i.productId
        });
        emit IntakeConfirmed(receiptId, inspectorId);
        emit ReceiptIssued(
            receiptId,
            i.siteId,
            i.owner,
            produceCode,
            i.quantity,
            i.expiresAt,
            i.detailsHash,
            i.recordedBy
        );
    }

    /// @notice A quality inspector of the intake's site rejects it; the reason
    /// is kept off the ledger and fingerprinted. Final: no receipt is issued.
    function rejectIntake(bytes32 receiptId, bytes32 reasonHash) external {
        Intake storage i = _pending(receiptId);
        bytes32 inspectorId = _siteInspector(i.siteId);
        if (reasonHash == bytes32(0)) revert ZeroValue();
        i.status = IntakeStatus.Rejected;
        i.decidedBy = inspectorId;
        emit IntakeRejected(receiptId, inspectorId, reasonHash);
    }

    /// @notice An operator of the receipt's site re-checks the crop and records a
    /// later last valid day. Nothing changes until an inspector of the site
    /// confirms it. An expired receipt may be re-checked too.
    function recordRecheck(bytes32 receiptId, uint64 newExpiresAt, bytes32 recheckHash) external {
        Receipt storage r = _existing(receiptId);
        bytes32 operatorId = _siteOperator(r.siteId);
        if (r.status == Status.Collected || r.status == Status.SoldOut) revert WrongStatus(receiptId, r.status);
        if (recheckHash == bytes32(0)) revert ZeroValue();
        if (_rechecks[receiptId].recordedBy != bytes32(0)) revert RecheckPending(receiptId);
        if (newExpiresAt <= r.expiresAt || newExpiresAt <= block.timestamp) revert InvalidExpiry(newExpiresAt);
        _rechecks[receiptId] = Recheck({newExpiresAt: newExpiresAt, recheckHash: recheckHash, recordedBy: operatorId});
        emit RecheckRecorded(receiptId, newExpiresAt, recheckHash, operatorId);
    }

    /// @notice An inspector of the site confirms the re-check: the storage term is
    /// extended. Checked again now: still held, and the day still ahead.
    function confirmRecheck(bytes32 receiptId) external {
        (Receipt storage r, Recheck memory c, bytes32 inspectorId) = _pendingRecheck(receiptId);
        if (r.status == Status.Collected || r.status == Status.SoldOut) revert WrongStatus(receiptId, r.status);
        if (c.newExpiresAt <= r.expiresAt || c.newExpiresAt <= block.timestamp) revert InvalidExpiry(c.newExpiresAt);
        delete _rechecks[receiptId];
        r.expiresAt = c.newExpiresAt;
        emit ExpiryExtended(receiptId, c.newExpiresAt, c.recheckHash, inspectorId);
    }

    /// @notice An inspector of the site rejects the re-check, with the reason's
    /// fingerprint: the term stays as it was, and another may be recorded.
    function rejectRecheck(bytes32 receiptId, bytes32 reasonHash) external {
        (, , bytes32 inspectorId) = _pendingRecheck(receiptId);
        if (reasonHash == bytes32(0)) revert ZeroValue();
        delete _rechecks[receiptId];
        emit RecheckRejected(receiptId, inspectorId, reasonHash);
    }

    // --- Sales (linked contracts) ---

    /// @notice Lock a receipt for a sale listing, or release it.
    function setListed(bytes32 receiptId, bool listed) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage r = listed ? _transferable(receiptId) : _existing(receiptId);
        if (!listed && r.status != Status.Listed) revert WrongStatus(receiptId, r.status);
        if (listed) _requireUnlocked(receiptId);
        r.status = listed ? Status.Listed : Status.Issued;
        emit ReceiptListed(receiptId, listed);
    }

    /// @notice A paid sale of `quantity` from a listed receipt: split off a child
    /// receipt owned by the buyer (status Sold). The parent is SoldOut at 0.
    function sellPart(bytes32 receiptId, uint256 quantity, bytes32 buyerId) external returns (bytes32 childId) {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage parent = _existing(receiptId);
        if (parent.status != Status.Listed) revert WrongStatus(receiptId, parent.status);
        if (buyerId == bytes32(0) || buyerId == parent.owner) revert InvalidRecipient(buyerId);
        if (quantity == 0 || quantity > parent.quantity) revert InvalidQuantity(quantity, parent.quantity);

        childId = keccak256(abi.encode(receiptId, ++splitCount[receiptId]));
        _receipts[childId] = Receipt({
            siteId: parent.siteId,
            owner: buyerId,
            produceCode: parent.produceCode,
            quantity: quantity,
            detailsHash: parent.detailsHash,
            issuedAt: uint64(block.timestamp),
            expiresAt: parent.expiresAt,
            status: Status.Sold,
            parentId: receiptId,
            productId: parent.productId
        });
        parent.quantity -= quantity;
        if (parent.quantity == 0) parent.status = Status.SoldOut;

        emit ReceiptSplit(receiptId, childId, buyerId, quantity);
        emit ReceiptTransferred(childId, parent.owner, buyerId, msg.sender);
    }

    /// @notice A linked contract (the order book) moves `quantity`, in whole units,
    /// of an issued, unexpired receipt to `to`, a verified buyer or seller other
    /// than its holder: a new receipt of the same product, warehouse, intake and
    /// term, held by `to`, issued like any other. Only kilograms not held for
    /// orders. The rest stays; at 0 the receipt is SoldOut.
    function transferPart(bytes32 receiptId, uint256 quantity, bytes32 to) external returns (bytes32 childId) {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage parent = _transferable(receiptId);
        uint256 free = parent.quantity - lockedQuantity[receiptId];
        if (quantity == 0 || quantity > free) revert InvalidQuantity(quantity, free);
        return _transfer(receiptId, parent, quantity, to);
    }

    /// @notice A linked contract (the order book) moves kilograms it held for a
    /// sell order to the buyer, as `transferPart` does: the trade settles.
    function transferLocked(bytes32 receiptId, uint256 quantity, bytes32 to) external returns (bytes32 childId) {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage parent = _transferable(receiptId);
        uint256 held = lockedQuantity[receiptId];
        if (quantity == 0 || quantity > held) revert InvalidQuantity(quantity, held);
        lockedQuantity[receiptId] = held - quantity;
        return _transfer(receiptId, parent, quantity, to);
    }

    /// @dev Splits `quantity` (whole units) off `parent` as a new issued receipt
    /// held by `to`, a verified buyer or seller other than its holder.
    function _transfer(bytes32 receiptId, Receipt storage parent, uint256 quantity, bytes32 to)
        private
        returns (bytes32 childId)
    {
        if (to == parent.owner || !_isTrader(to)) revert InvalidRecipient(to);
        if (quantity % UNIT_SIZE != 0) revert NotWholeUnits(quantity);

        childId = keccak256(abi.encode(receiptId, ++splitCount[receiptId]));
        _receipts[childId] = Receipt({
            siteId: parent.siteId,
            owner: to,
            produceCode: parent.produceCode,
            quantity: quantity,
            detailsHash: parent.detailsHash,
            issuedAt: uint64(block.timestamp),
            expiresAt: parent.expiresAt,
            status: Status.Issued,
            parentId: receiptId,
            productId: parent.productId
        });
        parent.quantity -= quantity;
        if (parent.quantity == 0) parent.status = Status.SoldOut;

        emit PartTransferred(receiptId, childId, to, quantity);
        emit ReceiptTransferred(childId, parent.owner, to, msg.sender);
    }

    /// @notice A linked contract (the order book) holds `quantity` kg of an
    /// issued, unexpired receipt for a sell order, in whole units, out of what
    /// is not held already.
    function lockUnits(bytes32 receiptId, uint256 quantity) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage r = _transferable(receiptId);
        if (quantity % UNIT_SIZE != 0) revert NotWholeUnits(quantity);
        uint256 free = r.quantity - lockedQuantity[receiptId];
        if (quantity == 0 || quantity > free) revert InvalidQuantity(quantity, free);
        lockedQuantity[receiptId] += quantity;
        emit UnitsLocked(receiptId, quantity, msg.sender);
    }

    /// @notice A linked contract releases kilograms it held (an order
    /// cancelled or ended), whatever the receipt's state now.
    function unlockUnits(bytes32 receiptId, uint256 quantity) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        _existing(receiptId);
        uint256 held = lockedQuantity[receiptId];
        if (quantity == 0 || quantity > held) revert InvalidQuantity(quantity, held);
        lockedQuantity[receiptId] = held - quantity;
        emit UnitsUnlocked(receiptId, quantity, msg.sender);
    }

    // --- Collection ---

    /// @notice Unsold goods left the warehouse (e.g. withdrawn by the owner). Final.
    function markCollected(bytes32 receiptId) external {
        Receipt storage r = _existing(receiptId);
        bytes32 operatorId = _siteOperator(r.siteId);
        if (r.status != Status.Issued) revert WrongStatus(receiptId, r.status);
        _requireUnlocked(receiptId);
        r.status = Status.Collected;
        emit ReceiptCollected(receiptId, operatorId);
    }

    /// @notice Sold goods were delivered, confirmed by `operatorId` of the issuing
    /// site and the buyer in TradeLedger. Final.
    function collectSold(bytes32 receiptId, bytes32 operatorId) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage r = _existing(receiptId);
        if (r.status != Status.Sold) revert WrongStatus(receiptId, r.status);
        r.status = Status.Collected;
        emit ReceiptCollected(receiptId, operatorId);
    }

    // --- Views ---

    function getReceipt(bytes32 receiptId) external view returns (Receipt memory) {
        return _receipts[receiptId];
    }

    function getRecheck(bytes32 receiptId) external view returns (Recheck memory) {
        return _rechecks[receiptId];
    }

    function getIntake(bytes32 receiptId) external view returns (Intake memory) {
        return _intakes[receiptId];
    }

    function ownerOf(bytes32 receiptId) external view returns (bytes32) {
        return _receipts[receiptId].owner;
    }

    // --- Internals ---

    /// @notice True if the caller is `owner` acting as a seller: the depositor of
    /// a receipt sells it themselves. Buyers own only sold receipts.
    function isOwnerSide(bytes32 owner, address caller) public view returns (bool) {
        return registry.hasRole(Roles.SELLER, caller) && registry.participantOf(caller) == owner;
    }

    /// @dev Caller must be an operator of `siteId`. Returns their participant id.
    function _siteOperator(bytes32 siteId) private view returns (bytes32 operatorId) {
        operatorId = _callerId();
        if (!_hasRole(Roles.WAREHOUSE) || siteOf[operatorId] != siteId) revert NotSiteOperator(msg.sender);
    }

    /// @dev Caller must be a quality inspector assigned to `siteId`. Returns
    /// their participant id.
    function _siteInspector(bytes32 siteId) private view returns (bytes32 inspectorId) {
        inspectorId = _callerId();
        if (!_hasRole(Roles.INSPECTOR) || !inspects[siteId][inspectorId]) revert NotSiteInspector(msg.sender);
    }

    /// @dev A verified buyer or seller: who may hold a receipt.
    function _isTrader(bytes32 id) private view returns (bool) {
        return registry.isVerifiedAs(id, Roles.BUYER) || registry.isVerifiedAs(id, Roles.SELLER);
    }

    /// @dev The receipt's waiting re-check, and the caller as an inspector of its site.
    function _pendingRecheck(bytes32 receiptId)
        private
        view
        returns (Receipt storage r, Recheck memory c, bytes32 inspectorId)
    {
        r = _existing(receiptId);
        c = _rechecks[receiptId];
        if (c.recordedBy == bytes32(0)) revert NoRecheckPending(receiptId);
        inspectorId = _siteInspector(r.siteId);
    }

    function _pending(bytes32 receiptId) private view returns (Intake storage i) {
        i = _intakes[receiptId];
        if (i.status != IntakeStatus.Pending) revert IntakeNotPending(receiptId);
    }

    /// @dev The product must be registered at `siteId`. Returns its crop.
    function _productAt(bytes32 productId, bytes32 siteId) private view returns (bytes32 produceCode) {
        if (address(products) == address(0)) revert ProductRegistryNotSet();
        (ProductRegistry.Product memory p, ) = products.getProduct(productId);
        if (p.siteId != siteId) revert ProductNotAtSite(productId, siteId);
        return p.produceCode;
    }

    /// @dev Issued (not listed, sold or collected) and not expired.
    function _transferable(bytes32 receiptId) private view returns (Receipt storage r) {
        r = _existing(receiptId);
        if (r.status != Status.Issued) revert WrongStatus(receiptId, r.status);
        if (block.timestamp >= r.expiresAt) revert ReceiptExpired(receiptId);
    }

    /// @dev No kilograms held for orders.
    function _requireUnlocked(bytes32 receiptId) private view {
        uint256 held = lockedQuantity[receiptId];
        if (held != 0) revert ReceiptLocked(receiptId, held);
    }

    function _existing(bytes32 receiptId) private view returns (Receipt storage r) {
        r = _receipts[receiptId];
        if (r.status == Status.None) revert ReceiptNotFound(receiptId);
    }
}
