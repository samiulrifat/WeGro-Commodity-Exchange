// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";
import {ProductRegistry} from "../catalog/ProductRegistry.sol";
import {ILenderDesk} from "../lending/ILenderDesk.sol";

/// @title WarehouseReceipt
/// @notice One-of-a-kind receipts for stored crops and spices. Issuing takes two
/// people: a quality inspector of an approved warehouse site checks the crop
/// first and issues a quality certificate (QC) for a standard product of that
/// site: its weight and readings, for the seller who brought it. The seller
/// presents it to an operator of the same site, who takes the crop in against
/// it, which issues the receipt to the seller at once. A QC is used once and is
/// valid until its last day; an inspector of the site may withdraw it unused.
/// Once it is issued, its holder chooses what the crop is for (`choosePurpose`):
/// For Sale, a New Loan against it, or settling a loan (Loan Settlement). Only
/// For Sale crop can be held for sell orders, moved or asked to be collected;
/// crop bought on the exchange starts For Sale.
/// Ownership moves only through linked contracts: the order book holds
/// kilograms for sell orders (`lockUnits`) and moves whole units to a new
/// holder (`transferLocked`, `transferPart`); the receipt shrinks, and is
/// SoldOut at 0. Extending a receipt's term takes two people too: an operator
/// of its site records a re-check, and an inspector of the site confirms it.
/// Collecting takes two people as well: the holder asks for some or all of the
/// kilograms not held for orders (set aside at once), an operator of the site
/// records what was handed over, and the holder confirms it; only then do those
/// kilograms leave the receipt, which is Collected at 0. A disputed release is
/// settled by an admin. Collected and SoldOut are final.
contract WarehouseReceipt is AccessGuarded {
    enum Status {
        None,
        Issued,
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

    /// @notice What the holder keeps the crop for. NotChosen until they say.
    enum Purpose {
        NotChosen,
        ForSale, // may be sold on the exchange or collected
        NewLoan, // pledged for a loan the seller applies for
        LoanSettlement // to settle a loan the seller already owes WeGro
    }

    enum QcStatus {
        None,
        Issued, // waiting for the operator's intake
        Used, // the receipt it was taken in under is `receiptId`
        Withdrawn // taken back by an inspector of the site, unused
    }

    /// @notice A quality certificate: an inspector of the site checked the
    /// crop a seller brought and found it meets a standard product of the site.
    struct QualityCheck {
        bytes32 siteId;
        bytes32 owner; // the seller who brought the crop
        bytes32 productId;
        uint256 quantity; // weighed by the inspector, whole units
        uint256 unitSize; // kg in one warehouse unit of this crop, as the inspector decided
        uint64 issuedAt;
        uint64 validUntil; // the operator takes it in by then
        bytes32 detailsHash; // the QC record: readings, bags, notes
        bytes32 inspectorId;
        QcStatus status;
        bytes32 receiptId; // once used
    }

    enum ReleaseStatus {
        None,
        Requested, // kilograms set aside, waiting for the operator
        HandedOver, // the operator recorded the hand-over; the holder confirms
        Disputed, // waiting for an admin
        Closed, // the kilograms left the receipt
        Cancelled // taken back by the holder, or by an admin: nothing left
    }

    /// @notice A holder's request to collect kilograms of a receipt. Its id is
    /// chosen by the caller.
    struct Release {
        bytes32 receiptId;
        bytes32 holder; // the receipt's holder, who asked
        uint256 quantity; // asked for, whole units
        bytes32 collectorHash; // who collects (the holder or someone named), kept off the ledger
        uint256 handedOver; // recorded by the operator; what left, once Closed
        bytes32 handoverHash; // the operator's record: weighing, vehicle, bags
        bytes32 operatorId;
        ReleaseStatus status;
    }

    /// @notice Contracts allowed to hold and move receipts' kilograms (the order book).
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
    mapping(bytes32 qcId => QualityCheck) private _qualityChecks;
    mapping(bytes32 receiptId => Recheck) private _rechecks;
    /// @notice The standard products receipts are issued for; set once.
    ProductRegistry public products;
    /// @notice Who acts for a lender on the crop it holds (the loan book).
    ILenderDesk public lenderDesk;
    /// @notice A warehouse unit is a fixed floor space; how many kg of a crop
    /// it holds is decided by the inspector at the QC, within these bounds.
    uint256 public constant MIN_UNIT_SIZE = 10;
    uint256 public constant MAX_UNIT_SIZE = 200;
    /// @notice Kg in one unit of a receipt's crop, from its QC; its parts keep
    /// it. Everything of a receipt moves in whole units of it.
    mapping(bytes32 receiptId => uint256) public unitSizeOf;
    /// @notice Kilograms of a receipt held for open sell orders in the order
    /// book (a linked contract): they can't be moved by anything else or
    /// asked to be collected.
    mapping(bytes32 receiptId => uint256) public lockedQuantity;
    /// @notice Kilograms of a receipt set aside for its open release: they
    /// can't be held for orders or moved.
    mapping(bytes32 receiptId => uint256) public releasingQuantity;
    /// @notice A receipt's open release (requested, handed over or disputed), or zero.
    mapping(bytes32 receiptId => bytes32 releaseId) public openRelease;
    mapping(bytes32 releaseId => Release) private _releases;
    /// @notice What each receipt's crop is for, as its holder chose.
    mapping(bytes32 receiptId => Purpose) public purposeOf;
    /// @notice New Loan receipts a linked contract (the loan book) holds for
    /// a loan applied for or open: their holder can't change what they are for.
    mapping(bytes32 receiptId => bool) public pledged;

    event SiteRegistered(bytes32 indexed siteId, bytes32 detailsHash);
    event SiteUpdated(bytes32 indexed siteId, bytes32 detailsHash);
    event SiteClosedSet(bytes32 indexed siteId, bool closed);
    event OperatorAssigned(bytes32 indexed operatorId, bytes32 indexed siteId);
    event InspectorAssigned(bytes32 indexed inspectorId, bytes32 indexed siteId, bool assigned);
    event LinkedContractSet(address indexed account, bool allowed);
    event ProductRegistrySet(address registry);
    event LenderDeskSet(address desk);
    event QualityCheckIssued(
        bytes32 indexed qcId,
        bytes32 indexed siteId,
        bytes32 indexed owner,
        bytes32 productId,
        uint256 quantity,
        uint256 unitSize,
        uint64 validUntil,
        bytes32 detailsHash,
        bytes32 inspectorId
    );
    event QualityCheckWithdrawn(bytes32 indexed qcId, bytes32 indexed inspectorId, bytes32 reasonHash);
    /// @notice The operator took the QC's crop in: `receiptId` is issued.
    event QualityCheckUsed(bytes32 indexed qcId, bytes32 indexed receiptId, bytes32 indexed operatorId);
    event RecheckRecorded(bytes32 indexed receiptId, uint64 newExpiresAt, bytes32 recheckHash, bytes32 recordedBy);
    event RecheckRejected(bytes32 indexed receiptId, bytes32 indexed inspectorId, bytes32 reasonHash);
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
    /// @notice Part of a receipt now held by someone else, as a receipt of its own
    /// that can be traded again or collected.
    event PartTransferred(bytes32 indexed parentId, bytes32 indexed childId, bytes32 indexed to, uint256 quantity);
    event ReleaseRequested(
        bytes32 indexed releaseId, bytes32 indexed receiptId, bytes32 indexed holder, uint256 quantity, bytes32 collectorHash
    );
    event HandoverRecorded(
        bytes32 indexed releaseId, bytes32 indexed receiptId, uint256 quantity, bytes32 handoverHash, bytes32 operatorId
    );
    event ReleaseDisputed(bytes32 indexed releaseId, bytes32 indexed receiptId, bytes32 reasonHash, bytes32 raisedBy);
    /// @dev `by` is the holder confirming, or the admin settling a dispute (with a reason).
    event ReleaseClosed(
        bytes32 indexed releaseId, bytes32 indexed receiptId, uint256 quantity, bytes32 by, bytes32 reasonHash
    );
    /// @dev `by` is the holder taking it back (no reason), or the admin settling a dispute.
    event ReleaseCancelled(bytes32 indexed releaseId, bytes32 indexed receiptId, bytes32 by, bytes32 reasonHash);
    event PurposeChosen(bytes32 indexed receiptId, bytes32 indexed holder, Purpose purpose);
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
    error QualityCheckExists(bytes32 qcId);
    error WrongQcStatus(bytes32 qcId, QcStatus status);
    error QualityCheckExpired(bytes32 qcId);
    error NotWholeUnits(uint256 quantity);
    error InvalidUnitSize(uint256 unitSize);
    error RecheckPending(bytes32 receiptId);
    error NoRecheckPending(bytes32 receiptId);
    error NotHolder(address account);
    error ReleaseExists(bytes32 releaseId);
    error ReleaseOpen(bytes32 receiptId, bytes32 releaseId);
    error WrongReleaseStatus(bytes32 releaseId, ReleaseStatus status);
    error NotForSale(bytes32 receiptId, Purpose purpose);
    error PurposeNotAllowed(bytes32 receiptId, Purpose from, Purpose to);
    error PartsHeld(bytes32 receiptId, uint256 locked, uint256 releasing);
    error ReceiptPledged(bytes32 receiptId);
    error NotPledged(bytes32 receiptId);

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

    /// @notice Link the loan book, which says who acts for a lender on the
    /// receipts it holds.
    function setLenderDesk(ILenderDesk desk) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (address(desk) == address(0)) revert ZeroValue();
        lenderDesk = desk;
        emit LenderDeskSet(address(desk));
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

    /// @notice A quality inspector of the site checks crop a verified seller
    /// brought, weighs it, and issues a QC for a standard product of the site.
    /// They decide how many kg of it one warehouse unit holds (`unitSize`);
    /// the weight is a whole number of units. Whether the crop meets the
    /// product's quality limits is checked by the backend and fingerprinted
    /// in `detailsHash`.
    function issueQualityCheck(
        bytes32 qcId,
        bytes32 siteId,
        bytes32 owner,
        bytes32 productId,
        uint256 quantity,
        uint256 unitSize,
        uint64 validUntil,
        bytes32 detailsHash
    ) external {
        bytes32 inspectorId = _siteInspector(siteId);
        if (qcId == bytes32(0) || productId == bytes32(0) || quantity == 0 || detailsHash == bytes32(0)) {
            revert ZeroValue();
        }
        if (_qualityChecks[qcId].status != QcStatus.None) revert QualityCheckExists(qcId);
        if (unitSize < MIN_UNIT_SIZE || unitSize > MAX_UNIT_SIZE) revert InvalidUnitSize(unitSize);
        if (quantity % unitSize != 0) revert NotWholeUnits(quantity);
        if (validUntil <= block.timestamp) revert InvalidExpiry(validUntil);
        if (siteClosed[siteId]) revert SiteIsClosed(siteId);
        if (!registry.isVerifiedAs(owner, Roles.SELLER)) revert NotASeller(owner);
        _productAt(productId, siteId);

        _qualityChecks[qcId] = QualityCheck({
            siteId: siteId,
            owner: owner,
            productId: productId,
            quantity: quantity,
            unitSize: unitSize,
            issuedAt: uint64(block.timestamp),
            validUntil: validUntil,
            detailsHash: detailsHash,
            inspectorId: inspectorId,
            status: QcStatus.Issued,
            receiptId: bytes32(0)
        });
        emit QualityCheckIssued(qcId, siteId, owner, productId, quantity, unitSize, validUntil, detailsHash, inspectorId);
    }

    /// @notice An inspector of the site takes back a QC not yet used (a wrong
    /// weight, the wrong seller); the reason is kept off the ledger.
    function withdrawQualityCheck(bytes32 qcId, bytes32 reasonHash) external {
        QualityCheck storage q = _issuedQc(qcId);
        bytes32 inspectorId = _siteInspector(q.siteId);
        if (reasonHash == bytes32(0)) revert ZeroValue();
        q.status = QcStatus.Withdrawn;
        emit QualityCheckWithdrawn(qcId, inspectorId, reasonHash);
    }

    /// @notice An operator of the QC's site takes its crop in: the seller's
    /// receipt is issued at once, for the QC's product, weight and unit size.
    /// Inspectors and operators are different people, so it takes two.
    /// `detailsHash` fingerprints the intake record (the QC, lots, notes).
    function recordIntake(bytes32 receiptId, bytes32 qcId, uint64 expiresAt, bytes32 detailsHash)
        external
        onlyRole(Roles.WAREHOUSE)
    {
        if (receiptId == bytes32(0) || detailsHash == bytes32(0)) revert ZeroValue();
        if (_receipts[receiptId].status != Status.None) revert ReceiptExists(receiptId);
        QualityCheck storage q = _issuedQc(qcId);
        if (block.timestamp > q.validUntil) revert QualityCheckExpired(qcId);
        if (expiresAt <= block.timestamp) revert InvalidExpiry(expiresAt);
        bytes32 operatorId = _callerId();
        if (siteOf[operatorId] != q.siteId) revert NotSiteOperator(msg.sender);
        if (siteClosed[q.siteId]) revert SiteIsClosed(q.siteId);
        if (!registry.isVerifiedAs(q.owner, Roles.SELLER)) revert NotASeller(q.owner);
        bytes32 produceCode = _productAt(q.productId, q.siteId);

        q.status = QcStatus.Used;
        q.receiptId = receiptId;
        _receipts[receiptId] = Receipt({
            siteId: q.siteId,
            owner: q.owner,
            produceCode: produceCode,
            quantity: q.quantity,
            detailsHash: detailsHash,
            issuedAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            status: Status.Issued,
            parentId: bytes32(0),
            productId: q.productId
        });
        unitSizeOf[receiptId] = q.unitSize;
        emit QualityCheckUsed(qcId, receiptId, operatorId);
        emit ReceiptIssued(receiptId, q.siteId, q.owner, produceCode, q.quantity, expiresAt, detailsHash, operatorId);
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

    // --- Moving kilograms (linked contracts) ---

    // --- What the crop is for ---

    /// @notice The holder of an issued receipt says what its crop is for. A new
    /// receipt may become anything; For Sale may become a loan choice once
    /// nothing of it is held for orders or set aside for collection; New Loan
    /// may go back to For Sale. Loan Settlement stays until it is settled. Only
    /// a verified seller chooses a loan.
    function choosePurpose(bytes32 receiptId, Purpose purpose) external {
        Receipt storage r = _existing(receiptId);
        if (r.status != Status.Issued) revert WrongStatus(receiptId, r.status);
        bytes32 holder = _callerId();
        if (holder != r.owner || !_isTrader(holder)) revert NotHolder(msg.sender);
        Purpose from = purposeOf[receiptId];
        bool loan = purpose == Purpose.NewLoan || purpose == Purpose.LoanSettlement;
        bool allowed = from == Purpose.NotChosen
            ? purpose != Purpose.NotChosen
            : from == Purpose.ForSale ? loan : from == Purpose.NewLoan && purpose == Purpose.ForSale;
        if (!allowed) revert PurposeNotAllowed(receiptId, from, purpose);
        if (pledged[receiptId]) revert ReceiptPledged(receiptId);
        if (loan && !registry.isVerifiedAs(holder, Roles.SELLER)) revert NotASeller(holder);
        uint256 locked = lockedQuantity[receiptId];
        uint256 releasing = releasingQuantity[receiptId];
        if (locked != 0 || releasing != 0) revert PartsHeld(receiptId, locked, releasing);
        purposeOf[receiptId] = purpose;
        emit PurposeChosen(receiptId, holder, purpose);
    }

    // --- Loans ---

    /// @notice A linked contract (the loan book) holds an issued New Loan
    /// receipt for a loan, one loan at a time.
    function pledge(bytes32 receiptId) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage r = _existing(receiptId);
        if (r.status != Status.Issued) revert WrongStatus(receiptId, r.status);
        Purpose p = purposeOf[receiptId];
        if (p != Purpose.NewLoan) revert PurposeNotAllowed(receiptId, p, Purpose.NewLoan);
        if (pledged[receiptId]) revert ReceiptPledged(receiptId);
        pledged[receiptId] = true;
    }

    /// @notice A linked contract lets a pledged receipt go: with the loan
    /// repaid it is For Sale again; an application turned down or withdrawn
    /// leaves it New Loan.
    function releasePledge(bytes32 receiptId, bool backToSale) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        if (!pledged[receiptId]) revert NotPledged(receiptId);
        pledged[receiptId] = false;
        if (backToSale) {
            purposeOf[receiptId] = Purpose.ForSale;
            emit PurposeChosen(receiptId, _receipts[receiptId].owner, Purpose.ForSale);
        }
    }

    /// @notice A linked contract hands a pledged receipt, all of it, to the
    /// lender of a loan not repaid in time.
    function seize(bytes32 receiptId, bytes32 to) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        if (!pledged[receiptId]) revert NotPledged(receiptId);
        if (to == bytes32(0)) revert InvalidRecipient(to);
        pledged[receiptId] = false;
        Receipt storage r = _receipts[receiptId];
        bytes32 from = r.owner;
        r.owner = to;
        // The lender's own crop now: for it to sell or collect.
        purposeOf[receiptId] = Purpose.ForSale;
        emit ReceiptTransferred(receiptId, from, to, msg.sender);
        emit PurposeChosen(receiptId, to, Purpose.ForSale);
    }

    // --- Loan settlements ---

    /// @notice A linked contract (the loan book) takes `quantity` kg, in whole
    /// units, of an issued Loan Settlement receipt for `to` (WeGro), settling
    /// a loan its holder owes. All of it moves the receipt itself; a part
    /// splits off as a new receipt held by `to`, and the rest stays the
    /// holder's, For Sale. Either way what `to` holds is For Sale, its own
    /// crop to sell or collect.
    function takeForSettlement(bytes32 receiptId, uint256 quantity, bytes32 to) external returns (bytes32 takenId) {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage r = _settling(receiptId);
        bytes32 from = r.owner;
        if (to == bytes32(0) || to == from) revert InvalidRecipient(to);
        if (quantity == 0 || quantity > r.quantity) revert InvalidQuantity(quantity, r.quantity);
        if (quantity % unitSizeOf[receiptId] != 0) revert NotWholeUnits(quantity);
        if (quantity == r.quantity) {
            r.owner = to;
            purposeOf[receiptId] = Purpose.ForSale;
            emit ReceiptTransferred(receiptId, from, to, msg.sender);
            emit PurposeChosen(receiptId, to, Purpose.ForSale);
            return receiptId;
        }
        takenId = keccak256(abi.encode(receiptId, ++splitCount[receiptId]));
        _receipts[takenId] = Receipt({
            siteId: r.siteId,
            owner: to,
            produceCode: r.produceCode,
            quantity: quantity,
            detailsHash: r.detailsHash,
            issuedAt: uint64(block.timestamp),
            expiresAt: r.expiresAt,
            status: Status.Issued,
            parentId: receiptId,
            productId: r.productId
        });
        unitSizeOf[takenId] = unitSizeOf[receiptId];
        // WeGro's own crop now: for it to sell or collect.
        purposeOf[takenId] = Purpose.ForSale;
        r.quantity -= quantity;
        purposeOf[receiptId] = Purpose.ForSale;
        emit PartTransferred(receiptId, takenId, to, quantity);
        emit ReceiptTransferred(takenId, from, to, msg.sender);
        emit PurposeChosen(takenId, to, Purpose.ForSale);
        emit PurposeChosen(receiptId, from, Purpose.ForSale);
    }

    /// @notice A linked contract (the loan book) hands a Loan Settlement
    /// receipt back to its holder, who owes WeGro nothing: Not Chosen, for
    /// them to choose again.
    function returnForChoice(bytes32 receiptId) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage r = _settling(receiptId);
        purposeOf[receiptId] = Purpose.NotChosen;
        emit PurposeChosen(receiptId, r.owner, Purpose.NotChosen);
    }

    /// @dev An issued receipt its holder chose for Loan Settlement.
    function _settling(bytes32 receiptId) private view returns (Receipt storage r) {
        r = _existing(receiptId);
        if (r.status != Status.Issued) revert WrongStatus(receiptId, r.status);
        Purpose p = purposeOf[receiptId];
        if (p != Purpose.LoanSettlement) revert PurposeNotAllowed(receiptId, p, Purpose.LoanSettlement);
    }

    // --- Transfers ---

    /// @notice A linked contract (the order book) moves `quantity`, in whole units,
    /// of an issued, unexpired receipt to `to`, a verified buyer or seller other
    /// than its holder: a new receipt of the same product, warehouse, intake and
    /// term, held by `to`, issued like any other. Only kilograms not held for
    /// orders or set aside for collection. The rest stays; at 0 the receipt is SoldOut.
    function transferPart(bytes32 receiptId, uint256 quantity, bytes32 to) external returns (bytes32 childId) {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage parent = _transferable(receiptId);
        _requireForSale(receiptId);
        uint256 free = _free(receiptId, parent);
        if (quantity == 0 || quantity > free) revert InvalidQuantity(quantity, free);
        return _transfer(receiptId, parent, quantity, to);
    }

    /// @notice A linked contract (the order book) moves kilograms it held for a
    /// sell order to the buyer, as `transferPart` does: the trade settles.
    function transferLocked(bytes32 receiptId, uint256 quantity, bytes32 to) external returns (bytes32 childId) {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        // Sold while in its term: it completes even if the term has ended since.
        Receipt storage parent = _existing(receiptId);
        if (parent.status != Status.Issued) revert WrongStatus(receiptId, parent.status);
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
        if (quantity % unitSizeOf[receiptId] != 0) revert NotWholeUnits(quantity);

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
        unitSizeOf[childId] = unitSizeOf[receiptId];
        // Bought crop is for sale until its new holder says otherwise.
        purposeOf[childId] = Purpose.ForSale;
        parent.quantity -= quantity;
        if (parent.quantity == 0) parent.status = Status.SoldOut;

        emit PartTransferred(receiptId, childId, to, quantity);
        emit ReceiptTransferred(childId, parent.owner, to, msg.sender);
    }

    /// @notice A linked contract (the order book) holds `quantity` kg of an
    /// issued, unexpired receipt for a sell order, in whole units, out of what
    /// is neither held already nor set aside for collection.
    function lockUnits(bytes32 receiptId, uint256 quantity) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage r = _transferable(receiptId);
        _requireForSale(receiptId);
        if (quantity % unitSizeOf[receiptId] != 0) revert NotWholeUnits(quantity);
        uint256 free = _free(receiptId, r);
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

    /// @notice The holder (or, for a lender's receipt, who acts for the
    /// lender) asks to collect `quantity` kg (whole units) of an issued
    /// receipt, past its term or not, out of what is not held for orders;
    /// they are set aside at once. `collectorHash` fingerprints who will
    /// collect. One open release per receipt.
    function requestRelease(bytes32 releaseId, bytes32 receiptId, uint256 quantity, bytes32 collectorHash) external {
        Receipt storage r = _existing(receiptId);
        if (r.status != Status.Issued) revert WrongStatus(receiptId, r.status);
        bytes32 holder = r.owner;
        _holderSide(holder);
        _requireForSale(receiptId);
        if (releaseId == bytes32(0) || collectorHash == bytes32(0)) revert ZeroValue();
        if (_releases[releaseId].status != ReleaseStatus.None) revert ReleaseExists(releaseId);
        bytes32 open = openRelease[receiptId];
        if (open != bytes32(0)) revert ReleaseOpen(receiptId, open);
        if (quantity % unitSizeOf[receiptId] != 0) revert NotWholeUnits(quantity);
        uint256 free = _free(receiptId, r);
        if (quantity == 0 || quantity > free) revert InvalidQuantity(quantity, free);

        _releases[releaseId] = Release({
            receiptId: receiptId,
            holder: holder,
            quantity: quantity,
            collectorHash: collectorHash,
            handedOver: 0,
            handoverHash: bytes32(0),
            operatorId: bytes32(0),
            status: ReleaseStatus.Requested
        });
        releasingQuantity[receiptId] = quantity;
        openRelease[receiptId] = releaseId;
        emit ReleaseRequested(releaseId, receiptId, holder, quantity, collectorHash);
    }

    /// @notice The holder takes back a release nothing was handed over for yet.
    function cancelRelease(bytes32 releaseId) external {
        Release storage rel = _release(releaseId, ReleaseStatus.Requested);
        _requireHolder(rel);
        _end(rel, ReleaseStatus.Cancelled);
        emit ReleaseCancelled(releaseId, rel.receiptId, rel.holder, bytes32(0));
    }

    /// @notice An operator of the receipt's site records what was handed over:
    /// whole units, at most what was asked for. The holder then confirms it.
    function recordHandover(bytes32 releaseId, uint256 quantity, bytes32 handoverHash) external {
        Release storage rel = _release(releaseId, ReleaseStatus.Requested);
        bytes32 operatorId = _siteOperator(_receipts[rel.receiptId].siteId);
        if (handoverHash == bytes32(0)) revert ZeroValue();
        if (quantity % unitSizeOf[rel.receiptId] != 0) revert NotWholeUnits(quantity);
        if (quantity == 0 || quantity > rel.quantity) revert InvalidQuantity(quantity, rel.quantity);
        rel.handedOver = quantity;
        rel.handoverHash = handoverHash;
        rel.operatorId = operatorId;
        rel.status = ReleaseStatus.HandedOver;
        emit HandoverRecorded(releaseId, rel.receiptId, quantity, handoverHash, operatorId);
    }

    /// @notice The holder confirms the hand-over: the kilograms leave the
    /// receipt, and what was asked for but not handed over is free again.
    function confirmRelease(bytes32 releaseId) external {
        Release storage rel = _release(releaseId, ReleaseStatus.HandedOver);
        _requireHolder(rel);
        _close(releaseId, rel, rel.handedOver, rel.holder, bytes32(0));
    }

    /// @notice The holder or an operator of the site disputes an open release
    /// (before or after the hand-over is recorded); an admin settles it.
    function disputeRelease(bytes32 releaseId, bytes32 reasonHash) external {
        Release storage rel = _releases[releaseId];
        if (rel.status != ReleaseStatus.Requested && rel.status != ReleaseStatus.HandedOver) {
            revert WrongReleaseStatus(releaseId, rel.status);
        }
        bytes32 by = _callerId();
        bool holderSide = (by != bytes32(0) && by == rel.holder)
            || (address(lenderDesk) != address(0) && lenderDesk.actsFor(rel.holder, msg.sender));
        if (!holderSide) _siteOperator(_receipts[rel.receiptId].siteId);
        if (reasonHash == bytes32(0)) revert ZeroValue();
        rel.status = ReleaseStatus.Disputed;
        emit ReleaseDisputed(releaseId, rel.receiptId, reasonHash, by);
    }

    /// @notice An admin settles a dispute: `quantity` kg (whole units, at most
    /// what was asked for) left the warehouse, or 0 for none (cancelled).
    function resolveRelease(bytes32 releaseId, uint256 quantity, bytes32 reasonHash) external onlyRole(Roles.ADMIN) {
        Release storage rel = _release(releaseId, ReleaseStatus.Disputed);
        if (reasonHash == bytes32(0)) revert ZeroValue();
        if (quantity % unitSizeOf[rel.receiptId] != 0) revert NotWholeUnits(quantity);
        if (quantity > rel.quantity) revert InvalidQuantity(quantity, rel.quantity);
        bytes32 adminId = _callerId();
        if (quantity == 0) {
            _end(rel, ReleaseStatus.Cancelled);
            emit ReleaseCancelled(releaseId, rel.receiptId, adminId, reasonHash);
        } else {
            _close(releaseId, rel, quantity, adminId, reasonHash);
        }
    }

    // --- Views ---

    function getReceipt(bytes32 receiptId) external view returns (Receipt memory) {
        return _receipts[receiptId];
    }

    function getRecheck(bytes32 receiptId) external view returns (Recheck memory) {
        return _rechecks[receiptId];
    }

    function getRelease(bytes32 releaseId) external view returns (Release memory) {
        return _releases[releaseId];
    }

    function getQualityCheck(bytes32 qcId) external view returns (QualityCheck memory) {
        return _qualityChecks[qcId];
    }

    function ownerOf(bytes32 receiptId) external view returns (bytes32) {
        return _receipts[receiptId].owner;
    }

    // --- Internals ---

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

    function _issuedQc(bytes32 qcId) private view returns (QualityCheck storage q) {
        q = _qualityChecks[qcId];
        if (q.status != QcStatus.Issued) revert WrongQcStatus(qcId, q.status);
    }

    /// @dev The product must be registered at `siteId`. Returns its crop.
    function _productAt(bytes32 productId, bytes32 siteId) private view returns (bytes32 produceCode) {
        if (address(products) == address(0)) revert ProductRegistryNotSet();
        (ProductRegistry.Product memory p, ) = products.getProduct(productId);
        if (p.siteId != siteId) revert ProductNotAtSite(productId, siteId);
        return p.produceCode;
    }

    /// @dev Issued (not collected or sold out) and not expired.
    function _transferable(bytes32 receiptId) private view returns (Receipt storage r) {
        r = _existing(receiptId);
        if (r.status != Status.Issued) revert WrongStatus(receiptId, r.status);
        if (block.timestamp >= r.expiresAt) revert ReceiptExpired(receiptId);
    }

    /// @dev Only crop For Sale is sold or collected.
    function _requireForSale(bytes32 receiptId) private view {
        Purpose p = purposeOf[receiptId];
        if (p != Purpose.ForSale) revert NotForSale(receiptId, p);
    }

    /// @dev Kilograms neither held for orders nor set aside for collection.
    function _free(bytes32 receiptId, Receipt storage r) private view returns (uint256) {
        return r.quantity - lockedQuantity[receiptId] - releasingQuantity[receiptId];
    }

    function _release(bytes32 releaseId, ReleaseStatus status) private view returns (Release storage rel) {
        rel = _releases[releaseId];
        if (rel.status != status) revert WrongReleaseStatus(releaseId, rel.status);
    }

    /// @dev The caller must be the release's holder, or act for it as a lender.
    function _requireHolder(Release storage rel) private view {
        _holderSide(rel.holder);
    }

    /// @dev The caller is `holder`, a verified buyer or seller, or acts for
    /// it as a lender (WeGro, a partner bank) on the crop it holds.
    function _holderSide(bytes32 holder) private view returns (bytes32 by) {
        by = _callerId();
        if (by != bytes32(0) && by == holder && _isTrader(by)) return by;
        if (address(lenderDesk) != address(0) && lenderDesk.actsFor(holder, msg.sender)) return by;
        revert NotHolder(msg.sender);
    }

    /// @dev The release is over: its kilograms are no longer set aside.
    function _end(Release storage rel, ReleaseStatus status) private {
        rel.status = status;
        delete releasingQuantity[rel.receiptId];
        delete openRelease[rel.receiptId];
    }

    /// @dev `quantity` kg left the warehouse: the receipt shrinks, Collected at 0.
    function _close(bytes32 releaseId, Release storage rel, uint256 quantity, bytes32 by, bytes32 reasonHash) private {
        _end(rel, ReleaseStatus.Closed);
        rel.handedOver = quantity;
        Receipt storage r = _receipts[rel.receiptId];
        r.quantity -= quantity;
        if (r.quantity == 0) r.status = Status.Collected;
        emit ReleaseClosed(releaseId, rel.receiptId, quantity, by, reasonHash);
    }

    function _existing(bytes32 receiptId) private view returns (Receipt storage r) {
        r = _receipts[receiptId];
        if (r.status == Status.None) revert ReceiptNotFound(receiptId);
    }
}
