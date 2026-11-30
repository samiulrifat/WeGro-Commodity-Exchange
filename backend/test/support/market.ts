/**
 * Builds marketplace records through the API for the chain suites, the way
 * people would: a warehouse site with the demo operator, a seller's crop
 * taken in, the receipt listed by that seller, offers and deals.
 */
import { randomBytes } from 'node:crypto';
import type request from 'supertest';

type Call = ReturnType<ReturnType<typeof request>['get']>;

export interface As {
  get(path: string): Call;
  post(path: string, body?: object): Call;
  put(path: string, body: object): Call;
}

/** Demo tokens by role, and the demo seller's and operator's user ids. */
export interface MarketPeople {
  t: Record<string, string>;
  sellerId: string;
  operatorId: string;
}

export function market(
  as: (token: string) => As,
  people: MarketPeople,
  day: (offset?: number) => Promise<string>,
) {
  const { t } = people;
  const run = randomBytes(4).toString('hex').toUpperCase();
  let site: string | null = null;
  let refs = 0;

  /** A site the demo operator runs, opened on first use. */
  const siteId = async (): Promise<string> => {
    if (site) return site;
    site = (
      await as(t.admin)
        .post('/warehouse-sites', {
          name: `Test Store ${run}`,
          districtCode: 'BOGURA',
          address: 'Shibganj Road',
          storageType: 'warehouse',
        })
        .expect(201)
    ).body.data.id as string;
    await as(t.admin)
      .put(`/warehouse-operators/${people.operatorId}`, { siteId: site })
      .expect(200);
    return site;
  };

  /** The seller's crop taken in at the site; returns the receipt id. */
  const receipt = async (
    over: { produceCode?: string; quantity?: number; sellerId?: string } = {},
  ): Promise<string> => {
    await siteId();
    return (
      await as(t.warehouse)
        .post('/warehouse-receipts', {
          sellerId: over.sellerId ?? people.sellerId,
          produceCode: over.produceCode ?? 'MAIZE',
          quantity: over.quantity ?? 5000,
          bagCount: 100,
          moisturePercent: '13.5',
          intakeDate: await day(),
          expiresOn: await day(180),
        })
        .expect(201)
    ).body.data.id as string;
  };

  /** The receipt listed by the seller who owns it; returns the listing id. */
  const listing = async (
    receiptId?: string,
    askingUnitPrice = '30',
    seller = t.seller,
  ): Promise<number> =>
    (
      await as(seller)
        .post('/listings/receipt', {
          receiptId: receiptId ?? (await receipt()),
          askingUnitPrice,
        })
        .expect(201)
    ).body.data.id as number;

  /** A buyer's offer; returns its id. */
  const offer = async (
    listingId: number,
    quantity: number,
    unitPrice = '30',
    buyer = t.buyer,
  ): Promise<number> =>
    (
      await as(buyer)
        .post(`/listings/${listingId}/offers`, { quantity, unitPrice })
        .expect(201)
    ).body.data.id as number;

  /** An offer the listing's seller approved: a deal waiting for payment. */
  const deal = async (
    listingId: number,
    quantity: number,
    unitPrice = '30',
    buyer = t.buyer,
    seller = t.seller,
  ): Promise<number> => {
    const id = await offer(listingId, quantity, unitPrice, buyer);
    await as(seller).post(`/offers/${id}/approve`).expect(200);
    return id;
  };

  /** Accounts confirms the buyer paid, with a fresh reference. */
  const pay = async (offerId: number): Promise<void> => {
    await as(t.accounts)
      .post(`/offers/${offerId}/payment`, {
        paymentReference: `T-${run}-${++refs}`,
      })
      .expect(200);
  };

  return { siteId, receipt, listing, offer, deal, pay, run };
}
