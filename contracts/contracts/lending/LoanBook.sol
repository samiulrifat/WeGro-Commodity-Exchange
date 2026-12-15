// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessGuarded} from "../access/AccessGuarded.sol";
import {AccessRegistry} from "../access/AccessRegistry.sol";
import {Roles} from "../access/Roles.sol";

/// @title LoanBook
/// @notice Who lends against warehouse receipts. WeGro is a lender from the
/// start, with no staff of its own: Accounts acts for it. The super admin
/// adds partner banks, and puts each lender staff member at one of them, for
/// good. A lender's id is also its ledger account, which can hold crop it
/// takes. A partner bank made inactive takes no new applications; what it
/// already lent carries on.
contract LoanBook is AccessGuarded {
    /// @notice WeGro's id as a lender: shaped as the platform's ids are (a
    /// uuid, 00000000-0000-4000-8000-000000000001, left-padded), so it can own
    /// receipts as anyone's id does.
    bytes32 public constant WEGRO = bytes32(uint256(0x00000000000040008000000000000001));

    struct Lender {
        /// @notice Fingerprint of its details (the bank, its names).
        bytes32 detailsHash;
        bool active;
        /// @notice 0 = never added.
        uint64 addedAt;
    }

    mapping(bytes32 lenderId => Lender) private _lenders;

    /// @notice The lender each lender staff member works for; zero = none.
    mapping(bytes32 staffId => bytes32 lenderId) public lenderOf;

    event LenderAdded(bytes32 indexed lenderId, bytes32 detailsHash, bytes32 addedBy);
    event LenderUpdated(bytes32 indexed lenderId, bytes32 detailsHash);
    event LenderActiveSet(bytes32 indexed lenderId, bool active);
    event LenderStaffSet(bytes32 indexed staffId, bytes32 indexed lenderId);

    error ZeroValue();
    error LenderExists(bytes32 lenderId);
    error LenderNotFound(bytes32 lenderId);
    error NotAPartnerBank(bytes32 lenderId);
    error LenderUnchanged(bytes32 lenderId);
    error NotLenderStaff(bytes32 staffId);
    error StaffAlreadyPlaced(bytes32 staffId, bytes32 lenderId);

    constructor(AccessRegistry registry_) AccessGuarded(registry_) {
        _lenders[WEGRO] = Lender({detailsHash: keccak256("WeGro"), active: true, addedAt: uint64(block.timestamp)});
        emit LenderAdded(WEGRO, keccak256("WeGro"), Roles.SUPER_ADMIN_ID);
    }

    /// @notice A partner bank, active from now.
    function addLender(bytes32 lenderId, bytes32 detailsHash) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (lenderId == bytes32(0) || detailsHash == bytes32(0)) revert ZeroValue();
        if (_lenders[lenderId].addedAt != 0) revert LenderExists(lenderId);
        _lenders[lenderId] = Lender({detailsHash: detailsHash, active: true, addedAt: uint64(block.timestamp)});
        emit LenderAdded(lenderId, detailsHash, _callerId());
    }

    /// @notice New details of a partner bank (its names).
    function updateLender(bytes32 lenderId, bytes32 detailsHash) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        if (detailsHash == bytes32(0)) revert ZeroValue();
        Lender storage l = _partnerBank(lenderId);
        if (l.detailsHash == detailsHash) revert LenderUnchanged(lenderId);
        l.detailsHash = detailsHash;
        emit LenderUpdated(lenderId, detailsHash);
    }

    /// @notice Takes new applications or not; loans already made carry on.
    function setLenderActive(bytes32 lenderId, bool active) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        Lender storage l = _partnerBank(lenderId);
        if (l.active == active) revert LenderUnchanged(lenderId);
        l.active = active;
        emit LenderActiveSet(lenderId, active);
    }

    /// @notice Puts someone registered as lender staff at a partner bank, for good.
    function placeStaff(bytes32 staffId, bytes32 lenderId) external onlyRole(registry.DEFAULT_ADMIN_ROLE()) {
        _partnerBank(lenderId);
        AccessRegistry.Participant memory p = registry.getParticipant(staffId);
        if (p.role != Roles.LENDER) revert NotLenderStaff(staffId);
        bytes32 placed = lenderOf[staffId];
        if (placed != bytes32(0)) revert StaffAlreadyPlaced(staffId, placed);
        lenderOf[staffId] = lenderId;
        emit LenderStaffSet(staffId, lenderId);
    }

    function getLender(bytes32 lenderId) external view returns (Lender memory) {
        return _lenders[lenderId];
    }

    /// @notice Whether `id` is a lender's ledger account (WeGro or a partner bank).
    function isLender(bytes32 id) external view returns (bool) {
        return _lenders[id].addedAt != 0;
    }

    /// @dev A partner bank: added, and not WeGro (whose terms the ledger fixes).
    function _partnerBank(bytes32 lenderId) private view returns (Lender storage l) {
        if (lenderId == WEGRO) revert NotAPartnerBank(lenderId);
        l = _lenders[lenderId];
        if (l.addedAt == 0) revert LenderNotFound(lenderId);
    }
}
