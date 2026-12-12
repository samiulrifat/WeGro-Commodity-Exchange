import { ConflictException } from '@nestjs/common';
import { ErrorCode } from '../../common/errors/error-code';
import { ReceiptPurpose } from './warehouse.enums';

const LOANS: readonly ReceiptPurpose[] = [
  ReceiptPurpose.NEW_LOAN,
  ReceiptPurpose.LOAN_SETTLEMENT,
];

/** Whether the purpose pledges the crop for a loan. */
export const isLoanPurpose = (p: ReceiptPurpose): boolean => LOANS.includes(p);

/**
 * Whether a holder may move a receipt from one purpose to another, as the
 * ledger allows: a new receipt to any choice, For Sale to a loan, and New
 * Loan back to For Sale. Loan Settlement stays until Accounts settles it.
 */
export function purposeAllowed(
  from: ReceiptPurpose,
  to: ReceiptPurpose,
): boolean {
  if (from === ReceiptPurpose.NOT_CHOSEN) {
    return to !== ReceiptPurpose.NOT_CHOSEN;
  }
  if (from === ReceiptPurpose.FOR_SALE) return isLoanPurpose(to);
  return from === ReceiptPurpose.NEW_LOAN && to === ReceiptPurpose.FOR_SALE;
}

/** Only crop put up for sale can be sold or collected. */
export function requireForSale(receipt: { purpose: ReceiptPurpose }): void {
  if (receipt.purpose !== ReceiptPurpose.FOR_SALE) {
    throw new ConflictException({
      message: `Only crop put up for sale can be sold or collected; this receipt is ${receipt.purpose}`,
      code: ErrorCode.RECEIPT_NOT_FOR_SALE,
      details: { purpose: receipt.purpose },
    });
  }
}
