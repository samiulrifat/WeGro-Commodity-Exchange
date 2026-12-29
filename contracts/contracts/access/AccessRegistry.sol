// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Roles} from "./Roles.sol";

/// @title AccessRegistry
/// @notice Roles and identities for every contract. Each person (participant) has
/// a stable code number, a role (those signing up themselves may hold both buyer
/// and seller), their own key, and a hash of their details; personal data stays
/// off-chain.
/// Roles are granted only by verifying a participant and revoked by rejecting
/// them. Staff roles are managed only by the super admin.
contract AccessRegistry is AccessControl {
    bytes32 public constant ADMIN_ROLE = Roles.ADMIN;
    bytes32 public constant ACCOUNTS_ROLE = Roles.ACCOUNTS;
    bytes32 public constant AUDITOR_ROLE = Roles.AUDITOR;
    bytes32 public constant OPERATIONS_ROLE = Roles.OPERATIONS;
    bytes32 public constant CRM_ROLE = Roles.CRM;
    bytes32 public constant OUTPUT_ROLE = Roles.OUTPUT;
    bytes32 public constant INSPECTOR_ROLE = Roles.INSPECTOR;
    bytes32 public constant LENDER_ROLE = Roles.LENDER;
    bytes32 public constant WAREHOUSE_ROLE = Roles.WAREHOUSE;
    bytes32 public constant BUYER_ROLE = Roles.BUYER;
    bytes32 public constant SELLER_ROLE = Roles.SELLER;

    /// @dev None = never registered.
    enum Status {
        None,
        Pending,
        Verified,
        Rejected
    }

    struct Participant {
        bytes32 role;
        address account;
        bytes32 detailsHash;
        Status status;
        uint64 registeredAt;
        uint64 updatedAt;
    }

    mapping(bytes32 participantId => Participant) private _participants;

    /// @dev Roles beyond `Participant.role`, for someone who signed up with several.
    mapping(bytes32 participantId => bytes32[]) private _extraRoles;

    /// @notice Participant id for a current key, or zero.
    mapping(address account => bytes32 participantId) public participantOf;

    /// @notice Keys are single-use: once assigned, never reassigned (even after replacement).
    mapping(address account => bool) public accountUsed;

    event ParticipantRegistered(
        bytes32 indexed participantId,
        bytes32 indexed role,
        address indexed account,
        bytes32 detailsHash,
        address registeredBy
    );
    /// @notice They signed up themselves (buyers and sellers).
    event ParticipantSelfRegistered(bytes32 indexed participantId);
    /// @notice A role beyond the one in ParticipantRegistered, chosen at sign-up.
    event ParticipantExtraRole(bytes32 indexed participantId, bytes32 indexed role);
    event ParticipantStatusChanged(
        bytes32 indexed participantId,
        Status previousStatus,
        Status newStatus,
        address indexed changedBy
    );
    event ParticipantDetailsUpdated(
        bytes32 indexed participantId,
        bytes32 previousHash,
        bytes32 newHash,
        address indexed updatedBy
    );
    event ParticipantAccountChanged(
        bytes32 indexed participantId,
        address indexed previousAccount,
        address indexed newAccount,
        address changedBy
    );

    error ZeroAddress();
    error ZeroValue();
    error UnknownRole(bytes32 role);
    error NotAuthorized(address account);
    error RoleManagedByRegistry(bytes32 role);
    error ParticipantAlreadyRegistered(bytes32 participantId);
    error ParticipantNotFound(bytes32 participantId);
    error AccountAlreadyUsed(address account);
    error StatusUnchanged(bytes32 participantId, Status status);
    error NotSelfRegistrable(bytes32 role);
    error NoRoles();
    error DuplicateRole(bytes32 role);

    /// @param superAdmin Platform operator key; manages staff, cannot be a participant.
    constructor(address superAdmin) {
        if (superAdmin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, superAdmin);
    }

    // --- Roles ---

    function isPlatformRole(bytes32 role) public pure returns (bool) {
        return isStaffRole(role) || role == WAREHOUSE_ROLE || role == BUYER_ROLE || role == SELLER_ROLE;
    }

    /// @notice Staff roles, managed only by the super admin.
    function isStaffRole(bytes32 role) public pure returns (bool) {
        return role == ADMIN_ROLE || role == ACCOUNTS_ROLE || role == AUDITOR_ROLE || role == OPERATIONS_ROLE
            || role == CRM_ROLE || role == OUTPUT_ROLE || role == INSPECTOR_ROLE || role == LENDER_ROLE;
    }

    /// @dev Platform roles follow participant status; only DEFAULT_ADMIN_ROLE is set directly.
    function grantRole(bytes32 role, address account) public override {
        if (isPlatformRole(role)) revert RoleManagedByRegistry(role);
        if (accountUsed[account]) revert AccountAlreadyUsed(account);
        super.grantRole(role, account);
    }

    function revokeRole(bytes32 role, address account) public override {
        if (isPlatformRole(role)) revert RoleManagedByRegistry(role);
        super.revokeRole(role, account);
    }

    function renounceRole(bytes32 role, address callerConfirmation) public override {
        if (isPlatformRole(role)) revert RoleManagedByRegistry(role);
        super.renounceRole(role, callerConfirmation);
    }

    /// @dev Rejects unknown roles so typos fail loudly.
    function _grantRole(bytes32 role, address account) internal override returns (bool) {
        if (role != DEFAULT_ADMIN_ROLE && !isPlatformRole(role)) revert UnknownRole(role);
        if (account == address(0)) revert ZeroAddress();
        return super._grantRole(role, account);
    }

    // --- Participants (practice ID check) ---

    /// @notice Register a person as Pending (no role yet). Staff: super admin only;
    /// other roles: an admin (or the super admin).
    function registerParticipant(bytes32 participantId, bytes32 role, address account, bytes32 detailsHash)
        external
    {
        if (!isPlatformRole(role)) revert UnknownRole(role);
        if (isStaffRole(role)) {
            _requireSuperAdmin();
        } else if (!_isAdmin(msg.sender)) {
            revert NotAuthorized(msg.sender);
        }
        _register(participantId, role, account, detailsHash);
    }

    /// @notice Someone who registered themselves as a buyer, a seller or both
    /// (their number confirmed by the platform): registered and
    /// verified at once, signed by the platform's key, holding every role
    /// chosen. The first is their `Participant.role`. Marked by ParticipantSelfRegistered.
    function selfRegisterParticipant(bytes32 participantId, bytes32[] calldata roles, address account, bytes32 detailsHash)
        external
    {
        _requireSuperAdmin();
        uint256 n = roles.length;
        if (n == 0) revert NoRoles();
        for (uint256 i = 0; i < n; ++i) {
            bytes32 role = roles[i];
            if (role != BUYER_ROLE && role != SELLER_ROLE) revert NotSelfRegistrable(role);
            for (uint256 j = 0; j < i; ++j) {
                if (roles[j] == role) revert DuplicateRole(role);
            }
        }
        Participant storage p = _register(participantId, roles[0], account, detailsHash);
        _setStatus(participantId, p, Status.Verified);
        _grantRole(roles[0], account);
        for (uint256 i = 1; i < n; ++i) {
            _extraRoles[participantId].push(roles[i]);
            _grantRole(roles[i], account);
            emit ParticipantExtraRole(participantId, roles[i]);
        }
        emit ParticipantSelfRegistered(participantId);
    }

    /// @notice Verify (or re-verify) and grant their roles to their key.
    function verifyParticipant(bytes32 participantId) external {
        Participant storage p = _managed(participantId);
        _setStatus(participantId, p, Status.Verified);
        _grantAll(participantId, p, p.account);
    }

    /// @notice Reject (or withdraw verification) and revoke their roles.
    function rejectParticipant(bytes32 participantId) external {
        Participant storage p = _managed(participantId);
        _setStatus(participantId, p, Status.Rejected);
        _revokeAll(participantId, p, p.account);
    }

    /// @notice Replace the details hash after a correction. Status is unchanged.
    function updateDetailsHash(bytes32 participantId, bytes32 newHash) external {
        if (newHash == bytes32(0)) revert ZeroValue();
        Participant storage p = _managed(participantId);
        bytes32 previous = p.detailsHash;
        p.detailsHash = newHash;
        p.updatedAt = uint64(block.timestamp);
        emit ParticipantDetailsUpdated(participantId, previous, newHash, msg.sender);
    }

    /// @notice Replace a lost or leaked key; their roles move and the old key is retired.
    function changeAccount(bytes32 participantId, address newAccount) external {
        Participant storage p = _managed(participantId);
        _claimAccount(newAccount);

        address previous = p.account;
        if (p.status == Status.Verified) {
            _revokeAll(participantId, p, previous);
            _grantAll(participantId, p, newAccount);
        }
        delete participantOf[previous];
        participantOf[newAccount] = participantId;
        p.account = newAccount;
        p.updatedAt = uint64(block.timestamp);

        emit ParticipantAccountChanged(participantId, previous, newAccount, msg.sender);
    }

    function getParticipant(bytes32 participantId) external view returns (Participant memory) {
        return _participants[participantId];
    }

    function isVerified(bytes32 participantId) external view returns (bool) {
        return _participants[participantId].status == Status.Verified;
    }

    /// @notice Roles beyond `Participant.role`; empty for most people.
    function extraRolesOf(bytes32 participantId) external view returns (bytes32[] memory) {
        return _extraRoles[participantId];
    }

    /// @notice True if verified and holding `role`.
    function isVerifiedAs(bytes32 participantId, bytes32 role) external view returns (bool) {
        Participant storage p = _participants[participantId];
        if (p.status != Status.Verified) return false;
        if (p.role == role) return true;
        bytes32[] storage extra = _extraRoles[participantId];
        for (uint256 i = 0; i < extra.length; ++i) {
            if (extra[i] == role) return true;
        }
        return false;
    }

    // --- Internals ---

    /// @dev Records a new participant as Pending under their own, never-used key.
    function _register(bytes32 participantId, bytes32 role, address account, bytes32 detailsHash)
        private
        returns (Participant storage p)
    {
        if (participantId == bytes32(0) || detailsHash == bytes32(0)) revert ZeroValue();
        p = _participants[participantId];
        if (p.status != Status.None) revert ParticipantAlreadyRegistered(participantId);
        _claimAccount(account);

        uint64 now_ = uint64(block.timestamp);
        p.role = role;
        p.account = account;
        p.detailsHash = detailsHash;
        p.status = Status.Pending;
        p.registeredAt = now_;
        p.updatedAt = now_;
        participantOf[account] = participantId;

        emit ParticipantRegistered(participantId, role, account, detailsHash, msg.sender);
    }

    function _grantAll(bytes32 participantId, Participant storage p, address account) private {
        _grantRole(p.role, account);
        bytes32[] storage extra = _extraRoles[participantId];
        for (uint256 i = 0; i < extra.length; ++i) {
            _grantRole(extra[i], account);
        }
    }

    function _revokeAll(bytes32 participantId, Participant storage p, address account) private {
        _revokeRole(p.role, account);
        bytes32[] storage extra = _extraRoles[participantId];
        for (uint256 i = 0; i < extra.length; ++i) {
            _revokeRole(extra[i], account);
        }
    }

    /// @dev Loads a participant; caller must be super admin (staff) or admin (others).
    function _managed(bytes32 participantId) private view returns (Participant storage p) {
        p = _participants[participantId];
        if (p.status == Status.None) revert ParticipantNotFound(participantId);
        if (isStaffRole(p.role)) {
            _requireSuperAdmin();
        } else if (!_isAdmin(msg.sender)) {
            revert NotAuthorized(msg.sender);
        }
    }

    function _setStatus(bytes32 participantId, Participant storage p, Status newStatus) private {
        Status previous = p.status;
        if (previous == newStatus) revert StatusUnchanged(participantId, newStatus);
        p.status = newStatus;
        p.updatedAt = uint64(block.timestamp);
        emit ParticipantStatusChanged(participantId, previous, newStatus, msg.sender);
    }

    /// @dev One participant per key, ever; never a super admin's key.
    function _claimAccount(address account) private {
        if (account == address(0)) revert ZeroAddress();
        if (accountUsed[account] || hasRole(DEFAULT_ADMIN_ROLE, account)) revert AccountAlreadyUsed(account);
        accountUsed[account] = true;
    }

    /// @dev An admin, or the super admin (who holds every office power).
    function _isAdmin(address account) private view returns (bool) {
        return hasRole(ADMIN_ROLE, account) || hasRole(DEFAULT_ADMIN_ROLE, account);
    }

    function _requireSuperAdmin() private view {
        if (!hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) revert NotAuthorized(msg.sender);
    }
}
