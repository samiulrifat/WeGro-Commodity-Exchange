/** The marketplace end to end, against the local chain and a throwaway schema. */
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../src/blockchain/chain-clock';
import { ContractsRegistry } from '../src/blockchain/contracts.registry';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { bdDate } from '../src/common/time/bd-dates';
import { DealExpiryJob } from '../src/modules/trade/deal-expiry.job';
import { User } from '../src/modules/users/entities/user.entity';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  ledgerDisagreements,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';
import { travel as chainTravel } from './support/chain-time';
import { type Person, registerPerson } from './support/people';

const RUN = randomBytes(4).toString('hex').toUpperCase();

/** A minimal JPEG (structure only), as a phone photo stands in for. */
function jpeg(label: string): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07]),
    Buffer.from('JFIF\0', 'latin1'),
    Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
    Buffer.from(label, 'latin1'),
    Buffer.from([0xff, 0xd9]),
  ]);
}

describe('Marketplace (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  const user: Record<string, User> = {};
  let secondBuyer: Person;
  let depositor: Person;
  let receiptId: string;
  let receiptListing: number;
  let deal: number;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });

  async function day(offset = 0): Promise<string> {
    const now = await chain.app.get(ChainClock).now();
    return bdDate(new Date(now.getTime() + offset * 86_400_000));
  }

  async function travel(seconds: number) {
    return chainTravel(chain.app, seconds);
  }

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    db = chain.app.get(DataSource);
    await waitForDemoAccounts(chain);
    for (const r of [
      Role.ADMIN,
      Role.ACCOUNTS,
      Role.AUDITOR,
      Role.WAREHOUSE,
      Role.INSPECTOR,
      Role.BUYER,
      Role.SELLER,
      Role.SUPER_ADMIN,
    ]) {
      t[r] = await demoToken(http, r);
      user[r] = await db
        .getRepository(User)
        .findOneByOrFail({ role: r, isDemo: true });
    }

    // A second buyer, and the seller whose crop the warehouse takes in.
    secondBuyer = await registerPerson(
      http,
      as,
      t.admin,
      'buyer',
      'Second Buyer',
    );
    depositor = await registerPerson(
      http,
      as,
      t.admin,
      'seller',
      'Depositing Seller',
    );

    // A site with the demo operator, and a receipt for the seller's maize.
    const site = await as(t.admin)
      .post('/warehouse-sites', {
        name: `Market Hub ${RUN}`,
        districtCode: 'BOGURA',
        address: 'Hub road, Bogura',
        storageType: 'warehouse',
        lotCount: 30,
      })
      .expect(201);
    await as(t.admin)
      .put(`/warehouse-operators/${user.warehouse.id}`, {
        siteId: site.body.data.id,
      })
      .expect(200);
    // The demo inspector confirms its intakes; maize is a product there.
    await as(t.admin)
      .put(
        `/warehouse-sites/${site.body.data.id}/inspectors/${user.inspector.id}`,
        {},
      )
      .expect(200);
    await as(t.admin)
      .post('/products', {
        code: `MAIZE-${RUN}`,
        name: `Maize ${RUN}`,
        nameBn: `ভুট্টা ${RUN}`,
        produceCode: 'MAIZE',
        qualityLimits: [{ measure: 'MOISTURE', max: '14.0' }],
        lotSize: 1000,
        priceUnitCode: 'KG',
        priceUnitSize: 1,
        tick: '0.10',
        priceLimitPercent: '10',
        siteId: site.body.data.id,
      })
      .expect(201);
    receiptId = await takeIn(5000);
  });

  /** The depositor's maize recorded by the operator and confirmed by the inspector. */
  async function takeIn(quantity: number): Promise<string> {
    const id = (
      await as(t.warehouse)
        .post('/warehouse-receipts', {
          sellerId: depositor.id,
          productCode: `MAIZE-${RUN}`,
          readings: [{ measure: 'MOISTURE', value: '13.0' }],
          quantity,
          intakeDate: await day(),
          expiresOn: await day(180),
        })
        .expect(201)
    ).body.data.id as string;
    await as(t.inspector).post(`/warehouse-receipts/${id}/confirm`).expect(200);
    return id;
  }

  afterAll(async () => {
    await chain?.close();
  });

  describe('listings', () => {
    it('lets the seller list their own receipt, locking it', async () => {
      await as(t.admin)
        .post('/listings/receipt', { receiptId, askingUnitPrice: '30' })
        .expect(403);
      await as(t.seller)
        .post('/listings/receipt', { receiptId, askingUnitPrice: '30' })
        .expect(403);
      const res = await as(depositor.token)
        .post('/listings/receipt', { receiptId, askingUnitPrice: '30.00' })
        .expect(201);
      receiptListing = res.body.data.id;
      expect(res.body.data).toMatchObject({
        status: 'open',
        source: 'warehouse',
        receiptId,
        seller: { id: depositor.id, name: 'Depositing Seller' },
        produce: { code: 'MAIZE', unit: 'kg' },
        district: { code: 'BOGURA', name: 'Bogura' },
        quantity: 5000,
        available: 5000,
        askingUnitPrice: '30.00',
      });
      const receipt = await as(t.warehouse)
        .get(`/warehouse-receipts/${receiptId}`)
        .expect(200);
      expect(receipt.body.data.status).toBe('listed');
    });

    it('shows open listings to every signed-in user, filtered', async () => {
      const res = await as(t.auditor)
        .get('/listings?produceCode=MAIZE&districtCode=BOGURA')
        .expect(200);
      expect(res.body.data.map((l: { id: number }) => l.id)).toContain(
        receiptListing,
      );
      await http.get('/api/listings').expect(401);
    });

    it('lets the seller take an unsold receipt off sale, returning it', async () => {
      const spare = await takeIn(1000);
      const listed = (
        await as(depositor.token)
          .post('/listings/receipt', {
            receiptId: spare,
            askingUnitPrice: '30',
          })
          .expect(201)
      ).body.data.id;
      await as(t.buyer).post(`/listings/${listed}/cancel`).expect(403);
      const other = await as(t.seller)
        .post(`/listings/${listed}/cancel`)
        .expect(403);
      expect(other.body.code).toBe('LISTING_CANCEL_NOT_ALLOWED');
      const done = await as(depositor.token)
        .post(`/listings/${listed}/cancel`)
        .expect(200);
      expect(done.body.data.status).toBe('cancelled');
      const back = await as(t.warehouse)
        .get(`/warehouse-receipts/${spare}`)
        .expect(200);
      expect(back.body.data.status).toBe('issued');
      await as(depositor.token).post(`/listings/${listed}/cancel`).expect(409);
    });
  });

  describe('offers and deals', () => {
    let rival: number;

    it("takes offers for part of the listing at the buyer's own price", async () => {
      const res = await as(t.buyer)
        .post(`/listings/${receiptListing}/offers`, {
          quantity: 2000,
          unitPrice: '31.00',
        })
        .expect(201);
      deal = res.body.data.id;
      expect(res.body.data).toMatchObject({
        status: 'pending',
        quantity: 2000,
        unitPrice: '31.00',
        amount: '62000.00',
      });
      const tooMuch = await as(t.buyer)
        .post(`/listings/${receiptListing}/offers`, {
          quantity: 5001,
          unitPrice: '31',
        })
        .expect(409);
      expect(tooMuch.body).toMatchObject({
        code: 'EXCEEDS_AVAILABLE',
        details: { available: 5000 },
      });
      rival = (
        await as(secondBuyer.token)
          .post(`/listings/${receiptListing}/offers`, {
            quantity: 4000,
            unitPrice: '30.50',
          })
          .expect(201)
      ).body.data.id;
      // A buyer can take back an offer nobody has answered yet.
      const second = await as(t.buyer)
        .post(`/listings/${receiptListing}/offers`, {
          quantity: 10,
          unitPrice: '29',
        })
        .expect(201);
      const withdrawn = await as(t.buyer)
        .post(`/offers/${second.body.data.id}/withdraw`)
        .expect(200);
      expect(withdrawn.body.data.status).toBe('withdrawn');
    });

    it('holds the quantity once the seller approves, with a payment deadline', async () => {
      const refused = await as(t.admin)
        .post(`/offers/${deal}/approve`)
        .expect(403);
      expect(refused.body.code).toBe('OFFER_DECIDE_NOT_ALLOWED');
      await as(t.seller).post(`/offers/${deal}/approve`).expect(403);
      const res = await as(depositor.token)
        .post(`/offers/${deal}/approve`)
        .expect(200);
      expect(res.body.data.status).toBe('approved');
      // Exactly the ledger's deadline: approval time plus the 7-day dealTtl.
      const trade = chain.app.get(ContractsRegistry).get('TradeLedger');
      const onChain = await trade.getOffer(deal);
      expect(await trade.dealTtl()).toBe(7n * 86_400n);
      expect(new Date(res.body.data.paymentDueAt).getTime()).toBe(
        Number(onChain.paymentDueAt) * 1000,
      );
      const listing = (
        await as(t.buyer).get(`/listings/${receiptListing}`).expect(200)
      ).body.data;
      expect(listing).toMatchObject({ available: 3000, unpaidDeals: 1 });

      const over = await as(depositor.token)
        .post(`/offers/${rival}/approve`)
        .expect(409);
      expect(over.body).toMatchObject({
        code: 'EXCEEDS_AVAILABLE',
        details: { available: 3000 },
      });
      await as(depositor.token).post(`/offers/${rival}/reject`).expect(200);
      await as(depositor.token).post(`/offers/${rival}/reject`).expect(409);
    });

    it('shows each party only the offers that concern them', async () => {
      for (const token of [secondBuyer.token, t.seller]) {
        await as(token).get(`/offers/${deal}`).expect(404);
      }
      for (const token of [t.buyer, depositor.token, t.warehouse, t.admin]) {
        await as(token).get(`/offers/${deal}`).expect(200);
      }
    });

    it('will not cancel a listing with unpaid deals', async () => {
      const res = await as(depositor.token)
        .post(`/listings/${receiptListing}/cancel`)
        .expect(409);
      expect(res.body).toMatchObject({
        code: 'DEALS_PENDING',
        details: { unpaidDeals: 1 },
      });
    });
  });

  describe('payment and delivery', () => {
    it('splits the bought quantity off to the buyer when Accounts confirms payment', async () => {
      const res = await as(t.accounts)
        .post(`/offers/${deal}/payment`, { paymentReference: `bkash ${RUN}` })
        .expect(200);
      expect(res.body.data).toMatchObject({
        status: 'paid',
        paymentReference: `BKASH ${RUN}`,
      });
      expect(res.body.data.receiptPartId).toMatch(/^0x[0-9a-f]{64}$/);
      const mine = (await as(t.buyer).get(`/offers/${deal}`).expect(200)).body
        .data;
      expect(mine).not.toHaveProperty('paymentReference');

      const part = (
        await as(t.buyer)
          .get(`/warehouse-receipts/${res.body.data.receiptPartId}`)
          .expect(200)
      ).body.data;
      expect(part).toMatchObject({
        status: 'sold',
        quantity: 2000,
        owner: { kind: 'buyer', id: user.buyer.id },
      });
      expect(
        (await as(t.buyer).get(`/listings/${receiptListing}`).expect(200)).body
          .data,
      ).toMatchObject({
        available: 3000,
        unpaidDeals: 0,
      });
    });

    it("records each side's delivery, with a photo, and flags a quantity mismatch", async () => {
      const photo = await http
        .post('/api/photos')
        .auth(t.buyer, { type: 'bearer' })
        .attach('file', jpeg(`bags-${RUN}`), 'bags.jpg')
        .expect(201);
      const first = await as(t.buyer)
        .post(`/offers/${deal}/delivery`, {
          quantity: 2000,
          notes: 'All bags dry',
          photoId: photo.body.data.id,
        })
        .expect(200);
      expect(first.body.data).toMatchObject({
        status: 'paid',
        buyerDelivery: {
          quantity: 2000,
          notes: 'All bags dry',
          status: 'recorded',
        },
        handlerDelivery: null,
        discrepancy: false,
      });
      await as(t.buyer)
        .post(`/offers/${deal}/delivery`, { quantity: 2000 })
        .expect(409);
      await as(depositor.token)
        .post(`/offers/${deal}/delivery`, { quantity: 2000 })
        .expect(403);

      const done = await as(t.warehouse)
        .post(`/offers/${deal}/delivery`, {
          quantity: 1990,
          notes: '10 kg short',
        })
        .expect(200);
      expect(done.body.data).toMatchObject({
        status: 'delivered',
        discrepancy: true,
      });
      expect(done.body.data.handlerDelivery.quantity).toBe(1990);

      const flagged = await as(t.admin)
        .get('/offers?discrepancy=true')
        .expect(200);
      expect(flagged.body.data.map((o: { id: number }) => o.id)).toContain(
        deal,
      );
      const part = (
        await as(t.buyer)
          .get(`/warehouse-receipts/${done.body.data.receiptPartId}`)
          .expect(200)
      ).body.data;
      expect(part.status).toBe('collected');

      const img = await as(t.admin)
        .get(`/offers/${deal}/deliveries/buyer/photo`)
        .buffer(true)
        .parse((r, cb) => {
          const parts: Buffer[] = [];
          r.on('data', (c: Buffer) => parts.push(c));
          r.on('end', () => cb(null, Buffer.concat(parts)));
        })
        .expect(200);
      expect((img.body as Buffer).toString('latin1')).toContain(`bags-${RUN}`);
    });

    it('never accepts a payment reference twice', async () => {
      const o = (
        await as(secondBuyer.token)
          .post(`/listings/${receiptListing}/offers`, {
            quantity: 100,
            unitPrice: '30',
          })
          .expect(201)
      ).body.data.id;
      await as(depositor.token).post(`/offers/${o}/approve`).expect(200);
      const res = await as(t.accounts)
        .post(`/offers/${o}/payment`, { paymentReference: `BKASH ${RUN}` })
        .expect(409);
      expect(res.body.code).toBe('PAYMENT_REF_ALREADY_USED');
      await as(t.admin).post(`/offers/${o}/cancel-deal`).expect(200);
    });
  });

  describe('payment deadline', () => {
    it('refuses late payment and expires the deal, returning its quantity', async () => {
      const o = (
        await as(secondBuyer.token)
          .post(`/listings/${receiptListing}/offers`, {
            quantity: 1000,
            unitPrice: '30',
          })
          .expect(201)
      ).body.data.id;
      await as(depositor.token).post(`/offers/${o}/approve`).expect(200);
      const job = chain.app.get(DealExpiryJob);
      await expect(job.run()).resolves.toBe(0);

      await travel(7 * 86_400 + 1);
      const late = await as(t.accounts)
        .post(`/offers/${o}/payment`, { paymentReference: `LATE-${RUN}` })
        .expect(409);
      expect(late.body.code).toBe('PAYMENT_OVERDUE');
      expect(
        (await as(t.admin).get(`/offers/${o}`).expect(200)).body.data.overdue,
      ).toBe(true);

      await expect(job.run()).resolves.toBe(1);
      expect(
        (await as(t.admin).get(`/offers/${o}`).expect(200)).body.data.status,
      ).toBe('expired');
      expect(
        (await as(t.buyer).get(`/listings/${receiptListing}`).expect(200)).body
          .data,
      ).toMatchObject({
        available: 3000,
        unpaidDeals: 0,
      });
    });
  });

  describe('buyer requests', () => {
    let requestId: number;

    it('posts a request that every buyer can see, with matching listings', async () => {
      const res = await as(t.buyer)
        .post('/buyer-requests', {
          produceCode: 'MAIZE',
          quantity: 3000,
          maxUnitPrice: '32',
          validUntil: await day(30),
        })
        .expect(201);
      requestId = res.body.data.id;
      expect(res.body.data).toMatchObject({
        status: 'open',
        maxUnitPrice: '32.00',
        validUntil: await day(30),
        buyer: { id: user.buyer.id, name: 'Demo Buyer' },
      });
      expect(res.body.data.matchingListings).toContainEqual(
        expect.objectContaining({
          id: receiptListing,
          available: 3000,
          askingUnitPrice: '30.00',
          district: 'Bogura',
        }),
      );
      const seen = await as(secondBuyer.token)
        .get('/buyer-requests?produceCode=MAIZE')
        .expect(200);
      expect(seen.body.data.map((r: { id: number }) => r.id)).toContain(
        requestId,
      );
      await as(depositor.token).get('/buyer-requests').expect(200);
      await as(t.warehouse).get('/buyer-requests').expect(403);
      // The buyer's highest price does not decide: under the asking price, it still shows.
      const cheap = await as(t.buyer)
        .post('/buyer-requests', {
          produceCode: 'MAIZE',
          quantity: 10,
          maxUnitPrice: '29.99',
          validUntil: await day(5),
        })
        .expect(201);
      expect(
        cheap.body.data.matchingListings.map((l: { id: number }) => l.id),
      ).toContain(receiptListing);
      // More than the listing has left: it does not show.
      const tooMuch = await as(t.buyer)
        .post('/buyer-requests', {
          produceCode: 'MAIZE',
          quantity: 3001,
          maxUnitPrice: '32',
          validUntil: await day(5),
        })
        .expect(201);
      expect(
        tooMuch.body.data.matchingListings.map((l: { id: number }) => l.id),
      ).not.toContain(receiptListing);
    });

    it('is found by produce words by all, by the buyer only in the office, and seen by sellers too', async () => {
      const found = async (token: string, q: string) =>
        (
          await as(token)
            .get(`/buyer-requests?q=${encodeURIComponent(q)}`)
            .expect(200)
        ).body.data.map((r: { id: number }) => r.id);
      expect(await found(t.buyer, 'maize')).toContain(requestId);
      expect(await found(t.admin, 'Demo Buyer')).toContain(requestId);
      expect(await found(t.admin, 'Second Buyer')).not.toContain(requestId);
      expect(await found(t.seller, 'maize')).toContain(requestId);
      // A match would tell a seller who is asking.
      expect(await found(t.seller, 'Demo Buyer')).toEqual([]);
    });

    it('is cancelled only by its own buyer', async () => {
      await as(secondBuyer.token)
        .post(`/buyer-requests/${requestId}/cancel`)
        .expect(404);
      const res = await as(t.buyer)
        .post(`/buyer-requests/${requestId}/cancel`)
        .expect(200);
      expect(res.body.data).toMatchObject({
        status: 'cancelled',
        matchingListings: [],
      });
      const open = await as(t.buyer).get('/buyer-requests').expect(200);
      expect(open.body.data.map((r: { id: number }) => r.id)).not.toContain(
        requestId,
      );
      await as(t.buyer)
        .post('/buyer-requests', {
          produceCode: 'MAIZE',
          quantity: 1,
          maxUnitPrice: '1',
          validUntil: await day(-1),
        })
        .expect(422);
    });
  });

  describe('outside sellers', () => {
    let sellerListing: number;
    let sellerDeal: number;
    const ids = (res: { body: { data: { id: number }[] } }) =>
      res.body.data.map((x) => x.id);

    it("lists a seller's own produce, hidden until an admin approves it", async () => {
      const photo = await http
        .post('/api/photos')
        .auth(t.seller, { type: 'bearer' })
        .attach('file', jpeg(`potato-${RUN}`), 'potato.jpg')
        .expect(201);
      const res = await as(t.seller)
        .post('/listings/external', {
          produceCode: 'POTATO',
          quantity: 1200,
          askingUnitPrice: '25.00',
          districtCode: 'MUNSHIGANJ',
          description: 'Diamond variety, sorted and bagged',
          photoIds: [photo.body.data.id],
        })
        .expect(201);
      sellerListing = res.body.data.id;
      expect(res.body.data).toMatchObject({
        status: 'pending',
        source: 'seller',
        seller: { id: user.seller.id, name: 'Demo Seller' },
        district: { code: 'MUNSHIGANJ', name: 'Munshiganj' },
        description: 'Diamond variety, sorted and bagged',
      });
      expect(res.body.data.photos).toEqual([
        `/api/listings/${sellerListing}/photos/0`,
      ]);

      // Not for buyers yet.
      await as(t.buyer).get(`/listings/${sellerListing}`).expect(404);
      expect(
        ids(await as(t.buyer).get('/listings?status=pending').expect(200)),
      ).toEqual([]);
      await as(t.buyer)
        .post(`/listings/${sellerListing}/offers`, {
          quantity: 1,
          unitPrice: '1.00',
        })
        .expect(409);
      expect(
        ids(await as(t.admin).get('/listings?status=pending').expect(200)),
      ).toContain(sellerListing);
      expect(
        ids(await as(t.seller).get('/listings?mine=true').expect(200)),
      ).toContain(sellerListing);
      await http
        .get(`/api/listings/${sellerListing}/photos/0`)
        .auth(t.seller, { type: 'bearer' })
        .expect(200);

      await as(t.buyer).post(`/listings/${sellerListing}/approve`).expect(403);
      const live = await as(t.admin)
        .post(`/listings/${sellerListing}/approve`)
        .expect(200);
      expect(live.body.data.status).toBe('open');
      for (const q of ['potato']) {
        expect(
          ids(
            await as(t.buyer)
              .get(`/listings?q=${encodeURIComponent(q)}`)
              .expect(200),
          ),
        ).toContain(sellerListing);
      }
      expect(
        ids(await as(t.buyer).get('/listings?source=seller').expect(200)),
      ).toContain(sellerListing);
    });

    it('tells a buyer when a listing that can fill their request goes live, and only then', async () => {
      const told = async (token: string, listing: number) => {
        // Notices are written right after the action commits.
        await new Promise((r) => setTimeout(r, 50));
        return (
          await as(token).get('/notifications?limit=100').expect(200)
        ).body.data.items.filter(
          (n: { kind: string; params: { listingId?: string } }) =>
            n.kind === 'request.listing-added' &&
            n.params.listingId === String(listing),
        );
      };
      const want = async (token: string, quantity: number) =>
        (
          await as(token)
            .post('/buyer-requests', {
              produceCode: 'ONION',
              quantity,
              maxUnitPrice: '1.00',
              validUntil: await day(30),
            })
            .expect(201)
        ).body.data.id as number;
      const fits = await want(t.buyer, 50);
      const sameBuyerAgain = await want(t.buyer, 60);
      const tooMuch = await want(secondBuyer.token, 501);
      const photo = await http
        .post('/api/photos')
        .auth(t.seller, { type: 'bearer' })
        .attach('file', jpeg(`onion-${RUN}`), 'onion.jpg')
        .expect(201);
      const listed = await as(t.seller)
        .post('/listings/external', {
          produceCode: 'ONION',
          quantity: 500,
          askingUnitPrice: '40.00',
          districtCode: 'MUNSHIGANJ',
          description: 'Dry and sorted',
          photoIds: [photo.body.data.id],
        })
        .expect(201);
      const listing = listed.body.data.id as number;
      // Waiting for an admin: nobody can buy it yet.
      expect(await told(t.buyer, listing)).toEqual([]);
      await as(t.admin).post(`/listings/${listing}/approve`).expect(200);
      // Once, though two of their requests fit; its price is no bar.
      const notices = await told(t.buyer, listing);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({
        params: { listingId: String(listing), quantity: '500' },
        subject: { type: 'listing', id: String(listing) },
      });
      // Wanting more than it holds, there is nothing to tell.
      expect(await told(secondBuyer.token, listing)).toEqual([]);
      // A seller answers with a listing; they cannot offer to a buyer.
      await as(t.seller)
        .post(`/listings/${listing}/offers`, {
          quantity: 1,
          unitPrice: '1.00',
        })
        .expect(403);
      await as(t.buyer).post(`/buyer-requests/${fits}/cancel`).expect(200);
      await as(t.buyer)
        .post(`/buyer-requests/${sameBuyerAgain}/cancel`)
        .expect(200);
      await as(secondBuyer.token)
        .post(`/buyer-requests/${tooMuch}/cancel`)
        .expect(200);
    });
    it('turns a listing down with a reason the seller sees', async () => {
      const photo = await http
        .post('/api/photos')
        .auth(t.seller, { type: 'bearer' })
        .attach('file', jpeg(`onion-${RUN}`), 'onion.jpg')
        .expect(201);
      const res = await as(t.seller)
        .post('/listings/external', {
          produceCode: 'ONION',
          quantity: 300,
          askingUnitPrice: '60.00',
          districtCode: 'PABNA',
          photoIds: [photo.body.data.id],
        })
        .expect(201);
      const turned = await as(t.admin)
        .post(`/listings/${res.body.data.id}/reject`, {
          reason: 'The photo does not show the onions',
        })
        .expect(200);
      expect(turned.body.data).toMatchObject({
        status: 'rejected',
        rejectReason: 'The photo does not show the onions',
      });
      const seen = await as(t.seller)
        .get(`/listings/${res.body.data.id}`)
        .expect(200);
      expect(seen.body.data.rejectReason).toBe(
        'The photo does not show the onions',
      );
    });

    it('lets only the seller decide, fixes the fees, and pays the seller after delivery', async () => {
      // 1,000 kg at Tk 25 = Tk 25,000: Tk 75 a side.
      sellerDeal = (
        await as(t.buyer)
          .post(`/listings/${sellerListing}/offers`, {
            quantity: 1000,
            unitPrice: '25.00',
          })
          .expect(201)
      ).body.data.id;
      const notAdmin = await as(t.admin)
        .post(`/offers/${sellerDeal}/approve`)
        .expect(403);
      expect(notAdmin.body.code).toBe('OFFER_DECIDE_NOT_ALLOWED');
      const approved = await as(t.seller)
        .post(`/offers/${sellerDeal}/approve`)
        .expect(200);
      expect(approved.body.data).toMatchObject({
        status: 'approved',
        external: true,
        seller: { id: user.seller.id },
        amount: '25000.00',
        buyerFee: '75.00',
        sellerFee: '75.00',
        buyerPays: '25075.00',
        sellerReceives: '24925.00',
      });

      await as(t.accounts)
        .post(`/offers/${sellerDeal}/payment`, {
          paymentReference: `SELLER-DEAL-${RUN}`,
        })
        .expect(200);
      await as(t.seller)
        .post(`/offers/${sellerDeal}/delivery`, { quantity: 1000 })
        .expect(200);
      const done = await as(t.buyer)
        .post(`/offers/${sellerDeal}/delivery`, { quantity: 1000 })
        .expect(200);
      expect(done.body.data.status).toBe('delivered');
      expect(
        ids(await as(t.accounts).get('/offers?payoutDue=true').expect(200)),
      ).toContain(sellerDeal);

      await as(t.buyer)
        .post(`/offers/${sellerDeal}/seller-payout`, {
          paymentReference: `PAYOUT-${RUN}`,
        })
        .expect(403);
      const paid = await as(t.accounts)
        .post(`/offers/${sellerDeal}/seller-payout`, {
          paymentReference: `PAYOUT-${RUN}`,
        })
        .expect(200);
      expect(paid.body.data).toMatchObject({
        status: 'seller_paid',
        sellerPayoutReference: `PAYOUT-${RUN}`,
      });
      const sellerView = await as(t.seller)
        .get(`/offers/${sellerDeal}`)
        .expect(200);
      expect(sellerView.body.data.sellerPayoutReference).toBeUndefined();
      expect(ids(await as(t.seller).get('/offers').expect(200))).toEqual([
        sellerDeal,
      ]);
    });

    it("charges both sides on a seller's receipt, and pays the seller after delivery", async () => {
      // 2,000 kg at Tk 31 = Tk 62,000: Tk 250 a side.
      const sold = (await as(t.accounts).get(`/offers/${deal}`).expect(200))
        .body.data;
      expect(sold).toMatchObject({
        status: 'delivered',
        external: false,
        seller: { id: depositor.id },
        buyerFee: '250.00',
        sellerFee: '250.00',
        sellerReceives: '61750.00',
      });
      expect(
        ids(await as(t.accounts).get('/offers?payoutDue=true').expect(200)),
      ).toContain(deal);
      const paid = await as(t.accounts)
        .post(`/offers/${deal}/seller-payout`, {
          paymentReference: `RECEIPT-PAYOUT-${RUN}`,
        })
        .expect(200);
      expect(paid.body.data.status).toBe('seller_paid');
    });

    it('lets only the super admin change the fee slabs', async () => {
      const start = (await as(t.buyer).get('/marketplace/fees').expect(200))
        .body.data;
      expect(start.slabs).toEqual([
        { upTo: '5000.00', fee: '20.00' },
        { upTo: '25000.00', fee: '75.00' },
        { upTo: '100000.00', fee: '250.00' },
        { upTo: '500000.00', fee: '750.00' },
        { upTo: null, fee: '1500.00' },
      ]);
      const next = [
        { upTo: '10000.00', fee: '30.00' },
        { upTo: null, fee: '300.00' },
      ];
      await as(t.admin).put('/marketplace/fees', { slabs: next }).expect(403);
      const bad = await as(t.super_admin)
        .put('/marketplace/fees', {
          slabs: [
            { upTo: '10000.00', fee: '30.00' },
            { upTo: '5000.00', fee: '20.00' },
            { upTo: null, fee: '300.00' },
          ],
        })
        .expect(422);
      expect(bad.body.code).toBe('FEE_SLABS_INVALID');
      const set = await as(t.super_admin)
        .put('/marketplace/fees', { slabs: next })
        .expect(200);
      expect(set.body.data.slabs).toEqual(next);
      await as(t.super_admin)
        .put('/marketplace/fees', { slabs: start.slabs })
        .expect(200);
    });

    describe('edge cases', () => {
      it('finds deals by number, crop or a party, and nothing for a stray word', async () => {
        const find = async (q: string) =>
          ids(
            await as(t.accounts)
              .get(`/offers?q=${encodeURIComponent(q)}`)
              .expect(200),
          );
        expect(await find(`#${deal}`)).toEqual([deal]);
        expect(await find(String(deal))).toEqual([deal]);
        expect(await find('Maize')).toContain(deal);
        expect(await find('Potato')).toContain(sellerDeal);
        expect(await find('Potato')).not.toContain(deal);
        expect(await find('Buyer')).toEqual(
          expect.arrayContaining([deal, sellerDeal]),
        );
        expect(await find('Zzyzx')).toEqual([]);
        // By listing: the receipt's deals, not the seller's.
        const onReceipt = ids(
          await as(t.accounts)
            .get(`/offers?listingId=${receiptListing}&limit=100`)
            .expect(200),
        );
        expect(onReceipt).toContain(deal);
        expect(onReceipt).not.toContain(sellerDeal);
        // A buyer's own requests only, when asked.
        const mine = await as(t.buyer)
          .get('/buyer-requests?mine=true&limit=100')
          .expect(200);
        expect(
          mine.body.data.every(
            (r: { buyer: { id: string } }) => r.buyer.id === user.buyer.id,
          ),
        ).toBe(true);
        // A number too long to be a deal is still answered, not an error.
        expect(await find('99999999999999')).toEqual([]);
      });

      it('filters listings by where the produce comes from', async () => {
        const of = async (source: string) =>
          (
            await as(t.admin)
              .get(`/listings?source=${source}&status=open&limit=100`)
              .expect(200)
          ).body.data as {
            id: number;
            source: string;
          }[];
        for (const source of ['warehouse', 'seller']) {
          const rows = await of(source);
          expect(rows.length).toBeGreaterThan(0);
          expect(rows.every((l) => l.source === source)).toBe(true);
        }
      });

      it('answers 404 for listings, deals and photos that do not exist', async () => {
        const notFound = async (path: string, code: string) =>
          expect((await as(t.admin).get(path).expect(404)).body.code).toBe(
            code,
          );
        await notFound('/listings/999999', 'LISTING_NOT_FOUND');
        await notFound('/offers/999999', 'OFFER_NOT_FOUND');
        // A receipt's listing has no photos; a seller's has fewer than ten.
        await notFound(
          `/listings/${receiptListing}/photos/0`,
          'LISTING_NOT_FOUND',
        );
        await notFound(
          `/listings/${sellerListing}/photos/9`,
          'LISTING_NOT_FOUND',
        );
        await notFound(
          `/offers/${sellerDeal}/deliveries/buyer/photo`,
          'DELIVERY_HAS_NO_PHOTO',
        );
        const approveNone = await as(t.admin)
          .post('/offers/999999/approve')
          .expect(404);
        expect(approveNone.body.code).toBe('OFFER_NOT_FOUND');
        const decide = await as(t.admin)
          .post('/listings/999999/approve')
          .expect(404);
        expect(decide.body.code).toBe('LISTING_NOT_FOUND');
      });

      it('refuses a blank payment reference', async () => {
        for (const path of [
          `/offers/${deal}/payment`,
          `/offers/${sellerDeal}/seller-payout`,
        ]) {
          const res = await as(t.accounts)
            .post(path, { paymentReference: '   ' })
            .expect(422);
          expect(res.body.code).toBe('PAYMENT_REF_INVALID');
        }
      });
    });
  });

  describe('integrity', () => {
    it('agrees with the ledger on every record', async () => {
      expect(await ledgerDisagreements(chain)).toEqual([]);
    });

    it('rebuilds identical listings, offers, deliveries and requests from the ledger', async () => {
      const snapshot = async () => ({
        listings: await db.query(
          'SELECT id, status, available, unpaid_deals, details_id, decided_at FROM listings ORDER BY id',
        ),
        offers: await db.query(
          'SELECT id, status, payment_due_at, payment_ref_hash, receipt_part_id, buyer_fee, seller_fee, seller_payout_ref_hash, seller_paid_at FROM offers ORDER BY id',
        ),
        deliveries: await db.query(
          'SELECT offer_id, side, quantity, status FROM deliveries ORDER BY offer_id, side',
        ),
        requests: await db.query(
          'SELECT id, status FROM buyer_requests ORDER BY id',
        ),
        receipts: await db.query(
          'SELECT id, status, quantity FROM warehouse_receipts ORDER BY id',
        ),
      });
      const indexer = chain.app.get(EventIndexerService);
      await indexer.catchUp();
      const before = await snapshot();
      await indexer.reindex();
      await indexer.catchUp();
      expect(await snapshot()).toEqual(before);
    });

    it('refuses impossible listing balances at the database level', async () => {
      await expect(
        db.query('UPDATE listings SET available = quantity + 1 WHERE id = $1', [
          receiptListing,
        ]),
      ).rejects.toThrow(/ck_listings_amounts/);
    });
  });
});
