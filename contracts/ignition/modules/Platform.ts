import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("PlatformModule", (m) => {
  // The deploying account is the super admin; it also links the contracts.
  const superAdmin = m.getAccount(0);

  const registry = m.contract("AccessRegistry", [superAdmin]);
  const warehouseReceipt = m.contract("WarehouseReceipt", [registry]);
  const productRegistry = m.contract("ProductRegistry", [registry, warehouseReceipt]);
  const orderBook = m.contract("OrderBook", [registry, warehouseReceipt, productRegistry]);
  // Who lends against receipts: WeGro, and the partner banks the super admin adds.
  const loanBook = m.contract("LoanBook", [registry, warehouseReceipt]);

  // Receipts are issued for standard products registered there.
  m.call(warehouseReceipt, "setProductRegistry", [productRegistry], { from: superAdmin });
  // The order book holds receipts' kilograms for asks and splits them on a trade.
  m.call(warehouseReceipt, "setLinkedContract", [orderBook, true], { from: superAdmin, id: "linkOrderBook" });
  // The loan book holds New Loan receipts for loans, and hands a defaulted one to its lender.
  m.call(warehouseReceipt, "setLinkedContract", [loanBook, true], { from: superAdmin, id: "linkLoanBook" });
  // The loan book says who acts for a lender on the crop it holds: an admin
  // for WeGro, a bank's own staff for it.
  m.call(warehouseReceipt, "setLenderDesk", [loanBook], { from: superAdmin, id: "receiptsLenderDesk" });
  m.call(orderBook, "setLenderDesk", [loanBook], { from: superAdmin, id: "ordersLenderDesk" });
  m.call(loanBook, "setCommissionRates", [orderBook], { from: superAdmin, id: "loansCommissionRates" });

  return { registry, warehouseReceipt, productRegistry, orderBook, loanBook };
});
