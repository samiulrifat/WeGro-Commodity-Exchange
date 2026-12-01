// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";

/// @title WarehouseReceipt
/// @notice One-of-a-kind receipts for stored crops and spices. An operator of an
/// approved warehouse site issues a receipt to the seller who deposited the crop.
/// Ownership moves only through a sale in TradeLedger (a linked contract): a paid
/// sale splits off a child receipt for the sold quantity, owned by the buyer; the
/// listed receipt shrinks, and is SoldOut at 0. Only an operator of the issuing site
/// can extend a receipt or collect an unsold one; a sold receipt is collected through
/// TradeLedger's delivery. Collected is final.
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

    event SiteRegistered(bytes32 indexed siteId, bytes32 detailsHash);
    event SiteUpdated(bytes32 indexed siteId, bytes32 detailsHash);
    event SiteClosedSet(bytes32 indexed siteId, bool closed);
    event OperatorAssigned(bytes32 indexed operatorId, bytes32 indexed siteId);
    event InspectorAssigned(bytes32 indexed inspectorId, bytes32 indexed siteId, bool assigned);
    event LinkedContractSet(address indexed account, bool allowed);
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
    event ReceiptCollected(bytes32 indexed receiptId, bytes32 collectedBy);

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

    constructor(AccessRegistry registry_) AccessGuarded(registry_) {}

    // --- Setup ---

    function setLinkedContract(address account, bool allowed) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (account == address(0)) revert ZeroValue();
        isLinkedContract[account] = allowed;
        emit LinkedContractSet(account, allowed);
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

    /// @notice Record intake and issue a receipt to the depositing seller. Whether the
    /// produce can be stored at all (not perishable) is checked by the backend.
    function issueReceipt(
        bytes32 receiptId,
        bytes32 owner,
        bytes32 produceCode,
        uint256 quantity,
        uint64 expiresAt,
        bytes32 detailsHash
    ) external onlyRole(Roles.WAREHOUSE) {
        if (receiptId == bytes32(0) || produceCode == bytes32(0) || quantity == 0 || detailsHash == bytes32(0)) {
            revert ZeroValue();
        }
        if (_receipts[receiptId].status != Status.None) revert ReceiptExists(receiptId);
        if (expiresAt <= block.timestamp) revert InvalidExpiry(expiresAt);
        bytes32 operatorId = _callerId();
        bytes32 siteId = siteOf[operatorId];
        if (siteId == bytes32(0)) revert NotSiteOperator(msg.sender);
        if (siteClosed[siteId]) revert SiteIsClosed(siteId);
        if (!registry.isVerifiedAs(owner, Roles.SELLER)) revert NotASeller(owner);

        _receipts[receiptId] = Receipt({
            siteId: siteId,
            owner: owner,
            produceCode: produceCode,
            quantity: quantity,
            detailsHash: detailsHash,
            issuedAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            status: Status.Issued,
            parentId: bytes32(0)
        });
        emit ReceiptIssued(receiptId, siteId, owner, produceCode, quantity, expiresAt, detailsHash, operatorId);
    }

    /// @notice Extend the storage term after a quality re-check.
    function extendExpiry(bytes32 receiptId, uint64 newExpiresAt, bytes32 recheckHash) external {
        Receipt storage r = _existing(receiptId);
        bytes32 operatorId = _siteOperator(r.siteId);
        if (r.status == Status.Collected || r.status == Status.SoldOut) revert WrongStatus(receiptId, r.status);
        if (recheckHash == bytes32(0)) revert ZeroValue();
        if (newExpiresAt <= r.expiresAt || newExpiresAt <= block.timestamp) revert InvalidExpiry(newExpiresAt);
        r.expiresAt = newExpiresAt;
        emit ExpiryExtended(receiptId, newExpiresAt, recheckHash, operatorId);
    }

    // --- Sales (linked contracts) ---

    /// @notice Lock a receipt for a sale listing, or release it.
    function setListed(bytes32 receiptId, bool listed) external {
        if (!isLinkedContract[msg.sender]) revert NotAuthorized(msg.sender);
        Receipt storage r = listed ? _transferable(receiptId) : _existing(receiptId);
        if (!listed && r.status != Status.Listed) revert WrongStatus(receiptId, r.status);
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
            parentId: receiptId
        });
        parent.quantity -= quantity;
        if (parent.quantity == 0) parent.status = Status.SoldOut;

        emit ReceiptSplit(receiptId, childId, buyerId, quantity);
        emit ReceiptTransferred(childId, parent.owner, buyerId, msg.sender);
    }

    // --- Collection ---

    /// @notice Unsold goods left the warehouse (e.g. withdrawn by the owner). Final.
    function markCollected(bytes32 receiptId) external {
        Receipt storage r = _existing(receiptId);
        bytes32 operatorId = _siteOperator(r.siteId);
        if (r.status != Status.Issued) revert WrongStatus(receiptId, r.status);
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

    /// @dev Issued (not listed, sold or collected) and not expired.
    function _transferable(bytes32 receiptId) private view returns (Receipt storage r) {
        r = _existing(receiptId);
        if (r.status != Status.Issued) revert WrongStatus(receiptId, r.status);
        if (block.timestamp >= r.expiresAt) revert ReceiptExpired(receiptId);
    }

    function _existing(bytes32 receiptId) private view returns (Receipt storage r) {
        r = _receipts[receiptId];
        if (r.status == Status.None) revert ReceiptNotFound(receiptId);
    }
}
