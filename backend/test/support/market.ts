/**
 * Builds warehouse records through the API for the chain suites, the way
 * people would: a warehouse site with the demo operator and inspector, a
 * standard product there, a seller's crop checked by the inspector (a QC)
 * and taken in by the operator, and the seller's ask for it.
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

  /** The inspector's QC for the seller's crop at the site; returns its id. */
  const qc = async (
    over: {
      produceCode?: string;
      quantity?: number;
      unitKg?: number;
      sellerId?: string;
    } = {},
  ): Promise<string> => {
    const productCode = await product(over.produceCode ?? 'MAIZE');
    return (
      await as(t.inspector)
        .post('/quality-checks', {
          siteId: await siteId(),
          sellerId: over.sellerId ?? people.sellerId,
          productCode,
          readings: [{ measure: 'MOISTURE', value: '13.5' }],
          quantity: over.quantity ?? 5000,
          unitKg: over.unitKg ?? 100,
          bagCount: 100,
          checkedOn: await day(),
        })
        .expect(201)
    ).body.data.id as string;
  };

  /**
   * The seller's crop checked and taken in at the site, then put up for sale
   * by its holder (`holder`, the demo seller's token unless said; `purpose`
   * null leaves the choice to the test); returns the receipt id.
   */
  const receipt = async (
    over: {
      produceCode?: string;
      quantity?: number;
      unitKg?: number;
      sellerId?: string;
      holder?: string;
      days?: number;
      purpose?: 'for_sale' | 'new_loan' | 'loan_settlement' | null;
    } = {},
  ): Promise<string> => {
    const id = (
      await as(t.warehouse)
        .post('/warehouse-receipts', {
          qualityCheckId: await qc(over),
          intakeDate: await day(),
          expiresOn: await day(over.days ?? 180),
        })
        .expect(201)
    ).body.data.id as string;
    const purpose = over.purpose === undefined ? 'for_sale' : over.purpose;
    if (purpose) {
      await as(over.holder ?? t.seller)
        .post(`/warehouse-receipts/${id}/purpose`, { purpose })
        .expect(200);
    }
    return id;
  };

  /**
   * The seller asks for a tonne of a fresh receipt at the product's opening
   * price (৳30), ending `endsIn` days from today; returns the order id.
   */
  const ask = async (endsIn = 0): Promise<string> => {
    const productCode = await product('MAIZE');
    await as(t.admin)
      .put(`/products/${productCode}/opening-price`, { price: '30' })
      .expect(200);
    const receiptId = await receipt({ quantity: 1000 });
    return (
      await as(t.seller)
        .post('/orders/asks', {
          receiptId,
          quantity: 1000,
          minQuantity: 100,
          price: '30',
          endsOn: await day(endsIn),
        })
        .expect(201)
    ).body.data.id as string;
  };

  return { siteId, product, qc, receipt, ask, run };
}
