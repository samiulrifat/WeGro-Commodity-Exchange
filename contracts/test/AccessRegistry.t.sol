// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";

contract GuardedMock is AccessGuarded {
    bytes32 public lastCaller;

    constructor(AccessRegistry registry_) AccessGuarded(registry_) {}

    function sellerOnly() external onlyRole(registry.SELLER_ROLE()) {
        lastCaller = _callerId();
    }
}

contract AccessRegistryTest is Test {
    AccessRegistry registry;

    address superAdmin = makeAddr("superAdmin");
    address tania = makeAddr("tania"); // admin
    address imran = makeAddr("imran"); // auditor: staff, but not an admin
    address farhana = makeAddr("farhana"); // accounts
    address rahim = makeAddr("rahim"); // seller
    address stranger = makeAddr("stranger");

    bytes32 constant TANIA = keccak256("STAFF-0001");
    bytes32 constant IMRAN = keccak256("STAFF-0002");
    bytes32 constant FARHANA = keccak256("STAFF-0003");
    bytes32 constant RAHIM = keccak256("SELLER-0001");
    bytes32 constant RAHIM_DETAILS = keccak256("rahim-details-v1");

    bytes32 SELLER;
    bytes32 BUYER;
    bytes32 ADMIN;
    bytes32 AUDITOR;
    bytes32 ACCOUNTS;
    bytes32 SUPER;

    function setUp() public {
        registry = new AccessRegistry(superAdmin);
        SELLER = registry.SELLER_ROLE();
        BUYER = registry.BUYER_ROLE();
        ADMIN = registry.ADMIN_ROLE();
        AUDITOR = registry.AUDITOR_ROLE();
        ACCOUNTS = registry.ACCOUNTS_ROLE();
        SUPER = registry.DEFAULT_ADMIN_ROLE();

        _staff(TANIA, ADMIN, tania);
        _staff(IMRAN, AUDITOR, imran);
        _staff(FARHANA, ACCOUNTS, farhana);
    }

    function _one(bytes32 role) internal pure returns (bytes32[] memory roles) {
        roles = new bytes32[](1);
        roles[0] = role;
    }

    function _two(bytes32 a, bytes32 b) internal pure returns (bytes32[] memory roles) {
        roles = new bytes32[](2);
        roles[0] = a;
        roles[1] = b;
    }

    function _three(bytes32 a, bytes32 b, bytes32 c) internal pure returns (bytes32[] memory roles) {
        roles = new bytes32[](3);
        roles[0] = a;
        roles[1] = b;
        roles[2] = c;
    }

    function _staff(bytes32 id, bytes32 role, address account) internal {
        vm.startPrank(superAdmin);
        registry.registerParticipant(id, role, account, keccak256(abi.encode(id)));
        registry.verifyParticipant(id);
        vm.stopPrank();
    }

    function _registerRahim() internal {
        vm.prank(tania);
        registry.registerParticipant(RAHIM, SELLER, rahim, RAHIM_DETAILS);
    }

    function _status(bytes32 id) internal view returns (uint8) {
        return uint8(registry.getParticipant(id).status);
    }

    // --- constructor and roles ------------------------------------------

    function test_ConstructorRejectsZeroAddress() public {
        vm.expectRevert(AccessRegistry.ZeroAddress.selector);
        new AccessRegistry(address(0));
    }

    function test_SuperAdminSetup() public view {
        assertTrue(registry.hasRole(SUPER, superAdmin));
        assertFalse(registry.hasRole(SUPER, tania));
        assertTrue(registry.hasRole(ADMIN, tania));
        assertEq(registry.participantOf(tania), TANIA);
    }

    function test_ElevenDistinctPlatformRoles() public view {
        bytes32[11] memory roles = [
            registry.ADMIN_ROLE(),
            registry.ACCOUNTS_ROLE(),
            registry.AUDITOR_ROLE(),
            registry.OPERATIONS_ROLE(),
            registry.CRM_ROLE(),
            registry.OUTPUT_ROLE(),
            registry.INSPECTOR_ROLE(),
            registry.LENDER_ROLE(),
            registry.WAREHOUSE_ROLE(),
            registry.BUYER_ROLE(),
            registry.SELLER_ROLE()
        ];
        uint256 staff;
        for (uint256 i = 0; i < roles.length; i++) {
            assertTrue(registry.isPlatformRole(roles[i]));
            if (registry.isStaffRole(roles[i])) staff++;
            for (uint256 j = i + 1; j < roles.length; j++) {
                assertTrue(roles[i] != roles[j]);
            }
        }
        assertEq(staff, 8);
        assertFalse(registry.isPlatformRole(SUPER));
        assertFalse(registry.isPlatformRole(keccak256("ADMN_ROLE")));
        // WeGro's other roles are not the exchange's.
        assertFalse(registry.isPlatformRole(keccak256("FARMER_ROLE")));
        assertFalse(registry.isPlatformRole(keccak256("FIELD_OFFICER_ROLE")));
        assertFalse(registry.isPlatformRole(keccak256("INVESTOR_ROLE")));
    }

    function test_PlatformRolesCannotBeGrantedByHand() public {
        vm.startPrank(superAdmin);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.RoleManagedByRegistry.selector, ADMIN));
        registry.grantRole(ADMIN, stranger);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.RoleManagedByRegistry.selector, ADMIN));
        registry.revokeRole(ADMIN, tania);
        vm.stopPrank();

        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.RoleManagedByRegistry.selector, ADMIN));
        registry.renounceRole(ADMIN, tania);
    }

    function test_GrantUnknownRoleReverts() public {
        bytes32 typo = keccak256("ADMN_ROLE");
        vm.prank(superAdmin);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.UnknownRole.selector, typo));
        registry.grantRole(typo, stranger);
    }

    function test_SuperAdminAppointsAnotherSuperAdmin() public {
        vm.prank(superAdmin);
        registry.grantRole(SUPER, stranger);
        assertTrue(registry.hasRole(SUPER, stranger));

        vm.prank(stranger);
        registry.renounceRole(SUPER, stranger);
        assertFalse(registry.hasRole(SUPER, stranger));

        address other = makeAddr("other");
        vm.startPrank(superAdmin);
        registry.grantRole(SUPER, other);
        registry.revokeRole(SUPER, other);
        vm.stopPrank();
        assertFalse(registry.hasRole(SUPER, other));
    }

    function test_SuperAdminRoleGuards() public {
        vm.startPrank(superAdmin);
        vm.expectRevert(AccessRegistry.ZeroAddress.selector);
        registry.grantRole(SUPER, address(0));

        // A participant's key cannot also be a super admin.
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.AccountAlreadyUsed.selector, tania));
        registry.grantRole(SUPER, tania);
        vm.stopPrank();
    }

    function testFuzz_OnlyKnownRolesGrantable(bytes32 role) public {
        vm.assume(role != SUPER && !registry.isPlatformRole(role));
        vm.prank(superAdmin);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.UnknownRole.selector, role));
        registry.grantRole(role, stranger);
    }

    // --- registration -----------------------------------------------------

    function test_AdminRegistersSellerAsPending() public {
        vm.expectEmit(address(registry));
        emit AccessRegistry.ParticipantRegistered(RAHIM, SELLER, rahim, RAHIM_DETAILS, tania);
        _registerRahim();

        AccessRegistry.Participant memory p = registry.getParticipant(RAHIM);
        assertEq(p.role, SELLER);
        assertEq(p.account, rahim);
        assertEq(p.detailsHash, RAHIM_DETAILS);
        assertEq(uint8(p.status), uint8(AccessRegistry.Status.Pending));
        assertEq(p.registeredAt, block.timestamp);
        assertEq(registry.participantOf(rahim), RAHIM);
        assertTrue(registry.accountUsed(rahim));
        assertFalse(registry.isVerified(RAHIM));
        assertFalse(registry.hasRole(SELLER, rahim)); // no role until verified
    }

    function test_AdminCanRegisterNonStaff() public {
        bytes32 warehouse = registry.WAREHOUSE_ROLE();
        vm.prank(tania);
        registry.registerParticipant(keccak256("WH-1"), warehouse, stranger, keccak256("x"));
        assertEq(_status(keccak256("WH-1")), uint8(AccessRegistry.Status.Pending));
    }

    function test_OtherRolesCannotRegister() public {
        address[3] memory refused = [farhana, imran, rahim]; // Accounts, an auditor, nobody yet
        for (uint256 i = 0; i < refused.length; ++i) {
            vm.prank(refused[i]);
            vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, refused[i]));
            registry.registerParticipant(RAHIM, SELLER, rahim, RAHIM_DETAILS);
        }
    }

    function test_SuperAdminDoesWhatAdminsDo() public {
        vm.prank(superAdmin); // every office power, staff and the rest
        registry.registerParticipant(RAHIM, SELLER, rahim, RAHIM_DETAILS);
        vm.startPrank(superAdmin);
        registry.verifyParticipant(RAHIM);
        registry.updateDetailsHash(RAHIM, keccak256("rahim, corrected"));
        vm.stopPrank();
        assertTrue(registry.isVerified(RAHIM));
        assertEq(registry.getParticipant(RAHIM).detailsHash, keccak256("rahim, corrected"));
    }

    function test_SelfRegistrationIsVerifiedAtOnce() public {
        bytes32 id = keccak256("BUY-SELF");
        address salma = makeAddr("salma");

        vm.expectEmit(true, true, true, true, address(registry));
        emit AccessRegistry.ParticipantRegistered(id, BUYER, salma, keccak256("salma"), superAdmin);
        vm.expectEmit(true, true, true, true, address(registry));
        emit AccessRegistry.ParticipantStatusChanged(
            id, AccessRegistry.Status.Pending, AccessRegistry.Status.Verified, superAdmin
        );
        vm.prank(superAdmin);
        registry.selfRegisterParticipant(id, _one(BUYER), salma, keccak256("salma"));

        assertTrue(registry.isVerifiedAs(id, BUYER));
        assertTrue(registry.hasRole(BUYER, salma));
        assertEq(registry.participantOf(salma), id);
    }

    function test_SellersSignUpThemselvesToo() public {
        bytes32 seller = registry.SELLER_ROLE();
        bytes32 id = keccak256("SELLER-SELF");
        address karim = makeAddr("karim");
        vm.expectEmit(address(registry));
        emit AccessRegistry.ParticipantSelfRegistered(id);
        vm.prank(superAdmin);
        registry.selfRegisterParticipant(id, _one(seller), karim, keccak256("karim"));
        assertTrue(registry.isVerifiedAs(id, seller));
        assertTrue(registry.isPlatformRole(seller));
        assertFalse(registry.isStaffRole(seller));
    }

    function test_SelfRegistrationGuards() public {
        bytes32 warehouse = registry.WAREHOUSE_ROLE();
        // Only buyers and sellers.
        vm.startPrank(superAdmin);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotSelfRegistrable.selector, warehouse));
        registry.selfRegisterParticipant(RAHIM, _one(warehouse), rahim, RAHIM_DETAILS);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotSelfRegistrable.selector, ADMIN));
        registry.selfRegisterParticipant(RAHIM, _one(ADMIN), rahim, RAHIM_DETAILS);
        vm.stopPrank();

        // Only the platform's key.
        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, tania));
        registry.selfRegisterParticipant(keccak256("BUY-1"), _one(BUYER), stranger, keccak256("x"));

        // The same guards as any registration.
        vm.startPrank(superAdmin);
        vm.expectRevert(AccessRegistry.ZeroValue.selector);
        registry.selfRegisterParticipant(keccak256("BUY-1"), _one(BUYER), stranger, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.AccountAlreadyUsed.selector, tania));
        registry.selfRegisterParticipant(keccak256("BUY-1"), _one(BUYER), tania, keccak256("x"));
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.ParticipantAlreadyRegistered.selector, TANIA));
        registry.selfRegisterParticipant(TANIA, _one(BUYER), stranger, keccak256("x"));
        vm.stopPrank();
    }

    function test_SigningUpWithBothRolesHoldsBoth() public {
        bytes32 id = keccak256("BOTH");
        address salma = makeAddr("salma");

        vm.expectEmit(true, true, true, true, address(registry));
        emit AccessRegistry.ParticipantExtraRole(id, SELLER);
        vm.prank(superAdmin);
        registry.selfRegisterParticipant(id, _two(BUYER, SELLER), salma, keccak256("salma"));

        // The first is their role; both work, on their one key.
        assertEq(registry.getParticipant(id).role, BUYER);
        assertEq(registry.extraRolesOf(id).length, 1);
        assertEq(registry.extraRolesOf(id)[0], SELLER);
        assertEq(registry.participantOf(salma), id);
        for (uint256 i = 0; i < 2; ++i) {
            bytes32 role = [BUYER, SELLER][i];
            assertTrue(registry.hasRole(role, salma));
            assertTrue(registry.isVerifiedAs(id, role));
        }
        // Nothing they did not choose.
        assertFalse(registry.hasRole(registry.WAREHOUSE_ROLE(), salma));
        assertFalse(registry.isVerifiedAs(id, registry.WAREHOUSE_ROLE()));
    }

    function test_OneRoleHasNoExtras() public {
        bytes32 buyer = registry.BUYER_ROLE();
        bytes32 id = keccak256("JUST-A-BUYER");
        address karim = makeAddr("karim");
        vm.prank(superAdmin);
        registry.selfRegisterParticipant(id, _one(buyer), karim, keccak256("karim"));
        assertEq(registry.extraRolesOf(id).length, 0);
        assertFalse(registry.hasRole(registry.SELLER_ROLE(), karim));
        assertFalse(registry.isVerifiedAs(id, registry.SELLER_ROLE()));
    }

    function test_SigningUpRefusesABadListOfRoles() public {
        vm.startPrank(superAdmin);
        vm.expectRevert(AccessRegistry.NoRoles.selector);
        registry.selfRegisterParticipant(RAHIM, new bytes32[](0), rahim, RAHIM_DETAILS);
        // The same role twice, next to each other or not.
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.DuplicateRole.selector, BUYER));
        registry.selfRegisterParticipant(RAHIM, _two(BUYER, BUYER), rahim, RAHIM_DETAILS);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.DuplicateRole.selector, BUYER));
        registry.selfRegisterParticipant(RAHIM, _three(BUYER, SELLER, BUYER), rahim, RAHIM_DETAILS);
        // A role nobody may choose, even after allowed ones.
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotSelfRegistrable.selector, ADMIN));
        registry.selfRegisterParticipant(RAHIM, _three(BUYER, SELLER, ADMIN), rahim, RAHIM_DETAILS);
        vm.stopPrank();
        assertEq(_status(RAHIM), uint8(AccessRegistry.Status.None));
    }

    function test_RevokingAndRestoringCoversEveryRole() public {
        bytes32 buyer = registry.BUYER_ROLE();
        bytes32 seller = registry.SELLER_ROLE();
        bytes32 id = keccak256("BOTH");
        address salma = makeAddr("salma");
        vm.prank(superAdmin);
        registry.selfRegisterParticipant(id, _two(buyer, seller), salma, keccak256("salma"));

        vm.prank(tania);
        registry.rejectParticipant(id);
        assertFalse(registry.hasRole(buyer, salma));
        assertFalse(registry.hasRole(seller, salma));
        assertFalse(registry.isVerifiedAs(id, seller));

        vm.prank(tania);
        registry.verifyParticipant(id);
        assertTrue(registry.hasRole(buyer, salma));
        assertTrue(registry.hasRole(seller, salma));
        assertTrue(registry.isVerifiedAs(id, seller));
    }

    function test_ANewKeyTakesEveryRole() public {
        bytes32 buyer = registry.BUYER_ROLE();
        bytes32 seller = registry.SELLER_ROLE();
        bytes32 id = keccak256("BOTH");
        address salma = makeAddr("salma");
        address fresh = makeAddr("fresh");
        vm.prank(superAdmin);
        registry.selfRegisterParticipant(id, _two(buyer, seller), salma, keccak256("salma"));

        vm.prank(tania);
        registry.changeAccount(id, fresh);
        for (uint256 i = 0; i < 2; ++i) {
            bytes32 role = [buyer, seller][i];
            assertFalse(registry.hasRole(role, salma));
            assertTrue(registry.hasRole(role, fresh));
        }

        // Revoked, a key change must not bring any of them back.
        address another = makeAddr("another");
        vm.startPrank(tania);
        registry.rejectParticipant(id);
        registry.changeAccount(id, another);
        vm.stopPrank();
        assertFalse(registry.hasRole(seller, another));
        assertFalse(registry.hasRole(buyer, another));
    }

    function test_OnlySuperAdminRegistersStaff() public {
        bytes32 id = keccak256("STAFF-0099");
        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, tania));
        registry.registerParticipant(id, ADMIN, stranger, keccak256("x"));

        vm.prank(imran);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, imran));
        registry.registerParticipant(id, AUDITOR, stranger, keccak256("x"));

        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, tania));
        registry.registerParticipant(id, ACCOUNTS, stranger, keccak256("x"));

        // A quality inspector is staff: the super admin's to register, not an admin's.
        bytes32 inspector = registry.INSPECTOR_ROLE();
        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, tania));
        registry.registerParticipant(id, inspector, stranger, keccak256("x"));
        vm.startPrank(superAdmin);
        registry.registerParticipant(id, inspector, stranger, keccak256("x"));
        registry.verifyParticipant(id);
        vm.stopPrank();
        assertTrue(registry.isVerifiedAs(id, inspector));
        assertTrue(registry.hasRole(inspector, stranger));
    }

    function test_RegisterTwiceReverts() public {
        _registerRahim();
        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.ParticipantAlreadyRegistered.selector, RAHIM));
        registry.registerParticipant(RAHIM, SELLER, stranger, keccak256("other"));
    }

    function test_OneKeyPerPerson() public {
        _registerRahim();
        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.AccountAlreadyUsed.selector, rahim));
        registry.registerParticipant(keccak256("SELLER-0002"), SELLER, rahim, keccak256("x"));

        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.AccountAlreadyUsed.selector, superAdmin));
        registry.registerParticipant(keccak256("SELLER-0002"), SELLER, superAdmin, keccak256("x"));
    }

    function test_RegisterGuards() public {
        vm.startPrank(tania);
        vm.expectRevert(AccessRegistry.ZeroValue.selector);
        registry.registerParticipant(bytes32(0), SELLER, rahim, RAHIM_DETAILS);
        vm.expectRevert(AccessRegistry.ZeroValue.selector);
        registry.registerParticipant(RAHIM, SELLER, rahim, bytes32(0));
        vm.expectRevert(AccessRegistry.ZeroAddress.selector);
        registry.registerParticipant(RAHIM, SELLER, address(0), RAHIM_DETAILS);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.UnknownRole.selector, SUPER));
        registry.registerParticipant(RAHIM, SUPER, rahim, RAHIM_DETAILS);
        vm.stopPrank();
    }

    // --- verification -----------------------------------------------------

    function test_VerifyGrantsRole() public {
        _registerRahim();
        vm.expectEmit(address(registry));
        emit AccessRegistry.ParticipantStatusChanged(
            RAHIM, AccessRegistry.Status.Pending, AccessRegistry.Status.Verified, tania
        );
        vm.prank(tania);
        registry.verifyParticipant(RAHIM);

        assertTrue(registry.isVerified(RAHIM));
        assertTrue(registry.isVerifiedAs(RAHIM, SELLER));
        assertFalse(registry.isVerifiedAs(RAHIM, BUYER));
        assertTrue(registry.hasRole(SELLER, rahim));
    }

    function test_OnlyAdminVerifiesNonStaff() public {
        _registerRahim();
        vm.prank(imran);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, imran));
        registry.verifyParticipant(RAHIM);

        vm.prank(tania);
        registry.verifyParticipant(RAHIM);
        assertTrue(registry.isVerified(RAHIM));
    }

    function test_AdminCannotManageStaff() public {
        vm.startPrank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, tania));
        registry.rejectParticipant(FARHANA);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, tania));
        registry.updateDetailsHash(FARHANA, keccak256("x"));
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, tania));
        registry.changeAccount(FARHANA, stranger);
        vm.stopPrank();
    }

    function test_RejectRevokesRoleAndReverifyRestores() public {
        _registerRahim();
        vm.startPrank(tania);
        registry.verifyParticipant(RAHIM);
        registry.rejectParticipant(RAHIM);
        assertEq(_status(RAHIM), uint8(AccessRegistry.Status.Rejected));
        assertFalse(registry.hasRole(SELLER, rahim));
        assertFalse(registry.isVerifiedAs(RAHIM, SELLER));

        registry.verifyParticipant(RAHIM);
        assertTrue(registry.hasRole(SELLER, rahim));
        vm.stopPrank();
    }

    function test_RejectPendingParticipant() public {
        _registerRahim();
        vm.prank(tania);
        registry.rejectParticipant(RAHIM);
        assertEq(_status(RAHIM), uint8(AccessRegistry.Status.Rejected));
        assertFalse(registry.hasRole(SELLER, rahim));
    }

    function test_SuperAdminRemovesStaff() public {
        vm.prank(superAdmin);
        registry.rejectParticipant(TANIA);
        assertFalse(registry.hasRole(ADMIN, tania));
    }

    function test_SameStatusReverts() public {
        _registerRahim();
        vm.startPrank(tania);
        registry.verifyParticipant(RAHIM);
        vm.expectRevert(
            abi.encodeWithSelector(AccessRegistry.StatusUnchanged.selector, RAHIM, AccessRegistry.Status.Verified)
        );
        registry.verifyParticipant(RAHIM);
        vm.stopPrank();
    }

    function test_UnknownParticipant() public {
        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.ParticipantNotFound.selector, RAHIM));
        registry.verifyParticipant(RAHIM);
        assertFalse(registry.isVerified(RAHIM));
        assertEq(_status(RAHIM), uint8(AccessRegistry.Status.None));
        assertEq(registry.participantOf(rahim), bytes32(0));
    }

    // --- details hash -------------------------------------------------------

    function test_AdminUpdatesDetailsHash() public {
        _registerRahim();
        bytes32 v2 = keccak256("rahim-details-v2");
        vm.warp(block.timestamp + 1 days);

        vm.expectEmit(address(registry));
        emit AccessRegistry.ParticipantDetailsUpdated(RAHIM, RAHIM_DETAILS, v2, tania);
        vm.prank(tania);
        registry.updateDetailsHash(RAHIM, v2);

        AccessRegistry.Participant memory p = registry.getParticipant(RAHIM);
        assertEq(p.detailsHash, v2);
        assertEq(uint8(p.status), uint8(AccessRegistry.Status.Pending)); // unchanged
        assertEq(p.updatedAt, block.timestamp);
        assertLt(p.registeredAt, p.updatedAt);
    }

    function test_UpdateDetailsHashGuards() public {
        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.ParticipantNotFound.selector, RAHIM));
        registry.updateDetailsHash(RAHIM, keccak256("x"));

        _registerRahim();
        vm.prank(tania);
        vm.expectRevert(AccessRegistry.ZeroValue.selector);
        registry.updateDetailsHash(RAHIM, bytes32(0));

        vm.prank(imran);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.NotAuthorized.selector, imran));
        registry.updateDetailsHash(RAHIM, keccak256("x"));
    }

    // --- key replacement ------------------------------------------------------

    function test_ChangeAccountMovesRole() public {
        _registerRahim();
        vm.prank(tania);
        registry.verifyParticipant(RAHIM);

        address newKey = makeAddr("rahim-new");
        vm.expectEmit(address(registry));
        emit AccessRegistry.ParticipantAccountChanged(RAHIM, rahim, newKey, tania);
        vm.prank(tania);
        registry.changeAccount(RAHIM, newKey);

        assertEq(registry.getParticipant(RAHIM).account, newKey);
        assertEq(registry.participantOf(newKey), RAHIM);
        assertEq(registry.participantOf(rahim), bytes32(0));
        assertTrue(registry.hasRole(SELLER, newKey));
        assertFalse(registry.hasRole(SELLER, rahim));
    }

    function test_ChangeAccountWhilePendingGrantsNothing() public {
        _registerRahim();
        address newKey = makeAddr("rahim-new");
        vm.prank(tania);
        registry.changeAccount(RAHIM, newKey);
        assertFalse(registry.hasRole(SELLER, newKey));

        vm.prank(tania);
        registry.verifyParticipant(RAHIM);
        assertTrue(registry.hasRole(SELLER, newKey));
    }

    function test_RetiredKeyCannotBeReused() public {
        _registerRahim();
        vm.prank(tania);
        registry.changeAccount(RAHIM, makeAddr("rahim-new"));

        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.AccountAlreadyUsed.selector, rahim));
        registry.registerParticipant(keccak256("SELLER-0002"), SELLER, rahim, keccak256("x"));

        vm.prank(tania);
        vm.expectRevert(abi.encodeWithSelector(AccessRegistry.AccountAlreadyUsed.selector, rahim));
        registry.changeAccount(RAHIM, rahim);
    }

    function test_SuperAdminReplacesStaffKey() public {
        address newKey = makeAddr("tania-new");
        vm.prank(superAdmin);
        registry.changeAccount(TANIA, newKey);
        assertTrue(registry.hasRole(ADMIN, newKey));
        assertFalse(registry.hasRole(ADMIN, tania));
    }

    // --- AccessGuarded ------------------------------------------------------

    function test_GuardedIdentifiesCaller() public {
        GuardedMock guarded = new GuardedMock(registry);
        _registerRahim();
        vm.prank(tania);
        registry.verifyParticipant(RAHIM);

        vm.prank(rahim);
        guarded.sellerOnly();
        assertEq(guarded.lastCaller(), RAHIM);
    }

    function test_GuardedBlocksUnverified() public {
        GuardedMock guarded = new GuardedMock(registry);
        _registerRahim(); // pending: key has no role yet
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, rahim, SELLER));
        guarded.sellerOnly();
    }

    function test_GuardedFollowsRejection() public {
        GuardedMock guarded = new GuardedMock(registry);
        _registerRahim();
        vm.startPrank(tania);
        registry.verifyParticipant(RAHIM);
        registry.rejectParticipant(RAHIM);
        vm.stopPrank();

        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, rahim, SELLER));
        guarded.sellerOnly();
    }

    function test_GuardedRejectsZeroRegistry() public {
        vm.expectRevert(AccessGuarded.ZeroRegistry.selector);
        new GuardedMock(AccessRegistry(address(0)));
    }
}
