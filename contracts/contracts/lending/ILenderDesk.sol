// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

/// @title ILenderDesk
/// @notice Who lends, and who acts for a lender on the crop it holds (WeGro's
/// taken in loan settlements, a bank's claimed on a default): the loan book
/// answers for the receipt book and the order book.
interface ILenderDesk {
    /// @notice Whether `id` is a lender: WeGro or a partner bank added.
    function isLender(bytes32 id) external view returns (bool);

    /// @notice Whether `account` acts for lender `lenderId` on its own crop:
    /// an admin (or the super admin) for WeGro; a bank's own verified Lender
    /// staff for that bank.
    function actsFor(bytes32 lenderId, address account) external view returns (bool);
}
