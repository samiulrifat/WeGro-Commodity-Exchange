// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

/// @title Roles
/// @notice The exchange's eight roles: three office roles (admin, accounts,
/// auditor), the quality inspector, a lender's staff, the warehouse
/// operator, and the traders (buyer, seller).
library Roles {
    bytes32 internal constant ADMIN = keccak256("ADMIN_ROLE");
    bytes32 internal constant ACCOUNTS = keccak256("ACCOUNTS_ROLE");
    bytes32 internal constant AUDITOR = keccak256("AUDITOR_ROLE");
    /// @notice Staff who confirm what warehouse operators record, at the sites
    /// they are assigned to. Not an office role: the super admin never acts as one.
    bytes32 internal constant INSPECTOR = keccak256("INSPECTOR_ROLE");
    /// @notice Staff of a partner bank lending against receipts, each at one
    /// lender (LoanBook). Not an office role: the super admin never acts as one.
    bytes32 internal constant LENDER = keccak256("LENDER_ROLE");
    bytes32 internal constant WAREHOUSE = keccak256("WAREHOUSE_ROLE");
    bytes32 internal constant BUYER = keccak256("BUYER_ROLE");
    /// @notice Someone who deposits crop for receipts, or lists produce of their own.
    bytes32 internal constant SELLER = keccak256("SELLER_ROLE");

    /// @notice Who the super admin is in records that keep a participant id
    /// (who prepared, approved, entered): it is not a registered participant.
    bytes32 internal constant SUPER_ADMIN_ID = keccak256("SUPER_ADMIN");

    /// @notice Office roles, whose powers the super admin also holds.
    function isOffice(bytes32 role) internal pure returns (bool) {
        return role == ADMIN || role == ACCOUNTS || role == AUDITOR;
    }
}
