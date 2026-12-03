import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

// Approved deals the buyer has not paid for can be expired after 7 days.
const DEAL_TTL = 7n * 24n * 60n * 60n;

export default buildModule("PlatformModule", (m) => {
  // The deploying account is the super admin; it also links the contracts.
  const superAdmin = m.getAccount(0);
  const dealTtl = m.getParameter("dealTtl", DEAL_TTL);

  const registry = m.contract("AccessRegistry", [superAdmin]);
  const warehouseReceipt = m.contract("WarehouseReceipt", [registry]);
  const tradeLedger = m.contract("TradeLedger", [registry, warehouseReceipt, dealTtl]);
  const productRegistry = m.contract("ProductRegistry", [registry, warehouseReceipt]);
  const cashLedger = m.contract("CashLedger", [registry]);
  const orderBook = m.contract("OrderBook", [registry, cashLedger, warehouseReceipt, productRegistry]);

  // TradeLedger locks, sells and collects receipts.
  m.call(warehouseReceipt, "setLinkedContract", [tradeLedger, true], { from: superAdmin });
  // Receipts are issued for standard products registered there.
  m.call(warehouseReceipt, "setProductRegistry", [productRegistry], { from: superAdmin });
  // The order book holds receipts' kilograms for asks, and traders' money for bids.
  m.call(warehouseReceipt, "setLinkedContract", [orderBook, true], {
    from: superAdmin,
    id: "WarehouseReceipt_setLinkedContract_OrderBook",
  });
  m.call(cashLedger, "setLinkedContract", [orderBook, true], { from: superAdmin });

  return { registry, warehouseReceipt, tradeLedger, productRegistry, cashLedger, orderBook };
});
