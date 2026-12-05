import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("PlatformModule", (m) => {
  // The deploying account is the super admin; it also links the contracts.
  const superAdmin = m.getAccount(0);

  const registry = m.contract("AccessRegistry", [superAdmin]);
  const warehouseReceipt = m.contract("WarehouseReceipt", [registry]);
  const productRegistry = m.contract("ProductRegistry", [registry, warehouseReceipt]);
  const cashLedger = m.contract("CashLedger", [registry]);
  const orderBook = m.contract("OrderBook", [registry, cashLedger, warehouseReceipt, productRegistry]);

  // Receipts are issued for standard products registered there.
  m.call(warehouseReceipt, "setProductRegistry", [productRegistry], { from: superAdmin });
  // The order book holds receipts' kilograms for asks, and traders' money for bids.
  m.call(warehouseReceipt, "setLinkedContract", [orderBook, true], { from: superAdmin });
  m.call(cashLedger, "setLinkedContract", [orderBook, true], { from: superAdmin });

  return { registry, warehouseReceipt, productRegistry, cashLedger, orderBook };
});
