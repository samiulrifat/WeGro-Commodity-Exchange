import { ConflictException } from '@nestjs/common';
import {
  isLoanPurpose,
  purposeAllowed,
  requireForSale,
} from './receipt-purpose';
import { ReceiptPurpose as P } from './warehouse.enums';

describe('receipt purposes', () => {
  it('allows what the ledger allows, and nothing else', () => {
    const allowed: Array<[P, P]> = [
      [P.NOT_CHOSEN, P.FOR_SALE],
      [P.NOT_CHOSEN, P.NEW_LOAN],
      [P.NOT_CHOSEN, P.LOAN_SETTLEMENT],
      [P.FOR_SALE, P.NEW_LOAN],
      [P.FOR_SALE, P.LOAN_SETTLEMENT],
      [P.NEW_LOAN, P.FOR_SALE],
    ];
    const all = Object.values(P);
    for (const from of all) {
      for (const to of all) {
        const expected = allowed.some(([f, t]) => f === from && t === to);
        expect([from, to, purposeAllowed(from, to)]).toEqual([
          from,
          to,
          expected,
        ]);
      }
    }
  });

  it('knows the loan choices', () => {
    expect(Object.values(P).filter(isLoanPurpose)).toEqual([
      P.NEW_LOAN,
      P.LOAN_SETTLEMENT,
    ]);
  });

  it('lets only crop for sale be sold or collected', () => {
    expect(() => requireForSale({ purpose: P.FOR_SALE })).not.toThrow();
    for (const purpose of [P.NOT_CHOSEN, P.NEW_LOAN, P.LOAN_SETTLEMENT]) {
      expect(() => requireForSale({ purpose })).toThrow(ConflictException);
    }
  });
});
