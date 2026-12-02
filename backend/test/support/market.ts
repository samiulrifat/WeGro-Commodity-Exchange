/**
 * Builds marketplace records through the API for the chain suites, the way
 * people would: a warehouse site with the demo operator and inspector, a
 * standard product there, a seller's crop recorded by the operator and
 * confirmed by the inspector, the receipt listed by that seller, offers and
 * deals.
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
  const products = new Map<string, string>();
  let refs = 0;

  /** A site the demo operator runs and the demo inspector covers, opened on first use. */
  const siteId = async (): Promise<string> => {
    if (site) return site;
    site = (
      await as(t.admin)
        .post('/warehouse-sites', {
          name: `Test Store ${run}`,
          districtCode: 'BOGURA',
          address: 'Shibganj Road',
          storageType: 'warehouse',
          // Room for every suite's deposits.
          lotCount: 1000,
        })
        .expect(201)
    ).body.data.id as string;
    await as(t.admin)
      .put(`/warehouse-operators/${people.operatorId}`, { siteId: site })
      .expect(200);
    const inspector = (await as(t.inspector).get('/auth/me').expect(200)).body
      .data.id as string;
    await as(t.admin)
      .put(`/warehouse-sites/${site}/inspectors/${inspector}`, {})
      .expect(200);
    return site;
  };

  /** A standard product of this crop at the site (moisture at most 14%), made on first use. */
  const product = async (produceCode: string): Promise<string> => {
    const known = products.get(produceCode);
    if (known) return known;
    const code = `${produceCode}-${run}`;
    await as(t.admin)
      .post('/products', {
        code,
        name: `${produceCode} ${run}`,
        nameBn: `${produceCode} ${run}`,
        produceCode,
        qualityLimits: [{ measure: 'MOISTURE', max: '14.0' }],
        lotSize: 1000,
        priceUnitCode: 'KG',
        priceUnitSize: 1,
        tick: '0.10',
        priceLimitPercent: '10',
        siteId: await siteId(),
      })
      .expect(201);
    products.set(produceCode, code);
    return code;
  };

  /** The seller's crop taken in at the site; returns the receipt id. */
  const receipt = async (
    over: { produceCode?: string; quantity?: number; sellerId?: string } = {},
  ): Promise<string> => {
    const productCode = await product(over.produceCode ?? 'MAIZE');
    const id = (
      await as(t.warehouse)
        .post('/warehouse-receipts', {
          sellerId: over.sellerId ?? people.sellerId,
          productCode,
          readings: [{ measure: 'MOISTURE', value: '13.5' }],
          quantity: over.quantity ?? 5000,
          bagCount: 100,
          intakeDate: await day(),
          expiresOn: await day(180),
        })
        .expect(201)
    ).body.data.id as string;
    await as(t.inspector).post(`/warehouse-receipts/${id}/confirm`).expect(200);
    return id;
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

  return { siteId, product, receipt, listing, offer, deal, pay, run };
}
