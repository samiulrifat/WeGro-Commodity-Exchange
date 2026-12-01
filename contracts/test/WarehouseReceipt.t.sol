// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {WarehouseReceipt} from "../contracts/warehouse/WarehouseReceipt.sol";

contract WarehouseReceiptTest is Test {
    AccessRegistry registry;
    WarehouseReceipt receipts;

    address superAdmin = makeAddr("superAdmin");
    address admin = makeAddr("tania");
    address rahim = makeAddr("rahim"); // seller
    address karimAcc = makeAddr("karim"); // another seller
    address habib = makeAddr("habib"); // operator, Bogura site
    address rafiq = makeAddr("rafiq"); // operator, Bogura site
    address dalia = makeAddr("dalia"); // operator, Dhaka site
    address floating = makeAddr("floating"); // operator with no site
    address sabbir = makeAddr("sabbir"); // buyer
    address mitu = makeAddr("mitu"); // buyer
    address trade = makeAddr("tradeLedger"); // stands in for TradeLedger
    address nasrin = makeAddr("nasrin"); // quality inspector
    address shapla = makeAddr("shapla"); // quality inspector, not yet verified

    bytes32 constant RAHIM = keccak256("SELLER-0001");
    bytes32 constant KARIM = keccak256("SELLER-0002");
    bytes32 constant HABIB = keccak256("WAREHOUSE-0001");
    bytes32 constant RAFIQ = keccak256("WAREHOUSE-0002");
    bytes32 constant DALIA = keccak256("WAREHOUSE-0003");
    bytes32 constant FLOATING = keccak256("WAREHOUSE-0004");
    bytes32 constant SABBIR = keccak256("BUYER-0001");
    bytes32 constant MITU = keccak256("BUYER-0002");
    bytes32 constant NASRIN = keccak256("INSPECTOR-0001");
    bytes32 constant SHAPLA = keccak256("INSPECTOR-0002");

    bytes32 constant BOGURA = "WH-BOGURA-01";
    bytes32 constant DHAKA = "WH-DHAKA-02";
    bytes32 constant R1 = "RCPT-0001";
    bytes32 constant R2 = "RCPT-0002";

    bytes32 ADMIN;
    bytes32 WAREHOUSE;

    function setUp() public {
        vm.warp(1_780_000_000);
        registry = new AccessRegistry(superAdmin);
        receipts = new WarehouseReceipt(registry);
        ADMIN = registry.ADMIN_ROLE();
        WAREHOUSE = registry.WAREHOUSE_ROLE();

        vm.startPrank(superAdmin);
        _person(keccak256("STAFF-ADMIN"), ADMIN, admin);
        _person(NASRIN, registry.INSPECTOR_ROLE(), nasrin);
        registry.registerParticipant(SHAPLA, registry.INSPECTOR_ROLE(), shapla, keccak256("shapla"));
        receipts.setLinkedContract(trade, true);
        vm.stopPrank();

        vm.startPrank(admin);
        _person(RAHIM, registry.SELLER_ROLE(), rahim);
        _person(KARIM, registry.SELLER_ROLE(), karimAcc);
        _person(HABIB, WAREHOUSE, habib);
        _person(RAFIQ, WAREHOUSE, rafiq);
        _person(DALIA, WAREHOUSE, dalia);
        _person(FLOATING, WAREHOUSE, floating);
        _person(SABBIR, registry.BUYER_ROLE(), sabbir);
        _person(MITU, registry.BUYER_ROLE(), mitu);

        receipts.registerSite(BOGURA, keccak256("bogura licensed warehouse"));
        receipts.registerSite(DHAKA, keccak256("dhaka warehouse"));
        receipts.assignOperator(HABIB, BOGURA);
        receipts.assignOperator(RAFIQ, BOGURA);
        receipts.assignOperator(DALIA, DHAKA);
        vm.stopPrank();
    }

    // --- helpers ---------------------------------------------------------------

    function _person(bytes32 id, bytes32 role, address account) internal {
        registry.registerParticipant(id, role, account, keccak256(abi.encode(id)));
        registry.verifyParticipant(id);
    }

    /// Habib stores 5,000 kg of maize for 6 months.
    function _issue(bytes32 id) internal {
        vm.prank(habib);
        receipts.issueReceipt(id, RAHIM, "MAIZE", 5_000, uint64(block.timestamp + 180 days), keccak256("intake"));
    }

    function _status(bytes32 id) internal view returns (uint8) {
        return uint8(receipts.getReceipt(id).status);
    }

    function _err(bytes32 id, WarehouseReceipt.Status s) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(WarehouseReceipt.WrongStatus.selector, id, s);
    }

    // --- setup -------------------------------------------------------------------

    function test_SitesAndOperators() public view {
        assertEq(receipts.siteDetails(BOGURA), keccak256("bogura licensed warehouse"));
        assertEq(receipts.siteOf(HABIB), BOGURA);
        assertEq(receipts.siteOf(DALIA), DHAKA);
        assertEq(receipts.siteOf(FLOATING), bytes32(0));
    }

    function test_SiteGuards() public {
        vm.startPrank(admin);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.registerSite(bytes32(0), keccak256("x"));
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.registerSite("WH-NEW", bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteExists.selector, BOGURA));
        receipts.registerSite(BOGURA, keccak256("x"));

        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteNotFound.selector, bytes32("WH-NONE")));
        receipts.assignOperator(FLOATING, "WH-NONE");
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAWarehouseOperator.selector, SABBIR));
        receipts.assignOperator(SABBIR, BOGURA);

        receipts.assignOperator(RAFIQ, bytes32(0)); // removes Rafiq from the site
        assertEq(receipts.siteOf(RAFIQ), bytes32(0));
        vm.stopPrank();

        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, habib, ADMIN));
        receipts.registerSite("WH-NEW", keccak256("x"));
    }

    // --- quality inspectors ---------------------------------------------------------

    function test_AdminAssignsAnInspectorToSeveralSites() public {
        vm.startPrank(admin);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.InspectorAssigned(NASRIN, BOGURA, true);
        receipts.setInspector(NASRIN, BOGURA, true);
        receipts.setInspector(NASRIN, DHAKA, true);
        vm.stopPrank();
        assertTrue(receipts.inspects(BOGURA, NASRIN));
        assertTrue(receipts.inspects(DHAKA, NASRIN));

        // The super admin holds the admin's power to assign them.
        vm.prank(superAdmin);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.InspectorAssigned(NASRIN, DHAKA, false);
        receipts.setInspector(NASRIN, DHAKA, false);
        assertFalse(receipts.inspects(DHAKA, NASRIN));
        assertTrue(receipts.inspects(BOGURA, NASRIN));
    }

    function test_InspectorAssignmentGuards() public {
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteNotFound.selector, bytes32("WH-NONE")));
        receipts.setInspector(NASRIN, "WH-NONE", true);
        // Only a verified inspector: not an operator, not one still pending.
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAnInspector.selector, HABIB));
        receipts.setInspector(HABIB, BOGURA, true);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAnInspector.selector, SHAPLA));
        receipts.setInspector(SHAPLA, BOGURA, true);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InspectorUnchanged.selector, NASRIN, BOGURA));
        receipts.setInspector(NASRIN, BOGURA, false);

        receipts.setInspector(NASRIN, BOGURA, true);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InspectorUnchanged.selector, NASRIN, BOGURA));
        receipts.setInspector(NASRIN, BOGURA, true);
        vm.stopPrank();
    }

    /// A closed site takes no new inspector, but one can still leave it.
    function test_InspectorAssignmentOnClosedSites() public {
        vm.startPrank(admin);
        receipts.setInspector(NASRIN, BOGURA, true);
        receipts.setSiteClosed(BOGURA, true);
        receipts.setSiteClosed(DHAKA, true);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteIsClosed.selector, DHAKA));
        receipts.setInspector(NASRIN, DHAKA, true);
        receipts.setInspector(NASRIN, BOGURA, false);
        vm.stopPrank();
        assertFalse(receipts.inspects(BOGURA, NASRIN));
    }

    function test_OnlyAdminsAssignInspectors() public {
        // Not an operator, nor the inspector themselves.
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, habib, ADMIN));
        receipts.setInspector(NASRIN, BOGURA, true);
        vm.prank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, nasrin, ADMIN));
        receipts.setInspector(NASRIN, BOGURA, true);
    }

    function test_AdminUpdatesSiteDetails() public {
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.SiteUpdated(BOGURA, keccak256("bogura, new address"));
        vm.prank(admin);
        receipts.updateSite(BOGURA, keccak256("bogura, new address"));
        assertEq(receipts.siteDetails(BOGURA), keccak256("bogura, new address"));

        vm.startPrank(admin);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.updateSite(BOGURA, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteNotFound.selector, bytes32("WH-NONE")));
        receipts.updateSite("WH-NONE", keccak256("x"));
        vm.stopPrank();

        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, habib, ADMIN));
        receipts.updateSite(BOGURA, keccak256("x"));
    }

    function test_ClosedSiteTakesNoNewGoodsButKeepsItsReceipts() public {
        _issue(R1);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.SiteClosedSet(BOGURA, true);
        vm.prank(admin);
        receipts.setSiteClosed(BOGURA, true);
        assertTrue(receipts.siteClosed(BOGURA));

        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteIsClosed.selector, BOGURA));
        receipts.issueReceipt(R2, RAHIM, "MAIZE", 1, expiry, keccak256("x"));
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteIsClosed.selector, BOGURA));
        receipts.assignOperator(FLOATING, BOGURA);

        // What it already holds is still looked after there.
        vm.prank(rafiq);
        receipts.extendExpiry(R1, uint64(block.timestamp + 365 days), keccak256("recheck"));
        vm.prank(habib);
        receipts.markCollected(R1);
        assertEq(uint8(receipts.getReceipt(R1).status), uint8(WarehouseReceipt.Status.Collected));

        vm.prank(admin);
        receipts.setSiteClosed(BOGURA, false);
        _issue(R2);

        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteNotFound.selector, bytes32("WH-NONE")));
        receipts.setSiteClosed("WH-NONE", true);
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, habib, ADMIN));
        receipts.setSiteClosed(BOGURA, true);
    }

    function test_OnlySuperAdminLinksContracts() public {
        bytes32 superRole = registry.DEFAULT_ADMIN_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, superRole));
        receipts.setLinkedContract(admin, true);

        vm.startPrank(superAdmin);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.setLinkedContract(address(0), true);
        receipts.setLinkedContract(trade, false);
        vm.stopPrank();
        assertFalse(receipts.isLinkedContract(trade));
    }

    // --- issuing -------------------------------------------------------------------

    function test_IssueReceiptToSeller() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptIssued(R1, BOGURA, RAHIM, "MAIZE", 5_000, expiry, keccak256("intake"), HABIB);
        _issue(R1);

        WarehouseReceipt.Receipt memory r = receipts.getReceipt(R1);
        assertEq(r.owner, RAHIM);
        assertEq(r.siteId, BOGURA);
        assertEq(r.quantity, 5_000);
        assertEq(r.produceCode, bytes32("MAIZE"));
        assertEq(r.parentId, bytes32(0));
        assertEq(r.issuedAt, block.timestamp);
        assertEq(uint8(r.status), uint8(WarehouseReceipt.Status.Issued));
        assertEq(receipts.ownerOf(R1), RAHIM);
    }

    function test_IssueGuards() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.startPrank(habib);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.issueReceipt(bytes32(0), RAHIM, "MAIZE", 1, expiry, keccak256("x"));
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.issueReceipt(R1, RAHIM, bytes32(0), 1, expiry, keccak256("x"));
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.issueReceipt(R1, RAHIM, "MAIZE", 0, expiry, keccak256("x"));
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.issueReceipt(R1, RAHIM, "MAIZE", 1, expiry, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidExpiry.selector, block.timestamp));
        receipts.issueReceipt(R1, RAHIM, "MAIZE", 1, uint64(block.timestamp), keccak256("x"));
        vm.stopPrank();

        _issue(R1);
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExists.selector, R1));
        receipts.issueReceipt(R1, RAHIM, "MAIZE", 1, expiry, keccak256("x"));
    }

    function test_OnlySiteOperatorsIssue() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.prank(floating);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteOperator.selector, floating));
        receipts.issueReceipt(R1, RAHIM, "MAIZE", 1, expiry, keccak256("x"));

        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, rahim, WAREHOUSE));
        receipts.issueReceipt(R1, RAHIM, "MAIZE", 1, expiry, keccak256("x"));
    }

    function test_ReceiptGoesOnlyToAVerifiedSeller() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        bytes32 nadia = keccak256("SELLER-0003"); // registered, not yet verified
        vm.startPrank(admin);
        registry.registerParticipant(nadia, registry.SELLER_ROLE(), makeAddr("nadia"), keccak256("nadia"));
        vm.stopPrank();

        bytes32[4] memory notSellers = [SABBIR, HABIB, nadia, keccak256("NOBODY")];
        for (uint256 i = 0; i < notSellers.length; i++) {
            vm.prank(habib);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotASeller.selector, notSellers[i]));
            receipts.issueReceipt(R1, notSellers[i], "MAIZE", 1, expiry, keccak256("x"));
        }

        vm.prank(admin);
        registry.verifyParticipant(nadia);
        vm.prank(habib);
        receipts.issueReceipt(R1, nadia, "MAIZE", 1, expiry, keccak256("x"));
        assertEq(receipts.ownerOf(R1), nadia);
    }

    function test_IsOwnerSide() public view {
        // The owner themselves, as a seller; nobody else.
        assertTrue(receipts.isOwnerSide(RAHIM, rahim));
        assertFalse(receipts.isOwnerSide(RAHIM, karimAcc));
        assertFalse(receipts.isOwnerSide(RAHIM, admin));
        assertFalse(receipts.isOwnerSide(RAHIM, superAdmin));
        // A buyer owns only sold parts, which are not theirs to list.
        assertFalse(receipts.isOwnerSide(SABBIR, sabbir));
    }

    // --- expiry -----------------------------------------------------------------------------

    function test_ExpiredReceiptCannotMove() public {
        _issue(R1);
        vm.warp(receipts.getReceipt(R1).expiresAt);

        vm.prank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExpired.selector, R1));
        receipts.setListed(R1, true);

        // Still collectable.
        vm.prank(habib);
        receipts.markCollected(R1);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.Collected));
    }

    function test_SiteExtendsExpiryAfterRecheck() public {
        _issue(R1);
        uint64 later = uint64(block.timestamp + 365 days);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ExpiryExtended(R1, later, keccak256("recheck"), RAFIQ);
        vm.prank(rafiq); // a colleague at the same site
        receipts.extendExpiry(R1, later, keccak256("recheck"));
        assertEq(receipts.getReceipt(R1).expiresAt, later);

        vm.warp(block.timestamp + 200 days); // past the original expiry
        vm.prank(trade); // still sellable
        receipts.setListed(R1, true);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.Listed));
    }

    function test_ExtendExpiryGuards() public {
        _issue(R1);
        uint64 current = receipts.getReceipt(R1).expiresAt;

        vm.prank(dalia); // other site
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteOperator.selector, dalia));
        receipts.extendExpiry(R1, current + 1, keccak256("x"));

        vm.startPrank(habib);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.extendExpiry(R1, current + 1, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidExpiry.selector, current));
        receipts.extendExpiry(R1, current, keccak256("x"));
        vm.warp(current + 10);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidExpiry.selector, current + 5));
        receipts.extendExpiry(R1, current + 5, keccak256("x")); // already in the past
        receipts.markCollected(R1);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Collected));
        receipts.extendExpiry(R1, current + 1 days, keccak256("x"));
        vm.stopPrank();
    }

    // --- listing and sale (TradeLedger hooks) -------------------------------------------------

    function test_ListedReceiptIsLocked() public {
        _issue(R1);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptListed(R1, true);
        vm.prank(trade);
        receipts.setListed(R1, true);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.Listed));

        vm.prank(trade);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Listed));
        receipts.setListed(R1, true); // cannot be listed twice
        vm.prank(habib);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Listed));
        receipts.markCollected(R1);

        vm.prank(trade);
        receipts.setListed(R1, false); // listing withdrawn
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.Issued));
    }

    function test_PartialSaleSplitsReceipt() public {
        _issue(R1);
        vm.prank(trade);
        receipts.setListed(R1, true);

        bytes32 expectedChild = keccak256(abi.encode(R1, uint256(1)));
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptSplit(R1, expectedChild, SABBIR, 2_000);
        vm.prank(trade);
        bytes32 child = receipts.sellPart(R1, 2_000, SABBIR);
        assertEq(child, expectedChild);

        WarehouseReceipt.Receipt memory c = receipts.getReceipt(child);
        assertEq(c.owner, SABBIR);
        assertEq(c.quantity, 2_000);
        assertEq(c.parentId, R1);
        assertEq(c.siteId, BOGURA);
        assertEq(uint8(c.status), uint8(WarehouseReceipt.Status.Sold));
        assertEq(c.produceCode, bytes32("MAIZE"));
        assertEq(c.expiresAt, receipts.getReceipt(R1).expiresAt);

        // The parent keeps the rest, still Rahim's and still listed.
        WarehouseReceipt.Receipt memory p = receipts.getReceipt(R1);
        assertEq(p.quantity, 3_000);
        assertEq(p.owner, RAHIM);
        assertEq(uint8(p.status), uint8(WarehouseReceipt.Status.Listed));
        assertEq(receipts.splitCount(R1), 1);
    }

    function test_SellingEverythingSoldOut() public {
        _issue(R1);
        vm.startPrank(trade);
        receipts.setListed(R1, true);
        receipts.sellPart(R1, 2_000, SABBIR);
        bytes32 last = receipts.sellPart(R1, 3_000, MITU);
        vm.stopPrank();

        assertEq(receipts.getReceipt(R1).quantity, 0);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.SoldOut));
        assertEq(receipts.ownerOf(last), MITU);

        vm.prank(trade); // nothing left to relist
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.SoldOut));
        receipts.setListed(R1, true);
        vm.prank(habib); // or to extend
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.SoldOut));
        receipts.extendExpiry(R1, uint64(block.timestamp + 400 days), keccak256("x"));
    }

    function test_SoldPartIsCollectedThroughTrade() public {
        _issue(R1);
        vm.startPrank(trade);
        receipts.setListed(R1, true);
        bytes32 child = receipts.sellPart(R1, 2_000, SABBIR);
        vm.stopPrank();

        // Sold: no relisting, no direct collection by the operator.
        vm.prank(trade);
        vm.expectRevert(_err(child, WarehouseReceipt.Status.Sold));
        receipts.setListed(child, true);
        vm.prank(habib);
        vm.expectRevert(_err(child, WarehouseReceipt.Status.Sold));
        receipts.markCollected(child);

        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptCollected(child, HABIB);
        vm.prank(trade);
        receipts.collectSold(child, HABIB);
        assertEq(_status(child), uint8(WarehouseReceipt.Status.Collected));
    }

    function test_UnsoldRemainderReturnsToOwner() public {
        _issue(R1);
        vm.startPrank(trade);
        receipts.setListed(R1, true);
        receipts.sellPart(R1, 1_500, SABBIR);
        receipts.setListed(R1, false); // listing cancelled
        vm.stopPrank();

        WarehouseReceipt.Receipt memory p = receipts.getReceipt(R1);
        assertEq(p.owner, RAHIM);
        assertEq(p.quantity, 3_500);
        assertEq(uint8(p.status), uint8(WarehouseReceipt.Status.Issued));
        vm.prank(habib); // Rahim can take the rest out of the warehouse
        receipts.markCollected(R1);
    }

    function test_UnknownReceipt() public {
        bytes memory notFound = abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, R1);
        vm.startPrank(trade);
        vm.expectRevert(notFound);
        receipts.setListed(R1, true);
        vm.expectRevert(notFound);
        receipts.setListed(R1, false);
        vm.expectRevert(notFound);
        receipts.sellPart(R1, 1, SABBIR);
        vm.expectRevert(notFound);
        receipts.collectSold(R1, HABIB);
        vm.stopPrank();
        vm.startPrank(habib);
        vm.expectRevert(notFound);
        receipts.markCollected(R1);
        vm.expectRevert(notFound);
        receipts.extendExpiry(R1, uint64(block.timestamp + 1 days), keccak256("x"));
        vm.stopPrank();
        assertEq(receipts.ownerOf(R1), bytes32(0));
    }

    function test_CollectSoldGuards() public {
        _issue(R1);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, admin));
        receipts.collectSold(R1, HABIB);
        vm.prank(trade);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Issued));
        receipts.collectSold(R1, HABIB); // not sold
    }

    function test_SaleHookGuards() public {
        _issue(R1);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, admin));
        receipts.setListed(R1, true);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, admin));
        receipts.sellPart(R1, 1, SABBIR);

        vm.startPrank(trade);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Issued));
        receipts.setListed(R1, false); // not listed
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Issued));
        receipts.sellPart(R1, 1, SABBIR); // must be listed first

        receipts.setListed(R1, true);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidRecipient.selector, bytes32(0)));
        receipts.sellPart(R1, 1, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidRecipient.selector, RAHIM));
        receipts.sellPart(R1, 1, RAHIM); // current owner
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 0, 5_000));
        receipts.sellPart(R1, 0, SABBIR);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 5_001, 5_000));
        receipts.sellPart(R1, 5_001, SABBIR);
        vm.stopPrank();
    }

    // --- collection --------------------------------------------------------------------------

    function test_CollectionIsFinal() public {
        _issue(R1);
        vm.prank(rafiq);
        receipts.markCollected(R1);

        vm.prank(habib);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Collected));
        receipts.markCollected(R1);
        vm.prank(trade);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Collected));
        receipts.setListed(R1, true);
    }

    function test_OnlyIssuingSiteCollects() public {
        _issue(R1);
        address[3] memory others = [dalia, floating, admin];
        for (uint256 i = 0; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteOperator.selector, others[i]));
            receipts.markCollected(R1);
        }
    }

    function test_RemovedOperatorLosesAccess() public {
        _issue(R1);
        vm.prank(admin);
        receipts.assignOperator(HABIB, DHAKA); // Habib moves to Dhaka
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteOperator.selector, habib));
        receipts.markCollected(R1);
        vm.prank(rafiq);
        receipts.markCollected(R1);
    }
}
