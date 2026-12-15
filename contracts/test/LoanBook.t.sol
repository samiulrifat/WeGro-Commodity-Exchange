// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {Roles} from "../contracts/access/Roles.sol";
import {LoanBook} from "../contracts/lending/LoanBook.sol";

contract LoanBookTest is Test {
    AccessRegistry registry;
    LoanBook loans;

    address superAdmin = makeAddr("superAdmin");
    address admin = makeAddr("tania");
    address rupa = makeAddr("rupa"); // lender staff
    address karim = makeAddr("karim"); // seller

    bytes32 constant SONALI = keccak256("LENDER-SONALI");
    bytes32 constant AGRANI = keccak256("LENDER-AGRANI");
    bytes32 constant RUPA = keccak256("STAFF-RUPA");
    bytes32 constant KARIM = keccak256("SELLER-KARIM");
    bytes32 constant DETAILS = keccak256("sonali bank, head office");

    function setUp() public {
        registry = new AccessRegistry(superAdmin);
        loans = new LoanBook(registry);
        vm.startPrank(superAdmin);
        registry.registerParticipant(keccak256("STAFF-ADMIN"), registry.ADMIN_ROLE(), admin, keccak256("a"));
        registry.verifyParticipant(keccak256("STAFF-ADMIN"));
        // Lender staff are staff: only the super admin registers them.
        registry.registerParticipant(RUPA, registry.LENDER_ROLE(), rupa, keccak256("r"));
        vm.stopPrank();
        bytes32 seller = registry.SELLER_ROLE();
        vm.prank(admin);
        registry.registerParticipant(KARIM, seller, karim, keccak256("k"));
    }

    function test_WeGroLendsFromTheStart() public view {
        assertTrue(loans.isLender(loans.WEGRO()));
        LoanBook.Lender memory w = loans.getLender(loans.WEGRO());
        assertTrue(w.active);
        assertEq(w.detailsHash, keccak256("WeGro"));
        assertFalse(loans.isLender(SONALI));
    }

    function test_OnlyTheSuperAdminRegistersLenderStaff() public {
        bytes32 lender = registry.LENDER_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, admin));
        registry.registerParticipant(keccak256("STAFF-2"), lender, makeAddr("x"), keccak256("x"));
        assertTrue(registry.isStaffRole(lender));
    }

    function test_TheSuperAdminAddsUpdatesAndPausesAPartnerBank() public {
        vm.startPrank(superAdmin);
        vm.expectEmit(address(loans));
        emit LoanBook.LenderAdded(SONALI, DETAILS, Roles.SUPER_ADMIN_ID);
        loans.addLender(SONALI, DETAILS);
        assertTrue(loans.isLender(SONALI));
        assertTrue(loans.getLender(SONALI).active);

        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderExists.selector, SONALI));
        loans.addLender(SONALI, DETAILS);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.addLender(bytes32(0), DETAILS);
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.addLender(AGRANI, bytes32(0));

        vm.expectEmit(address(loans));
        emit LoanBook.LenderUpdated(SONALI, keccak256("renamed"));
        loans.updateLender(SONALI, keccak256("renamed"));
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderUnchanged.selector, SONALI));
        loans.updateLender(SONALI, keccak256("renamed"));
        vm.expectRevert(LoanBook.ZeroValue.selector);
        loans.updateLender(SONALI, bytes32(0));

        vm.expectEmit(address(loans));
        emit LoanBook.LenderActiveSet(SONALI, false);
        loans.setLenderActive(SONALI, false);
        assertFalse(loans.getLender(SONALI).active);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderUnchanged.selector, SONALI));
        loans.setLenderActive(SONALI, false);
        loans.setLenderActive(SONALI, true);

        // WeGro's place is fixed; banks not added are not found.
        bytes32 wegro = loans.WEGRO();
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotAPartnerBank.selector, wegro));
        loans.setLenderActive(wegro, false);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotAPartnerBank.selector, wegro));
        loans.updateLender(wegro, DETAILS);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.LenderNotFound.selector, AGRANI));
        loans.setLenderActive(AGRANI, false);
        vm.stopPrank();
    }

    function test_AdminsAndOthersCannotManageLenders() public {
        bytes32 superRole = registry.DEFAULT_ADMIN_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, superRole));
        loans.addLender(SONALI, DETAILS);
        vm.prank(rupa);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, rupa, superRole));
        loans.placeStaff(RUPA, SONALI);
    }

    function test_LenderStaffArePlacedAtOneBankForGood() public {
        vm.startPrank(superAdmin);
        loans.addLender(SONALI, DETAILS);
        loans.addLender(AGRANI, keccak256("agrani"));

        // Only someone registered as lender staff, and only at a partner bank.
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotLenderStaff.selector, KARIM));
        loans.placeStaff(KARIM, SONALI);
        bytes32 wegro = loans.WEGRO();
        vm.expectRevert(abi.encodeWithSelector(LoanBook.NotAPartnerBank.selector, wegro));
        loans.placeStaff(RUPA, wegro);

        vm.expectEmit(address(loans));
        emit LoanBook.LenderStaffSet(RUPA, SONALI);
        loans.placeStaff(RUPA, SONALI);
        assertEq(loans.lenderOf(RUPA), SONALI);
        vm.expectRevert(abi.encodeWithSelector(LoanBook.StaffAlreadyPlaced.selector, RUPA, SONALI));
        loans.placeStaff(RUPA, AGRANI);
        vm.stopPrank();
    }
}
