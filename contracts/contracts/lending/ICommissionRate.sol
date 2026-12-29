// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

/// @title ICommissionRate
/// @notice WeGro's commission rate on trades, in basis points: the order book
/// keeps it, and the loan book takes the same rate on crop settled for a loan.
interface ICommissionRate {
    function commissionBps() external view returns (uint16);
}
