// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {WarehouseReceipt} from "../contracts/warehouse/WarehouseReceipt.sol";
import {ProductRegistry} from "../contracts/catalog/ProductRegistry.sol";
import {Roles} from "../contracts/access/Roles.sol";

contract WarehouseReceiptTest is Test {
    AccessRegistry registry;
    WarehouseReceipt receipts;
    ProductRegistry products;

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
    address trade = makeAddr("orderBook"); // stands in for the order book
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
    bytes32 constant MAIZE_BOG = "MAIZE-BOG";
    bytes32 constant MAIZE_DHK = "MAIZE-DHK";

    bytes32 constant TANIA = keccak256("STAFF-ADMIN");

    bytes32 ADMIN;
    bytes32 WAREHOUSE;
    uint256 releases;

    function setUp() public {
        vm.warp(1_780_000_000);
        registry = new AccessRegistry(superAdmin);
        receipts = new WarehouseReceipt(registry);
        products = new ProductRegistry(registry, receipts);
        ADMIN = registry.ADMIN_ROLE();
        WAREHOUSE = registry.WAREHOUSE_ROLE();

        vm.startPrank(superAdmin);
        _person(TANIA, ADMIN, admin);
        _person(NASRIN, registry.INSPECTOR_ROLE(), nasrin);
        registry.registerParticipant(SHAPLA, registry.INSPECTOR_ROLE(), shapla, keccak256("shapla"));
        receipts.setLinkedContract(trade, true);
        receipts.setProductRegistry(products);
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
        receipts.setInspector(NASRIN, BOGURA, true);
        ProductRegistry.Terms memory terms =
            ProductRegistry.Terms({lotSize: 1_000, priceUnitSize: 1, tick: 10, priceLimitBps: 1_000, active: true});
        products.registerProduct(MAIZE_BOG, "MAIZE", BOGURA, terms, keccak256("maize bogura"));
        products.registerProduct(MAIZE_DHK, "MAIZE", DHAKA, terms, keccak256("maize dhaka"));
        vm.stopPrank();
    }

    // --- helpers ---------------------------------------------------------------

    function _person(bytes32 id, bytes32 role, address account) internal {
        registry.registerParticipant(id, role, account, keccak256(abi.encode(id)));
        registry.verifyParticipant(id);
    }

    /// Habib records 5,000 kg of Rahim's maize for 6 months; it waits for an inspector.
    function _record(bytes32 id) internal {
        vm.prank(habib);
        receipts.recordIntake(id, RAHIM, MAIZE_BOG, 5_000, uint64(block.timestamp + 180 days), keccak256("intake"));
    }

    /// ...and Nasrin, the site's inspector, confirms it: the receipt is issued.
    function _issue(bytes32 id) internal {
        _record(id);
        vm.prank(nasrin);
        receipts.confirmIntake(id);
    }

    /// Setup puts Nasrin at Bogura; assignment tests start from no site.
    function _unassignNasrin() internal {
        vm.prank(admin);
        receipts.setInspector(NASRIN, BOGURA, false);
    }

    /// The holder asks for `kg`, Habib hands it all over, and the holder confirms.
    function _collect(bytes32 id, address holder, uint256 kg) internal returns (bytes32 rel) {
        rel = _ask(id, holder, kg);
        vm.prank(habib);
        receipts.recordHandover(rel, kg, keccak256("handover"));
        vm.prank(holder);
        receipts.confirmRelease(rel);
    }

    /// The holder asks to collect `kg`: a new release.
    function _ask(bytes32 id, address holder, uint256 kg) internal returns (bytes32 rel) {
        rel = keccak256(abi.encode("REL", ++releases));
        vm.prank(holder);
        receipts.requestRelease(rel, id, kg, keccak256("collector"));
    }

    function _relStatus(bytes32 rel) internal view returns (WarehouseReceipt.ReleaseStatus) {
        return receipts.getRelease(rel).status;
    }

    function _relErr(bytes32 rel, WarehouseReceipt.ReleaseStatus st) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(WarehouseReceipt.WrongReleaseStatus.selector, rel, st);
    }

    function _intakeStatus(bytes32 id) internal view returns (uint8) {
        return uint8(receipts.getIntake(id).status);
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
        _unassignNasrin();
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
        _unassignNasrin();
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
        _unassignNasrin();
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
        receipts.recordIntake(R2, RAHIM, MAIZE_BOG, 100, expiry, keccak256("x"));
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteIsClosed.selector, BOGURA));
        receipts.assignOperator(FLOATING, BOGURA);

        // What it already holds is still looked after there.
        vm.prank(rafiq);
        receipts.recordRecheck(R1, uint64(block.timestamp + 365 days), keccak256("recheck"));
        vm.prank(nasrin);
        receipts.confirmRecheck(R1);
        _collect(R1, rahim, 5_000);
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

    function test_ProductRegistryIsLinkedOnceBySuperAdmin() public {
        bytes32 superRole = registry.DEFAULT_ADMIN_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, admin, superRole));
        receipts.setProductRegistry(products);

        vm.startPrank(superAdmin);
        vm.expectRevert(WarehouseReceipt.ProductRegistryAlreadySet.selector);
        receipts.setProductRegistry(products);

        WarehouseReceipt fresh = new WarehouseReceipt(registry);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        fresh.setProductRegistry(ProductRegistry(address(0)));
        vm.stopPrank();

        // Until it is linked, nothing can be taken in.
        vm.prank(admin);
        fresh.registerSite(BOGURA, keccak256("bogura"));
        vm.prank(admin);
        fresh.assignOperator(HABIB, BOGURA);
        vm.prank(habib);
        vm.expectRevert(WarehouseReceipt.ProductRegistryNotSet.selector);
        fresh.recordIntake(R1, RAHIM, MAIZE_BOG, 100, uint64(block.timestamp + 1 days), keccak256("x"));

        vm.expectEmit(address(fresh));
        emit WarehouseReceipt.ProductRegistrySet(address(products));
        vm.prank(superAdmin);
        fresh.setProductRegistry(products);
        assertEq(address(fresh.products()), address(products));
    }

    // --- issuing -------------------------------------------------------------------

    function test_OperatorRecordsAndInspectorConfirms() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.IntakeRecorded(R1, BOGURA, RAHIM, MAIZE_BOG, 5_000, expiry, keccak256("intake"), HABIB);
        _record(R1);

        // Recorded, but nothing is issued yet.
        WarehouseReceipt.Intake memory i = receipts.getIntake(R1);
        assertEq(i.siteId, BOGURA);
        assertEq(i.owner, RAHIM);
        assertEq(i.productId, MAIZE_BOG);
        assertEq(i.quantity, 5_000);
        assertEq(i.expiresAt, expiry);
        assertEq(i.recordedBy, HABIB);
        assertEq(i.decidedBy, bytes32(0));
        assertEq(_intakeStatus(R1), uint8(WarehouseReceipt.IntakeStatus.Pending));
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.None));

        vm.warp(block.timestamp + 1 days);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.IntakeConfirmed(R1, NASRIN);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptIssued(R1, BOGURA, RAHIM, "MAIZE", 5_000, expiry, keccak256("intake"), HABIB);
        vm.prank(nasrin);
        receipts.confirmIntake(R1);

        WarehouseReceipt.Receipt memory r = receipts.getReceipt(R1);
        assertEq(r.owner, RAHIM);
        assertEq(r.siteId, BOGURA);
        assertEq(r.quantity, 5_000);
        assertEq(r.produceCode, bytes32("MAIZE"));
        assertEq(r.productId, MAIZE_BOG);
        assertEq(r.parentId, bytes32(0));
        assertEq(r.issuedAt, block.timestamp);
        assertEq(uint8(r.status), uint8(WarehouseReceipt.Status.Issued));
        assertEq(receipts.ownerOf(R1), RAHIM);
        assertEq(receipts.getIntake(R1).decidedBy, NASRIN);
        assertEq(_intakeStatus(R1), uint8(WarehouseReceipt.IntakeStatus.Confirmed));
    }

    function test_RecordGuards() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.startPrank(habib);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.recordIntake(bytes32(0), RAHIM, MAIZE_BOG, 100, expiry, keccak256("x"));
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.recordIntake(R1, RAHIM, bytes32(0), 100, expiry, keccak256("x"));
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 0, expiry, keccak256("x"));
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 100, expiry, bytes32(0));
        // Only whole 100 kg units are stored.
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotWholeUnits.selector, 150));
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 150, expiry, keccak256("x"));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidExpiry.selector, block.timestamp));
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 100, uint64(block.timestamp), keccak256("x"));
        // A product that does not exist, or is kept at another warehouse.
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.ProductNotFound.selector, bytes32("NOPE")));
        receipts.recordIntake(R1, RAHIM, "NOPE", 100, expiry, keccak256("x"));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ProductNotAtSite.selector, MAIZE_DHK, BOGURA));
        receipts.recordIntake(R1, RAHIM, MAIZE_DHK, 100, expiry, keccak256("x"));
        vm.stopPrank();

        // An id is used once: pending, issued or rejected alike.
        _record(R1);
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExists.selector, R1));
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 100, expiry, keccak256("x"));
        vm.prank(nasrin);
        receipts.confirmIntake(R1);
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExists.selector, R1));
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 100, expiry, keccak256("x"));
    }

    function test_OnlySiteOperatorsRecord() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.prank(floating);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteOperator.selector, floating));
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 100, expiry, keccak256("x"));

        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, rahim, WAREHOUSE));
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 100, expiry, keccak256("x"));

        // An inspector cannot record, so one person never does both.
        bytes32 inspector = registry.INSPECTOR_ROLE();
        assertTrue(inspector != WAREHOUSE);
        vm.prank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, nasrin, WAREHOUSE));
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 100, expiry, keccak256("x"));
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
            receipts.recordIntake(R1, notSellers[i], MAIZE_BOG, 100, expiry, keccak256("x"));
        }

        vm.prank(admin);
        registry.verifyParticipant(nadia);
        vm.prank(habib);
        receipts.recordIntake(R1, nadia, MAIZE_BOG, 100, expiry, keccak256("x"));
        vm.prank(nasrin);
        receipts.confirmIntake(R1);
        assertEq(receipts.ownerOf(R1), nadia);
    }

    function test_OnlyAnInspectorOfTheSiteDecides() public {
        _record(R1);
        // The operator who recorded it, another operator, an inspector not yet
        // verified, and a seller: none of them.
        address[4] memory others = [habib, rafiq, shapla, rahim];
        for (uint256 i = 0; i < others.length; i++) {
            vm.startPrank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteInspector.selector, others[i]));
            receipts.confirmIntake(R1);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteInspector.selector, others[i]));
            receipts.rejectIntake(R1, keccak256("wet"));
            vm.stopPrank();
        }

        // An inspector of another site cannot either.
        vm.startPrank(admin);
        receipts.setInspector(NASRIN, BOGURA, false);
        receipts.setInspector(NASRIN, DHAKA, true);
        vm.stopPrank();
        vm.prank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteInspector.selector, nasrin));
        receipts.confirmIntake(R1);

        vm.prank(admin);
        receipts.setInspector(NASRIN, BOGURA, true);
        vm.prank(nasrin);
        receipts.confirmIntake(R1);
    }

    function test_InspectorRejectsAnIntake() public {
        _record(R1);
        vm.prank(nasrin);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.rejectIntake(R1, bytes32(0));

        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.IntakeRejected(R1, NASRIN, keccak256("too wet"));
        vm.prank(nasrin);
        receipts.rejectIntake(R1, keccak256("too wet"));
        assertEq(_intakeStatus(R1), uint8(WarehouseReceipt.IntakeStatus.Rejected));
        assertEq(receipts.getIntake(R1).decidedBy, NASRIN);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.None));

        // Final: neither confirmed nor rejected again, and its id stays used.
        vm.startPrank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.IntakeNotPending.selector, R1));
        receipts.confirmIntake(R1);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.IntakeNotPending.selector, R1));
        receipts.rejectIntake(R1, keccak256("again"));
        vm.stopPrank();
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExists.selector, R1));
        receipts.recordIntake(R1, RAHIM, MAIZE_BOG, 100, uint64(block.timestamp + 1 days), keccak256("x"));
    }

    function test_DecidingNeedsAPendingIntake() public {
        vm.startPrank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.IntakeNotPending.selector, R1));
        receipts.confirmIntake(R1);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.IntakeNotPending.selector, R1));
        receipts.rejectIntake(R1, keccak256("x"));
        vm.stopPrank();

        _issue(R1);
        vm.prank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.IntakeNotPending.selector, R1));
        receipts.confirmIntake(R1);
    }

    function test_ConfirmingChecksAgainAtThatMoment() public {
        // The site closed while the intake waited.
        _record(R1);
        vm.prank(admin);
        receipts.setSiteClosed(BOGURA, true);
        vm.prank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.SiteIsClosed.selector, BOGURA));
        receipts.confirmIntake(R1);
        vm.prank(admin);
        receipts.setSiteClosed(BOGURA, false);

        // The seller lost access while it waited.
        vm.prank(admin);
        registry.rejectParticipant(RAHIM);
        vm.prank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotASeller.selector, RAHIM));
        receipts.confirmIntake(R1);
        vm.prank(admin);
        registry.verifyParticipant(RAHIM);

        // The storage term ran out while it waited.
        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.warp(expiry);
        vm.prank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidExpiry.selector, expiry));
        receipts.confirmIntake(R1);

        // A rejection still closes it.
        vm.prank(nasrin);
        receipts.rejectIntake(R1, keccak256("term ran out"));
        assertEq(_intakeStatus(R1), uint8(WarehouseReceipt.IntakeStatus.Rejected));
    }

    function test_PausedProductsAreStillTakenIn() public {
        ProductRegistry.Terms memory paused =
            ProductRegistry.Terms({lotSize: 1_000, priceUnitSize: 1, tick: 10, priceLimitBps: 1_000, active: false});
        vm.prank(admin);
        products.setTerms(MAIZE_BOG, paused, keccak256("paused"));
        _issue(R1);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.Issued));
    }

    // --- expiry -----------------------------------------------------------------------------

    function test_ExpiredReceiptCannotMove() public {
        _issue(R1);
        vm.warp(receipts.getReceipt(R1).expiresAt);

        vm.prank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExpired.selector, R1));
        receipts.lockUnits(R1, 100);

        // Still collectable.
        _collect(R1, rahim, 5_000);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.Collected));
    }

    function test_OperatorRechecksAndInspectorExtends() public {
        _issue(R1);
        uint64 first = receipts.getReceipt(R1).expiresAt;
        uint64 later = uint64(block.timestamp + 365 days);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.RecheckRecorded(R1, later, keccak256("recheck"), RAFIQ);
        vm.prank(rafiq); // a colleague at the same site
        receipts.recordRecheck(R1, later, keccak256("recheck"));
        // Waiting: the term is as it was.
        assertEq(receipts.getReceipt(R1).expiresAt, first);
        WarehouseReceipt.Recheck memory c = receipts.getRecheck(R1);
        assertEq(c.newExpiresAt, later);
        assertEq(c.recordedBy, RAFIQ);

        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ExpiryExtended(R1, later, keccak256("recheck"), NASRIN);
        vm.prank(nasrin);
        receipts.confirmRecheck(R1);
        assertEq(receipts.getReceipt(R1).expiresAt, later);
        assertEq(receipts.getRecheck(R1).recordedBy, bytes32(0));

        vm.warp(block.timestamp + 200 days); // past the original expiry
        vm.prank(trade); // still sellable
        receipts.lockUnits(R1, 100);
        assertEq(receipts.lockedQuantity(R1), 100);
    }

    function test_AnExpiredReceiptCannotTradeUntilRecheckedAndExtended() public {
        _issue(R1);
        uint64 first = receipts.getReceipt(R1).expiresAt;
        vm.warp(first);
        vm.startPrank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExpired.selector, R1));
        receipts.lockUnits(R1, 100);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExpired.selector, R1));
        receipts.transferPart(R1, 100, SABBIR);
        vm.stopPrank();
        vm.prank(habib);
        receipts.recordRecheck(R1, first + 90 days, keccak256("dry, sound"));
        vm.prank(nasrin);
        receipts.confirmRecheck(R1);
        vm.prank(trade);
        receipts.transferPart(R1, 100, SABBIR);
    }

    function test_InspectorRejectsARecheck() public {
        _issue(R1);
        uint64 first = receipts.getReceipt(R1).expiresAt;
        vm.prank(habib);
        receipts.recordRecheck(R1, first + 90 days, keccak256("x"));
        // One at a time.
        vm.prank(rafiq);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.RecheckPending.selector, R1));
        receipts.recordRecheck(R1, first + 60 days, keccak256("y"));

        vm.prank(nasrin);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.rejectRecheck(R1, bytes32(0));
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.RecheckRejected(R1, NASRIN, keccak256("weevils"));
        vm.prank(nasrin);
        receipts.rejectRecheck(R1, keccak256("weevils"));
        assertEq(receipts.getReceipt(R1).expiresAt, first);

        // Nothing waits now; another may be recorded.
        vm.startPrank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NoRecheckPending.selector, R1));
        receipts.confirmRecheck(R1);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NoRecheckPending.selector, R1));
        receipts.rejectRecheck(R1, keccak256("x"));
        vm.stopPrank();
        vm.prank(rafiq);
        receipts.recordRecheck(R1, first + 60 days, keccak256("y"));
    }

    function test_RecheckGuards() public {
        _issue(R1);
        uint64 current = receipts.getReceipt(R1).expiresAt;

        vm.prank(dalia); // other site
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteOperator.selector, dalia));
        receipts.recordRecheck(R1, current + 1, keccak256("x"));

        vm.startPrank(habib);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.recordRecheck(R1, current + 1, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidExpiry.selector, current));
        receipts.recordRecheck(R1, current, keccak256("x"));
        vm.warp(current + 10);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidExpiry.selector, current + 5));
        receipts.recordRecheck(R1, current + 5, keccak256("x")); // already in the past
        vm.stopPrank();

        // Only an inspector of the site confirms or rejects.
        vm.prank(habib);
        receipts.recordRecheck(R1, current + 30 days, keccak256("x"));
        address[3] memory others = [habib, shapla, rahim];
        for (uint256 i = 0; i < others.length; i++) {
            vm.startPrank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteInspector.selector, others[i]));
            receipts.confirmRecheck(R1);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteInspector.selector, others[i]));
            receipts.rejectRecheck(R1, keccak256("x"));
            vm.stopPrank();
        }

        // Checked again when confirmed: the day has since passed, or the crop has left.
        vm.warp(current + 30 days);
        vm.prank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidExpiry.selector, current + 30 days));
        receipts.confirmRecheck(R1);
        vm.prank(nasrin);
        receipts.rejectRecheck(R1, keccak256("too late"));
        vm.prank(habib);
        receipts.recordRecheck(R1, current + 90 days, keccak256("x"));
        _collect(R1, rahim, 5_000);
        vm.prank(nasrin);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Collected));
        receipts.confirmRecheck(R1);
        vm.prank(habib);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Collected));
        receipts.recordRecheck(R1, current + 1 days + 100 days, keccak256("x"));
    }

    function test_NoRecheckOfAnUnknownReceipt() public {
        vm.prank(nasrin);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, R1));
        receipts.confirmRecheck(R1);
    }

    function test_UnknownReceipt() public {
        bytes memory notFound = abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, R1);
        vm.startPrank(habib);
        vm.expectRevert(notFound);
        receipts.requestRelease("REL-X", R1, 100, keccak256("x"));
        vm.expectRevert(notFound);
        receipts.recordRecheck(R1, uint64(block.timestamp + 1 days), keccak256("x"));
        vm.stopPrank();
        assertEq(receipts.ownerOf(R1), bytes32(0));
    }

    // --- kilograms held for orders (order book hooks) ------------------------------------------

    function test_ALinkedContractHoldsKilograms() public {
        _issue(R1);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.UnitsLocked(R1, 3_000, trade);
        vm.prank(trade);
        receipts.lockUnits(R1, 3_000);
        assertEq(receipts.lockedQuantity(R1), 3_000);
        vm.prank(trade);
        receipts.lockUnits(R1, 2_000);
        // All 5,000 held: no more.
        vm.prank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 100, 0));
        receipts.lockUnits(R1, 100);

        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.UnitsUnlocked(R1, 1_000, trade);
        vm.prank(trade);
        receipts.unlockUnits(R1, 1_000);
        assertEq(receipts.lockedQuantity(R1), 4_000);
    }

    function test_HeldKilogramsCantBeMovedOrCollected() public {
        _issue(R1);
        vm.prank(trade);
        receipts.lockUnits(R1, 3_000);
        // Only the 2,000 kg not held move to someone else.
        vm.prank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 2_100, 2_000));
        receipts.transferPart(R1, 2_100, SABBIR);
        vm.prank(trade);
        receipts.transferPart(R1, 2_000, SABBIR);
        // Held kilograms can't be asked to be collected.
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 100, 0));
        receipts.requestRelease("REL-X", R1, 100, keccak256("x"));
        // Re-checking is fine: it moves no kilograms.
        vm.prank(habib);
        receipts.recordRecheck(R1, uint64(block.timestamp + 365 days), keccak256("recheck"));
        vm.prank(nasrin);
        receipts.confirmRecheck(R1);

        vm.prank(trade);
        receipts.unlockUnits(R1, 3_000);
        _collect(R1, rahim, 3_000);
    }

    function test_HoldGuards() public {
        _issue(R1);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, sabbir));
        receipts.lockUnits(R1, 100);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, sabbir));
        receipts.unlockUnits(R1, 100);

        vm.startPrank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotWholeUnits.selector, 150));
        receipts.lockUnits(R1, 150);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 0, 5_000));
        receipts.lockUnits(R1, 0);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, R2));
        receipts.lockUnits(R2, 100);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, R2));
        receipts.unlockUnits(R2, 100);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 0, 0));
        receipts.unlockUnits(R1, 0);
        receipts.lockUnits(R1, 500);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 600, 500));
        receipts.unlockUnits(R1, 600);
        // A collected receipt takes no hold.
        receipts.unlockUnits(R1, 500);
        vm.stopPrank();
        _collect(R1, rahim, 5_000);
        vm.prank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.WrongStatus.selector, R1, WarehouseReceipt.Status.Collected));
        receipts.lockUnits(R1, 100);
    }

    function test_AnExpiredReceiptTakesNoHoldButReleasesOne() public {
        _issue(R1);
        vm.prank(trade);
        receipts.lockUnits(R1, 1_000);
        vm.warp(block.timestamp + 180 days);
        vm.prank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExpired.selector, R1));
        receipts.lockUnits(R1, 100);
        vm.prank(trade);
        receipts.unlockUnits(R1, 1_000);
        assertEq(receipts.lockedQuantity(R1), 0);
    }

    function test_HeldKilogramsGoToTheBuyerWhenTheTradeSettles() public {
        _issue(R1);
        vm.prank(trade);
        receipts.lockUnits(R1, 3_000);
        bytes32 expectedChild = keccak256(abi.encode(R1, uint256(1)));
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PartTransferred(R1, expectedChild, SABBIR, 1_000);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptTransferred(expectedChild, RAHIM, SABBIR, trade);
        vm.prank(trade);
        bytes32 child = receipts.transferLocked(R1, 1_000, SABBIR);
        assertEq(child, expectedChild);
        assertEq(receipts.lockedQuantity(R1), 2_000);
        assertEq(receipts.getReceipt(R1).quantity, 4_000);
        assertEq(receipts.ownerOf(child), SABBIR);
        assertEq(receipts.lockedQuantity(child), 0);
        assertEq(_status(child), uint8(WarehouseReceipt.Status.Issued));

        // Free kilograms move with transferPart, held ones only this way.
        vm.prank(trade);
        receipts.transferPart(R1, 2_000, MITU);
        vm.prank(trade);
        receipts.transferLocked(R1, 2_000, MITU);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.SoldOut));
        assertEq(receipts.lockedQuantity(R1), 0);
    }

    function test_TransferLockedGuards() public {
        _issue(R1);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, sabbir));
        receipts.transferLocked(R1, 100, SABBIR);

        vm.startPrank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, R2));
        receipts.transferLocked(R2, 100, SABBIR);
        // Nothing held yet.
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 100, 0));
        receipts.transferLocked(R1, 100, SABBIR);
        receipts.lockUnits(R1, 500);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 0, 500));
        receipts.transferLocked(R1, 0, SABBIR);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 600, 500));
        receipts.transferLocked(R1, 600, SABBIR);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotWholeUnits.selector, 150));
        receipts.transferLocked(R1, 150, SABBIR);
        // Not to its own holder.
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidRecipient.selector, RAHIM));
        receipts.transferLocked(R1, 100, RAHIM);
        vm.stopPrank();

        // Not once expired: the order book ends such orders instead.
        vm.warp(block.timestamp + 180 days);
        vm.prank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExpired.selector, R1));
        receipts.transferLocked(R1, 100, SABBIR);
    }

    // --- collection --------------------------------------------------------------------------

    // --- holders ---------------------------------------------------------------

    function test_PartGoesToItsNewHolderAsAReceiptOfItsOwn() public {
        _issue(R1); // 5,000 kg, Rahim's
        vm.warp(block.timestamp + 1 days);
        bytes32 expectedChild = keccak256(abi.encode(R1, uint256(1)));
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.PartTransferred(R1, expectedChild, SABBIR, 1_200);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReceiptTransferred(expectedChild, RAHIM, SABBIR, trade);
        vm.prank(trade);
        bytes32 child = receipts.transferPart(R1, 1_200, SABBIR);
        assertEq(child, expectedChild);

        WarehouseReceipt.Receipt memory c = receipts.getReceipt(child);
        WarehouseReceipt.Receipt memory p = receipts.getReceipt(R1);
        assertEq(c.owner, SABBIR);
        assertEq(c.quantity, 1_200);
        assertEq(c.parentId, R1);
        assertEq(c.productId, MAIZE_BOG);
        assertEq(c.siteId, BOGURA);
        assertEq(c.detailsHash, p.detailsHash);
        assertEq(c.expiresAt, p.expiresAt);
        assertEq(c.issuedAt, block.timestamp);
        // An ordinary receipt: issued, not "sold" for delivery.
        assertEq(uint8(c.status), uint8(WarehouseReceipt.Status.Issued));
        assertEq(p.quantity, 3_800);
        assertEq(uint8(p.status), uint8(WarehouseReceipt.Status.Issued));

        // Its holder's to trade again, to a seller too, or to collect.
        vm.prank(trade);
        bytes32 again = receipts.transferPart(child, 200, KARIM);
        assertEq(receipts.ownerOf(again), KARIM);
        assertEq(receipts.getReceipt(child).quantity, 1_000);
        _collect(child, sabbir, 1_000);
        assertEq(_status(child), uint8(WarehouseReceipt.Status.Collected));
    }

    function test_AllOfItLeavesTheReceiptSoldOut() public {
        _issue(R1);
        vm.prank(trade);
        bytes32 child = receipts.transferPart(R1, 5_000, MITU);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.SoldOut));
        assertEq(receipts.getReceipt(R1).quantity, 0);
        assertEq(receipts.getReceipt(child).quantity, 5_000);
    }

    function test_TransferGuards() public {
        _issue(R1);
        // Only a linked contract.
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotAuthorized.selector, rahim));
        receipts.transferPart(R1, 100, SABBIR);

        vm.startPrank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, R2));
        receipts.transferPart(R2, 100, SABBIR);
        // Whole units, at least one, no more than it holds.
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 0, 5_000));
        receipts.transferPart(R1, 0, SABBIR);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 5_100, 5_000));
        receipts.transferPart(R1, 5_100, SABBIR);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotWholeUnits.selector, 150));
        receipts.transferPart(R1, 150, SABBIR);
        // A trader other than its holder: not itself, staff, nobody, or someone unverified.
        bytes32 nadia = keccak256("SELLER-0003");
        vm.stopPrank();
        bytes32 sellerRole = registry.SELLER_ROLE();
        vm.prank(admin);
        registry.registerParticipant(nadia, sellerRole, makeAddr("nadia"), keccak256("nadia"));
        bytes32[5] memory wrong = [RAHIM, HABIB, NASRIN, bytes32(0), nadia];
        for (uint256 i = 0; i < wrong.length; i++) {
            vm.prank(trade);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidRecipient.selector, wrong[i]));
            receipts.transferPart(R1, 100, wrong[i]);
        }

        // Not once expired, nor once collected.
        vm.warp(receipts.getReceipt(R1).expiresAt);
        vm.prank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptExpired.selector, R1));
        receipts.transferPart(R1, 100, SABBIR);
        _collect(R1, rahim, 5_000);
        vm.prank(trade);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Collected));
        receipts.transferPart(R1, 100, SABBIR);
    }

    // --- collection -----------------------------------------------------------------------------

    function test_HolderCollectsPartThenTheRest() public {
        _issue(R1); // 5,000 kg, Rahim's
        bytes32 rel = keccak256("REL-A");
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReleaseRequested(rel, R1, RAHIM, 2_000, keccak256("rahim's driver"));
        vm.prank(rahim);
        receipts.requestRelease(rel, R1, 2_000, keccak256("rahim's driver"));
        assertEq(receipts.releasingQuantity(R1), 2_000);
        assertEq(receipts.openRelease(R1), rel);
        assertEq(uint8(_relStatus(rel)), uint8(WarehouseReceipt.ReleaseStatus.Requested));

        // Set aside: the order book can't hold or move them.
        vm.startPrank(trade);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 3_100, 3_000));
        receipts.transferPart(R1, 3_100, SABBIR);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 3_100, 3_000));
        receipts.lockUnits(R1, 3_100);
        receipts.lockUnits(R1, 1_000);
        vm.stopPrank();

        // The truck takes 1,500 of the 2,000.
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.HandoverRecorded(rel, R1, 1_500, keccak256("slip"), HABIB);
        vm.prank(habib);
        receipts.recordHandover(rel, 1_500, keccak256("slip"));
        // Nothing has left the receipt until Rahim confirms.
        assertEq(receipts.getReceipt(R1).quantity, 5_000);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReleaseClosed(rel, R1, 1_500, RAHIM, bytes32(0));
        vm.prank(rahim);
        receipts.confirmRelease(rel);

        WarehouseReceipt.Release memory done = receipts.getRelease(rel);
        assertEq(done.receiptId, R1);
        assertEq(done.holder, RAHIM);
        assertEq(done.quantity, 2_000);
        assertEq(done.handedOver, 1_500);
        assertEq(done.handoverHash, keccak256("slip"));
        assertEq(done.operatorId, HABIB);
        assertEq(uint8(done.status), uint8(WarehouseReceipt.ReleaseStatus.Closed));
        assertEq(receipts.getReceipt(R1).quantity, 3_500);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.Issued));
        assertEq(receipts.releasingQuantity(R1), 0);
        assertEq(receipts.openRelease(R1), bytes32(0));

        // The rest, once the order lets go of it: Collected, and final.
        vm.prank(trade);
        receipts.unlockUnits(R1, 1_000);
        _collect(R1, rahim, 3_500);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.Collected));
        assertEq(receipts.getReceipt(R1).quantity, 0);
        vm.prank(rahim);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Collected));
        receipts.requestRelease("REL-Z", R1, 100, keccak256("x"));
        vm.prank(trade);
        vm.expectRevert(_err(R1, WarehouseReceipt.Status.Collected));
        receipts.lockUnits(R1, 100);
    }

    function test_AnExpiredReceiptCanStillBeCollected() public {
        _issue(R1);
        vm.warp(receipts.getReceipt(R1).expiresAt + 30 days);
        _collect(R1, rahim, 5_000);
        assertEq(_status(R1), uint8(WarehouseReceipt.Status.Collected));
    }

    function test_RequestGuards() public {
        _issue(R1);
        // Only its holder, while still a verified trader.
        address[3] memory others = [sabbir, habib, admin];
        for (uint256 i = 0; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotHolder.selector, others[i]));
            receipts.requestRelease("REL-A", R1, 100, keccak256("x"));
        }
        vm.startPrank(rahim);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.requestRelease(bytes32(0), R1, 100, keccak256("x"));
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.requestRelease("REL-A", R1, 100, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotWholeUnits.selector, 150));
        receipts.requestRelease("REL-A", R1, 150, keccak256("x"));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 0, 5_000));
        receipts.requestRelease("REL-A", R1, 0, keccak256("x"));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 5_100, 5_000));
        receipts.requestRelease("REL-A", R1, 5_100, keccak256("x"));
        vm.stopPrank();
        // Not kilograms held for orders.
        vm.prank(trade);
        receipts.lockUnits(R1, 3_000);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 2_100, 2_000));
        receipts.requestRelease("REL-A", R1, 2_100, keccak256("x"));

        // One open release at a time; an id once used is never reused.
        bytes32 first = _ask(R1, rahim, 1_000);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReleaseOpen.selector, R1, first));
        receipts.requestRelease("REL-A", R1, 100, keccak256("x"));
        vm.prank(rahim);
        receipts.cancelRelease(first);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReleaseExists.selector, first));
        receipts.requestRelease(first, R1, 100, keccak256("x"));

        // A recorded intake is not a receipt yet; a sold-out receipt has nothing left.
        _record(R2);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.ReceiptNotFound.selector, R2));
        receipts.requestRelease("REL-B", R2, 100, keccak256("x"));
        vm.prank(nasrin);
        receipts.confirmIntake(R2);
        vm.prank(trade);
        receipts.transferPart(R2, 5_000, SABBIR);
        vm.prank(rahim);
        vm.expectRevert(_err(R2, WarehouseReceipt.Status.SoldOut));
        receipts.requestRelease("REL-B", R2, 100, keccak256("x"));

        // A holder no longer verified can't ask.
        vm.prank(admin);
        registry.rejectParticipant(RAHIM);
        vm.prank(rahim);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotHolder.selector, rahim));
        receipts.requestRelease("REL-C", R1, 100, keccak256("x"));
    }

    function test_HolderTakesARequestBack() public {
        _issue(R1);
        bytes32 rel = _ask(R1, rahim, 2_000);
        vm.prank(sabbir);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotHolder.selector, sabbir));
        receipts.cancelRelease(rel);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReleaseCancelled(rel, R1, RAHIM, bytes32(0));
        vm.prank(rahim);
        receipts.cancelRelease(rel);
        assertEq(uint8(_relStatus(rel)), uint8(WarehouseReceipt.ReleaseStatus.Cancelled));
        assertEq(receipts.releasingQuantity(R1), 0);
        assertEq(receipts.openRelease(R1), bytes32(0));
        assertEq(receipts.getReceipt(R1).quantity, 5_000);
        vm.prank(rahim);
        vm.expectRevert(_relErr(rel, WarehouseReceipt.ReleaseStatus.Cancelled));
        receipts.cancelRelease(rel);

        // Not once the crop is handed over.
        bytes32 next = _ask(R1, rahim, 1_000);
        vm.prank(habib);
        receipts.recordHandover(next, 1_000, keccak256("slip"));
        vm.prank(rahim);
        vm.expectRevert(_relErr(next, WarehouseReceipt.ReleaseStatus.HandedOver));
        receipts.cancelRelease(next);
    }

    function test_OnlyAnOperatorOfTheSiteHandsOver() public {
        _issue(R1);
        bytes32 rel = _ask(R1, rahim, 2_000);
        address[4] memory others = [dalia, floating, admin, rahim];
        for (uint256 i = 0; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteOperator.selector, others[i]));
            receipts.recordHandover(rel, 2_000, keccak256("slip"));
        }
        vm.startPrank(habib);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.recordHandover(rel, 2_000, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotWholeUnits.selector, 150));
        receipts.recordHandover(rel, 150, keccak256("slip"));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 0, 2_000));
        receipts.recordHandover(rel, 0, keccak256("slip"));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 2_100, 2_000));
        receipts.recordHandover(rel, 2_100, keccak256("slip"));
        vm.expectRevert(_relErr("REL-NONE", WarehouseReceipt.ReleaseStatus.None));
        receipts.recordHandover("REL-NONE", 100, keccak256("slip"));
        vm.stopPrank();

        // An operator moved to another site loses it; the site's other operator has it.
        vm.prank(admin);
        receipts.assignOperator(HABIB, DHAKA);
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteOperator.selector, habib));
        receipts.recordHandover(rel, 2_000, keccak256("slip"));
        vm.prank(rafiq);
        receipts.recordHandover(rel, 2_000, keccak256("slip"));
        assertEq(receipts.getRelease(rel).operatorId, RAFIQ);
        vm.prank(rafiq);
        vm.expectRevert(_relErr(rel, WarehouseReceipt.ReleaseStatus.HandedOver));
        receipts.recordHandover(rel, 2_000, keccak256("slip"));
    }

    function test_OnlyTheHolderConfirms() public {
        _issue(R1);
        bytes32 rel = _ask(R1, rahim, 2_000);
        vm.prank(rahim);
        vm.expectRevert(_relErr(rel, WarehouseReceipt.ReleaseStatus.Requested));
        receipts.confirmRelease(rel);
        vm.prank(habib);
        receipts.recordHandover(rel, 2_000, keccak256("slip"));
        address[2] memory others = [sabbir, habib];
        for (uint256 i = 0; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotHolder.selector, others[i]));
            receipts.confirmRelease(rel);
        }
    }

    function test_AnAdminSettlesADispute() public {
        _issue(R1);
        // The operator records 2,000 kg; the collector says it is short.
        bytes32 rel = _ask(R1, rahim, 2_000);
        vm.prank(habib);
        receipts.recordHandover(rel, 2_000, keccak256("slip"));
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReleaseDisputed(rel, R1, keccak256("short"), HABIB);
        vm.prank(habib);
        receipts.disputeRelease(rel, keccak256("short"));
        vm.prank(rahim);
        vm.expectRevert(_relErr(rel, WarehouseReceipt.ReleaseStatus.Disputed));
        receipts.confirmRelease(rel);
        // Still set aside while it waits.
        assertEq(receipts.releasingQuantity(R1), 2_000);

        // The admin finds 1,800 kg left.
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReleaseClosed(rel, R1, 1_800, TANIA, keccak256("weighed again"));
        vm.prank(admin);
        receipts.resolveRelease(rel, 1_800, keccak256("weighed again"));
        assertEq(receipts.getRelease(rel).handedOver, 1_800);
        assertEq(receipts.getReceipt(R1).quantity, 3_200);
        assertEq(receipts.releasingQuantity(R1), 0);

        // The holder disputes one nothing was handed over for; the super admin
        // finds nothing left the warehouse.
        bytes32 next = _ask(R1, rahim, 1_000);
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReleaseDisputed(next, R1, keccak256("turned away"), RAHIM);
        vm.prank(rahim);
        receipts.disputeRelease(next, keccak256("turned away"));
        vm.expectEmit(address(receipts));
        emit WarehouseReceipt.ReleaseCancelled(next, R1, Roles.SUPER_ADMIN_ID, keccak256("nothing left"));
        vm.prank(superAdmin);
        receipts.resolveRelease(next, 0, keccak256("nothing left"));
        assertEq(uint8(_relStatus(next)), uint8(WarehouseReceipt.ReleaseStatus.Cancelled));
        assertEq(receipts.getReceipt(R1).quantity, 3_200);
        assertEq(receipts.openRelease(R1), bytes32(0));
    }

    function test_DisputeGuards() public {
        _issue(R1);
        bytes32 rel = _ask(R1, rahim, 2_000);
        // Only the holder or an operator of the site.
        address[3] memory others = [sabbir, dalia, admin];
        for (uint256 i = 0; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotSiteOperator.selector, others[i]));
            receipts.disputeRelease(rel, keccak256("x"));
        }
        vm.prank(rahim);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.disputeRelease(rel, bytes32(0));
        // Only a dispute is settled, by an admin.
        vm.prank(admin);
        vm.expectRevert(_relErr(rel, WarehouseReceipt.ReleaseStatus.Requested));
        receipts.resolveRelease(rel, 0, keccak256("x"));

        vm.prank(rahim);
        receipts.disputeRelease(rel, keccak256("x"));
        vm.prank(rahim);
        vm.expectRevert(_relErr(rel, WarehouseReceipt.ReleaseStatus.Disputed));
        receipts.disputeRelease(rel, keccak256("x"));
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, habib, ADMIN));
        receipts.resolveRelease(rel, 0, keccak256("x"));
        vm.startPrank(admin);
        vm.expectRevert(WarehouseReceipt.ZeroValue.selector);
        receipts.resolveRelease(rel, 0, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.NotWholeUnits.selector, 150));
        receipts.resolveRelease(rel, 150, keccak256("x"));
        vm.expectRevert(abi.encodeWithSelector(WarehouseReceipt.InvalidQuantity.selector, 2_100, 2_000));
        receipts.resolveRelease(rel, 2_100, keccak256("x"));
        receipts.resolveRelease(rel, 2_000, keccak256("x"));
        vm.stopPrank();
        // Settled is final.
        vm.prank(rahim);
        vm.expectRevert(_relErr(rel, WarehouseReceipt.ReleaseStatus.Closed));
        receipts.disputeRelease(rel, keccak256("x"));
    }
}
