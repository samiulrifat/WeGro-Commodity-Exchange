// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";
import {WarehouseReceipt} from "../warehouse/WarehouseReceipt.sol";

/// @title ProductRegistry
/// @notice The exchange's standard products and the terms the contracts trade
/// them under. A product is a crop of one quality at one warehouse site: its
/// crop, site and quality (in the details fingerprint) never change, as a
/// different quality or place is a different product. Its terms (lot size, the
/// price unit, tick, daily price limit, and whether it trades) change by admins,
/// each change a new numbered version; earlier versions stay readable, so an
/// order keeps the terms it was placed under. Quantities are in the crop's
/// unit, money in poisha.
contract ProductRegistry is AccessGuarded {
    /// @notice What orders follow. A lot is `lotSize` units of the crop;
    /// prices are per `priceUnitSize` units, in steps of `tick` poisha, within
    /// `priceLimitBps` (basis points) of the previous day's close.
    struct Terms {
        uint64 lotSize;
        uint64 priceUnitSize;
        uint64 tick;
        uint16 priceLimitBps;
        bool active;
    }

    struct Product {
        bytes32 produceCode;
        bytes32 siteId;
        /// @notice Fingerprint of the full catalog entry (names, variety,
        /// quality limits and terms) as of the latest version.
        bytes32 detailsHash;
        /// @notice Latest version; 0 = never registered.
        uint32 version;
    }

    uint16 public constant MAX_PRICE_LIMIT_BPS = 10_000;

    WarehouseReceipt public immutable warehouse;

    mapping(bytes32 productId => Product) private _products;
    mapping(bytes32 productId => mapping(uint32 version => Terms)) private _terms;

    event ProductRegistered(
        bytes32 indexed productId,
        bytes32 indexed produceCode,
        bytes32 indexed siteId
    );
    event ProductTermsSet(
        bytes32 indexed productId,
        uint32 version,
        uint64 lotSize,
        uint64 priceUnitSize,
        uint64 tick,
        uint16 priceLimitBps,
        bool active,
        bytes32 detailsHash
    );

    error ZeroDependency();
    error ZeroValue();
    error ProductExists(bytes32 productId);
    error ProductNotFound(bytes32 productId);
    error InvalidTerms();
    error SiteNotFound(bytes32 siteId);
    error SiteIsClosed(bytes32 siteId);
    error TermsUnchanged(bytes32 productId);

    constructor(AccessRegistry registry_, WarehouseReceipt warehouse_) AccessGuarded(registry_) {
        if (address(warehouse_) == address(0)) revert ZeroDependency();
        warehouse = warehouse_;
    }

    /// @notice A new product at an open warehouse site, with its first terms (version 1).
    function registerProduct(
        bytes32 productId,
        bytes32 produceCode,
        bytes32 siteId,
        Terms calldata terms,
        bytes32 detailsHash
    ) external onlyRole(Roles.ADMIN) {
        if (productId == bytes32(0) || produceCode == bytes32(0) || detailsHash == bytes32(0)) revert ZeroValue();
        if (_products[productId].version != 0) revert ProductExists(productId);
        if (warehouse.siteDetails(siteId) == bytes32(0)) revert SiteNotFound(siteId);
        if (warehouse.siteClosed(siteId)) revert SiteIsClosed(siteId);
        _check(terms);
        _products[productId] = Product({produceCode: produceCode, siteId: siteId, detailsHash: detailsHash, version: 0});
        emit ProductRegistered(productId, produceCode, siteId);
        _setTerms(productId, terms, detailsHash);
    }

    /// @notice New terms (or a pause or resume) as the next version. The
    /// crop, site and quality stay; `detailsHash` covers the whole entry.
    function setTerms(bytes32 productId, Terms calldata terms, bytes32 detailsHash) external onlyRole(Roles.ADMIN) {
        Product storage p = _products[productId];
        if (p.version == 0) revert ProductNotFound(productId);
        if (detailsHash == bytes32(0)) revert ZeroValue();
        _check(terms);
        Terms storage current = _terms[productId][p.version];
        if (
            detailsHash == p.detailsHash && terms.lotSize == current.lotSize
                && terms.priceUnitSize == current.priceUnitSize && terms.tick == current.tick
                && terms.priceLimitBps == current.priceLimitBps && terms.active == current.active
        ) revert TermsUnchanged(productId);
        _setTerms(productId, terms, detailsHash);
    }

    function getProduct(bytes32 productId) external view returns (Product memory product, Terms memory terms) {
        product = _products[productId];
        if (product.version == 0) revert ProductNotFound(productId);
        terms = _terms[productId][product.version];
    }

    /// @notice The terms as they were at `version` (an order's, say).
    function termsAt(bytes32 productId, uint32 version) external view returns (Terms memory) {
        if (version == 0 || version > _products[productId].version) revert ProductNotFound(productId);
        return _terms[productId][version];
    }

    function _check(Terms calldata t) private pure {
        if (
            t.lotSize == 0 || t.priceUnitSize == 0 || t.lotSize % t.priceUnitSize != 0 || t.tick == 0
                || t.priceLimitBps == 0 || t.priceLimitBps > MAX_PRICE_LIMIT_BPS
        ) revert InvalidTerms();
    }

    function _setTerms(bytes32 productId, Terms calldata terms, bytes32 detailsHash) private {
        Product storage p = _products[productId];
        uint32 version = p.version + 1;
        p.version = version;
        p.detailsHash = detailsHash;
        _terms[productId][version] = terms;
        emit ProductTermsSet(
            productId,
            version,
            terms.lotSize,
            terms.priceUnitSize,
            terms.tick,
            terms.priceLimitBps,
            terms.active,
            detailsHash
        );
    }
}
