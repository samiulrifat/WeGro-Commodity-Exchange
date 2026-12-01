// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AccessRegistry} from "../contracts/access/AccessRegistry.sol";
import {AccessGuarded} from "../contracts/access/AccessGuarded.sol";
import {ProductRegistry} from "../contracts/catalog/ProductRegistry.sol";
import {WarehouseReceipt} from "../contracts/warehouse/WarehouseReceipt.sol";

contract ProductRegistryTest is Test {
    AccessRegistry registry;
    WarehouseReceipt receipts;
    ProductRegistry products;

    address superAdmin = makeAddr("superAdmin");
    address admin = makeAddr("tania");
    address habib = makeAddr("habib"); // warehouse operator
    address nasrin = makeAddr("nasrin"); // quality inspector

    bytes32 constant BOGURA = "WH-BOGURA-01";
    bytes32 constant DHAKA = "WH-DHAKA-02";
    bytes32 constant PADDY = "PADDY";
    bytes32 constant P1 = "PADDY-BRRI28-BOG";
    bytes32 constant HASH1 = keccak256("paddy brri-28 bogura, moisture 14%");
    bytes32 constant HASH2 = keccak256("paddy brri-28 bogura, renamed");

    bytes32 ADMIN;

    function setUp() public {
        registry = new AccessRegistry(superAdmin);
        receipts = new WarehouseReceipt(registry);
        products = new ProductRegistry(registry, receipts);
        ADMIN = registry.ADMIN_ROLE();

        vm.startPrank(superAdmin);
        _person(keccak256("STAFF-ADMIN"), ADMIN, admin);
        _person(keccak256("INSPECTOR-1"), registry.INSPECTOR_ROLE(), nasrin);
        vm.stopPrank();

        vm.startPrank(admin);
        _person(keccak256("WAREHOUSE-1"), registry.WAREHOUSE_ROLE(), habib);
        receipts.registerSite(BOGURA, keccak256("bogura"));
        receipts.registerSite(DHAKA, keccak256("dhaka"));
        vm.stopPrank();
    }

    function _person(bytes32 id, bytes32 role, address account) internal {
        registry.registerParticipant(id, role, account, keccak256(abi.encode(id)));
        registry.verifyParticipant(id);
    }

    /// One tonne lots, priced per kg, in 10-poisha steps, within 10% a day.
    function _terms() internal pure returns (ProductRegistry.Terms memory) {
        return ProductRegistry.Terms({lotSize: 1_000, priceUnitSize: 1, tick: 10, priceLimitBps: 1_000, active: true});
    }

    function _register() internal {
        vm.prank(admin);
        products.registerProduct(P1, PADDY, BOGURA, _terms(), HASH1);
    }

    // --- registering ----------------------------------------------------------

    function test_AdminRegistersAProductAsVersionOne() public {
        vm.expectEmit(address(products));
        emit ProductRegistry.ProductRegistered(P1, PADDY, BOGURA);
        vm.expectEmit(address(products));
        emit ProductRegistry.ProductTermsSet(P1, 1, 1_000, 1, 10, 1_000, true, HASH1);
        _register();

        (ProductRegistry.Product memory p, ProductRegistry.Terms memory t) = products.getProduct(P1);
        assertEq(p.produceCode, PADDY);
        assertEq(p.siteId, BOGURA);
        assertEq(p.detailsHash, HASH1);
        assertEq(p.version, 1);
        assertEq(t.lotSize, 1_000);
        assertEq(t.priceUnitSize, 1);
        assertEq(t.tick, 10);
        assertEq(t.priceLimitBps, 1_000);
        assertTrue(t.active);
        assertEq(address(products.warehouse()), address(receipts));
    }

    function test_SuperAdminRegistersToo() public {
        vm.prank(superAdmin);
        products.registerProduct(P1, PADDY, DHAKA, _terms(), HASH1);
        (ProductRegistry.Product memory p,) = products.getProduct(P1);
        assertEq(p.siteId, DHAKA);
    }

    function test_OnlyAdminsRegisterOrChangeTerms() public {
        for (uint256 i = 0; i < 2; i++) {
            address who = i == 0 ? habib : nasrin;
            vm.prank(who);
            vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, who, ADMIN));
            products.registerProduct(P1, PADDY, BOGURA, _terms(), HASH1);
        }
        _register();
        vm.prank(habib);
        vm.expectRevert(abi.encodeWithSelector(AccessGuarded.MissingRole.selector, habib, ADMIN));
        products.setTerms(P1, _terms(), HASH2);
    }

    function test_RegisterGuards() public {
        vm.startPrank(admin);
        vm.expectRevert(ProductRegistry.ZeroValue.selector);
        products.registerProduct(bytes32(0), PADDY, BOGURA, _terms(), HASH1);
        vm.expectRevert(ProductRegistry.ZeroValue.selector);
        products.registerProduct(P1, bytes32(0), BOGURA, _terms(), HASH1);
        vm.expectRevert(ProductRegistry.ZeroValue.selector);
        products.registerProduct(P1, PADDY, BOGURA, _terms(), bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.SiteNotFound.selector, bytes32("WH-NONE")));
        products.registerProduct(P1, PADDY, "WH-NONE", _terms(), HASH1);
        receipts.setSiteClosed(DHAKA, true);
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.SiteIsClosed.selector, DHAKA));
        products.registerProduct(P1, PADDY, DHAKA, _terms(), HASH1);

        products.registerProduct(P1, PADDY, BOGURA, _terms(), HASH1);
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.ProductExists.selector, P1));
        products.registerProduct(P1, PADDY, BOGURA, _terms(), HASH1);
        vm.stopPrank();
    }

    function test_RefusesTermsThatCannotBeTraded() public {
        ProductRegistry.Terms[6] memory bad;
        for (uint256 i = 0; i < bad.length; i++) {
            bad[i] = _terms();
        }
        bad[0].lotSize = 0;
        bad[1].priceUnitSize = 0;
        bad[2].priceUnitSize = 3; // 1,000 kg is no whole number of 3 kg units
        bad[3].tick = 0;
        bad[4].priceLimitBps = 0;
        bad[5].priceLimitBps = 10_001;
        vm.startPrank(admin);
        for (uint256 i = 0; i < bad.length; i++) {
            vm.expectRevert(ProductRegistry.InvalidTerms.selector);
            products.registerProduct(P1, PADDY, BOGURA, bad[i], HASH1);
        }
        // The widest limit is 100%, and a price unit may be the whole lot.
        ProductRegistry.Terms memory edge = _terms();
        edge.priceLimitBps = 10_000;
        edge.priceUnitSize = 1_000;
        products.registerProduct(P1, PADDY, BOGURA, edge, HASH1);
        vm.stopPrank();
    }

    function test_RejectsAZeroWarehouse() public {
        vm.expectRevert(ProductRegistry.ZeroDependency.selector);
        new ProductRegistry(registry, WarehouseReceipt(address(0)));
    }

    // --- changing terms -------------------------------------------------------

    function test_NewTermsAreTheNextVersionAndEarlierOnesStay() public {
        _register();
        ProductRegistry.Terms memory next = _terms();
        next.lotSize = 2_000;
        next.tick = 25;
        next.priceLimitBps = 500;
        vm.expectEmit(address(products));
        emit ProductRegistry.ProductTermsSet(P1, 2, 2_000, 1, 25, 500, true, HASH2);
        vm.prank(admin);
        products.setTerms(P1, next, HASH2);

        (ProductRegistry.Product memory p, ProductRegistry.Terms memory t) = products.getProduct(P1);
        assertEq(p.version, 2);
        assertEq(p.detailsHash, HASH2);
        assertEq(t.lotSize, 2_000);
        // An order placed under version 1 still reads version 1's terms.
        ProductRegistry.Terms memory old = products.termsAt(P1, 1);
        assertEq(old.lotSize, 1_000);
        assertEq(old.tick, 10);
        assertEq(products.termsAt(P1, 2).tick, 25);
        // The crop and site never change.
        assertEq(p.produceCode, PADDY);
        assertEq(p.siteId, BOGURA);
    }

    function test_PausingAndResumingAreVersionsToo() public {
        _register();
        ProductRegistry.Terms memory paused = _terms();
        paused.active = false;
        vm.startPrank(admin);
        products.setTerms(P1, paused, HASH1);
        (, ProductRegistry.Terms memory t) = products.getProduct(P1);
        assertFalse(t.active);
        // A paused product's site may close; it can still be resumed.
        receipts.setSiteClosed(BOGURA, true);
        products.setTerms(P1, _terms(), HASH1);
        vm.stopPrank();
        (ProductRegistry.Product memory p, ProductRegistry.Terms memory now_) = products.getProduct(P1);
        assertTrue(now_.active);
        assertEq(p.version, 3);
    }

    function test_SetTermsGuards() public {
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.ProductNotFound.selector, P1));
        products.setTerms(P1, _terms(), HASH1);
        products.registerProduct(P1, PADDY, BOGURA, _terms(), HASH1);
        vm.expectRevert(ProductRegistry.ZeroValue.selector);
        products.setTerms(P1, _terms(), bytes32(0));
        ProductRegistry.Terms memory bad = _terms();
        bad.tick = 0;
        vm.expectRevert(ProductRegistry.InvalidTerms.selector);
        products.setTerms(P1, bad, HASH1);
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.TermsUnchanged.selector, P1));
        products.setTerms(P1, _terms(), HASH1);
        vm.stopPrank();
    }

    /// Each term on its own makes a change; only all of them alike is none.
    function test_AnySingleDifferenceIsAChange() public {
        _register();
        vm.startPrank(admin);
        ProductRegistry.Terms memory t = _terms();
        products.setTerms(P1, t, HASH2); // the details alone
        t.lotSize = 3_000;
        products.setTerms(P1, t, HASH2);
        t.priceUnitSize = 1_000;
        products.setTerms(P1, t, HASH2);
        t.tick = 11;
        products.setTerms(P1, t, HASH2);
        t.priceLimitBps = 999;
        products.setTerms(P1, t, HASH2);
        t.active = false;
        products.setTerms(P1, t, HASH2);
        vm.stopPrank();
        (ProductRegistry.Product memory p,) = products.getProduct(P1);
        assertEq(p.version, 7);
    }

    function test_UnknownProductsAndVersions() public {
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.ProductNotFound.selector, P1));
        products.getProduct(P1);
        _register();
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.ProductNotFound.selector, P1));
        products.termsAt(P1, 0);
        vm.expectRevert(abi.encodeWithSelector(ProductRegistry.ProductNotFound.selector, P1));
        products.termsAt(P1, 2);
        assertEq(products.MAX_PRICE_LIMIT_BPS(), 10_000);
    }
}
