/**
 * Standard products end to end: defined in the catalog, registered on the
 * ledger, their terms changed in versions, paused and resumed, found by
 * search, checked against the ledger and rebuilt from it.
 */
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ContractsRegistry } from '../src/blockchain/contracts.registry';
import { EventIndexerService } from '../src/blockchain/indexer/event-indexer.service';
import { codeToBytes32 } from '../src/blockchain/utils/ids';
import { Role } from '../src/modules/users/roles';
import {
  type ChainApp,
  demoToken,
  ledgerDisagreements,
  startChainApp,
  waitForDemoAccounts,
} from './support/chain-app';

const RUN = randomBytes(3).toString('hex').toUpperCase();
const CODE = `PADDY-${RUN}`;

describe('Products (node + database)', () => {
  let chain: ChainApp;
  let http: ReturnType<typeof request>;
  let db: DataSource;
  const t: Record<string, string> = {};
  let siteId: string;
  let otherSite: string;

  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    patch: (path: string, body: object) =>
      http.patch(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });

  const product = (over: object = {}) => ({
    code: CODE,
    name: `Paddy BRRI-28 ${RUN}`,
    nameBn: `ধান ব্রি-২৮ ${RUN}`,
    produceCode: 'PADDY',
    variety: 'BRRI-28',
    varietyBn: 'ব্রি-২৮',
    qualityLimits: [
      { measure: 'FOREIGN_MATTER', max: '1' },
      { measure: 'MOISTURE', max: '14' },
    ],
    lotSize: 1000,
    priceUnitCode: 'KG',
    priceUnitSize: 1,
    tick: '0.1',
    priceLimitPercent: '10',
    siteId,
    ...over,
  });

  const site = async (name: string) =>
    (
      await as(t.admin)
        .post('/warehouse-sites', {
          name,
          districtCode: 'BOGURA',
          address: 'Shibganj Road',
          storageType: 'warehouse',
          lotCount: 30,
        })
        .expect(201)
    ).body.data.id as string;

  beforeAll(async () => {
    chain = await startChainApp({ DEMO_MODE: 'true' });
    http = request(chain.app.getHttpServer());
    db = chain.app.get(DataSource);
    await waitForDemoAccounts(chain);
    for (const r of [
      Role.SUPER_ADMIN,
      Role.ADMIN,
      Role.BUYER,
      Role.SELLER,
      Role.ACCOUNTS,
    ]) {
      t[r] = await demoToken(http, r);
    }
    siteId = await site(`Product Store ${RUN}`);
    otherSite = await site(`Closed Store ${RUN}`);
    await as(t.admin).post(`/warehouse-sites/${otherSite}/close`).expect(200);
  });

  afterAll(async () => {
    await chain?.close();
  });

  describe('defining a product', () => {
    it('keeps it and registers it on the ledger as version 1', async () => {
      const res = await as(t.admin).post('/products', product()).expect(201);
      expect(res.body.data).toMatchObject({
        code: CODE,
        produceCode: 'PADDY',
        variety: 'BRRI-28',
        // In a fixed order, each in its canonical form.
        qualityLimits: [
          { measure: 'MOISTURE', max: '14.0' },
          { measure: 'FOREIGN_MATTER', max: '1.0' },
        ],
        lotSize: 1000,
        priceUnitCode: 'KG',
        priceUnitSize: 1,
        tick: '0.10',
        priceLimitPercent: '10.00',
        site: {
          id: siteId,
          name: `Product Store ${RUN}`,
          districtCode: 'BOGURA',
        },
        status: 'active',
        chainState: 'registered',
        version: 1,
      });
      const [p, terms] = await chain.app
        .get(ContractsRegistry)
        .get('ProductRegistry')
        .getProduct(codeToBytes32(CODE));
      expect(p.version).toBe(1n);
      expect(terms.lotSize).toBe(1000n);
      expect(terms.tick).toBe(10n);
      expect(terms.priceLimitBps).toBe(1000n);
      expect(terms.active).toBe(true);
    });

    it('lets only admins define products, and everyone signed in read them', async () => {
      for (const token of [t.buyer, t.seller, t.accounts]) {
        await as(token)
          .post('/products', product({ code: 'NOPE' }))
          .expect(403);
        await as(token).get(`/products/${CODE}`).expect(200);
      }
      await http.get(`/api/products/${CODE}`).expect(401);
      // The super admin holds the admin's power.
      await as(t.super_admin)
        .post(
          '/products',
          product({
            code: `MAIZE-${RUN}`,
            name: `Maize ${RUN}`,
            nameBn: `ভুট্টা ${RUN}`,
            produceCode: 'MAIZE',
            variety: undefined,
            varietyBn: undefined,
            qualityLimits: [],
          }),
        )
        .expect(201);
    });

    it('refuses a duplicate, a fresh crop, a closed or unknown site, and impossible terms', async () => {
      const code = async (body: object, status: number) =>
        (await as(t.admin).post('/products', body).expect(status)).body;
      expect((await code(product(), 409)).code).toBe('CATALOG_CODE_EXISTS');
      expect((await code(product({ code: `X-${RUN}` }), 409)).code).toBe(
        'CATALOG_NAME_EXISTS',
      );
      expect(
        (
          await code(
            product({ code: `T-${RUN}`, name: 'T', produceCode: 'TOMATO' }),
            422,
          )
        ).code,
      ).toBe('NOT_STORABLE');
      expect(
        (
          await code(
            product({ code: `C-${RUN}`, name: 'C', siteId: otherSite }),
            409,
          )
        ).code,
      ).toBe('SITE_CLOSED');
      expect(
        (
          await code(
            product({
              code: `U-${RUN}`,
              name: 'U',
              siteId: '7b1e8c4a-1111-4111-8111-111111111111',
            }),
            404,
          )
        ).code,
      ).toBe('SITE_NOT_FOUND');
      const bad = await code(
        product({
          code: `B-${RUN}`,
          name: 'B',
          lotSize: 1000,
          priceUnitCode: 'LITRE',
          priceUnitSize: 3,
          tick: '0',
          priceLimitPercent: '150',
          qualityLimits: [
            { measure: 'MOISTURE', max: '14' },
            { measure: 'MOISTURE', max: '13' },
            { measure: 'AFLATOXIN', max: '20.5' },
          ],
        }),
        422,
      );
      expect(bad.code).toBe('INVALID_DETAILS');
      expect(
        bad.details.problems.map((p: { code: string }) => p.code).sort(),
      ).toEqual(
        [
          'LOT_NOT_WHOLE_PRICE_UNITS',
          'MEASUREMENT_ABOVE_MAX',
          'MEASUREMENT_BELOW_MIN',
          'MEASUREMENT_NOT_A_NUMBER',
          'PRICE_UNIT_KIND_MISMATCH',
          'QUALITY_LIMIT_REPEATED',
        ].sort(),
      );
      expect(
        (await code(product({ code: `Z-${RUN}`, produceCode: 'NOPE' }), 422))
          .code,
      ).toBe('CATALOG_CODE_UNKNOWN');
      // Nothing half-made was kept.
      expect(
        await db.query(
          `SELECT code FROM products WHERE code LIKE '%-${RUN}' ORDER BY code`,
        ),
      ).toEqual([{ code: `MAIZE-${RUN}` }, { code: CODE }]);
    });
  });

  describe('changing terms', () => {
    it('makes a new version on the ledger, keeping the earlier one', async () => {
      const res = await as(t.admin)
        .patch(`/products/${CODE}`, {
          priceUnitSize: 40,
          tick: '0.25',
          priceLimitPercent: '7.5',
        })
        .expect(200);
      expect(res.body.data).toMatchObject({
        lotSize: 1000,
        priceUnitCode: 'KG',
        priceUnitSize: 40,
        tick: '0.25',
        priceLimitPercent: '7.50',
        version: 2,
      });
      const history = await as(t.buyer)
        .get(`/products/${CODE}/versions`)
        .expect(200);
      expect(history.body.data).toMatchObject([
        {
          version: 2,
          lotSize: 1000,
          priceUnitSize: 40,
          tick: '0.25',
          priceLimitPercent: '7.50',
          active: true,
        },
        {
          version: 1,
          lotSize: 1000,
          tick: '0.10',
          priceLimitPercent: '10.00',
          active: true,
        },
      ]);
      const old = await chain.app
        .get(ContractsRegistry)
        .get('ProductRegistry')
        .termsAt(codeToBytes32(CODE), 1);
      expect(old.priceUnitSize).toBe(1n);
      expect(old.tick).toBe(10n);
    });

    it('keeps a sort order alone off the ledger, and a no-change off it too', async () => {
      const sorted = await as(t.admin)
        .patch(`/products/${CODE}`, { sortOrder: 3 })
        .expect(200);
      expect(sorted.body.data).toMatchObject({ sortOrder: 3, version: 2 });
      const same = await as(t.admin)
        .patch(`/products/${CODE}`, { tick: '0.25' })
        .expect(200);
      expect(same.body.data.version).toBe(2);
    });

    it('refuses terms that cannot trade, changing nothing', async () => {
      // Every lot is 1 tonne, a whole number of price units.
      const big = await as(t.admin)
        .patch(`/products/${CODE}`, { lotSize: 2500 })
        .expect(422);
      expect(big.body.details.problems[0]).toMatchObject({
        code: 'LOT_SIZE_FIXED',
        details: { lotSize: 1000 },
      });
      const odd = await as(t.admin)
        .patch(`/products/${CODE}`, { priceUnitSize: 300 })
        .expect(422);
      expect(odd.body.details.problems[0].code).toBe(
        'LOT_NOT_WHOLE_PRICE_UNITS',
      );
      await as(t.seller)
        .patch(`/products/${CODE}`, { priceUnitSize: 50 })
        .expect(403);
      expect(
        (await as(t.admin).get(`/products/${CODE}`).expect(200)).body.data
          .priceUnitSize,
      ).toBe(40);
    });

    it('pauses and resumes trading, each a version', async () => {
      const paused = await as(t.admin)
        .post(`/products/${CODE}/pause`)
        .expect(200);
      expect(paused.body.data).toMatchObject({ status: 'paused', version: 3 });
      // Again: already paused, nothing sent.
      await as(t.admin).post(`/products/${CODE}/pause`).expect(200);
      const resumed = await as(t.admin)
        .post(`/products/${CODE}/resume`)
        .expect(200);
      expect(resumed.body.data).toMatchObject({ status: 'active', version: 4 });
      await as(t.buyer).post(`/products/${CODE}/pause`).expect(403);
    });
  });

  describe('finding products', () => {
    const codes = async (query: string) =>
      (
        (await as(t.buyer).get(`/products?limit=100&${query}`).expect(200)).body
          .data as Array<{ code: string }>
      ).map((p) => p.code);

    it('searches words of the name, variety, crop and site, and filters', async () => {
      const q = (text: string) => codes(`q=${encodeURIComponent(text)}`);
      expect(await q('brri-28')).toContain(CODE);
      expect(await q('ধান')).toContain(CODE);
      expect(await q('maize')).toContain(`MAIZE-${RUN}`);
      expect(await q(`Product Store ${RUN}`)).toEqual(
        expect.arrayContaining([CODE, `MAIZE-${RUN}`]),
      );
      expect(await q('nothing-like-it')).toEqual([]);
      expect(await codes('produceCode=MAIZE')).toContain(`MAIZE-${RUN}`);
      expect(await codes('produceCode=MAIZE')).not.toContain(CODE);
      expect(await codes(`siteId=${siteId}`)).toEqual(
        expect.arrayContaining([CODE, `MAIZE-${RUN}`]),
      );
      expect(await codes('status=paused')).not.toContain(CODE);
      expect(await codes('status=active')).toContain(CODE);
    });

    it('answers 404 for products that do not exist', async () => {
      for (const path of [
        '/products/NOPE-123',
        '/products/not%20a%20code',
        '/products/NOPE-123/versions',
      ]) {
        const res = await as(t.buyer).get(path).expect(404);
        expect(res.body.code).toBe('PRODUCT_NOT_FOUND');
      }
      await as(t.admin).patch('/products/NOPE-123', { lotSize: 5 }).expect(404);
    });
  });

  describe('the ledger', () => {
    it('shows a product’s history by its code, and agrees with every product', async () => {
      await chain.app.get(EventIndexerService).catchUp();
      const history = await as(t.super_admin)
        .get(`/audit/history/product/${CODE}`)
        .expect(200);
      expect(history.body.data.map((e: { event: string }) => e.event)).toEqual([
        'ProductRegistered',
        'ProductTermsSet',
        'ProductTermsSet',
        'ProductTermsSet',
        'ProductTermsSet',
      ]);
      const check = await as(t.super_admin)
        .get(`/audit/verify/product/${CODE}`)
        .expect(200);
      expect(check.body.data).toMatchObject({ onLedger: true, matches: true });
      await as(t.super_admin)
        .get('/audit/verify/product/not%20a%20code')
        .expect(404);
      expect(await ledgerDisagreements(chain)).toEqual([]);
    });

    it('says what was changed behind the ledger, and what the ledger lacks', async () => {
      await db.query(
        `UPDATE products SET lot_size = 4000, tick_poisha = 7 WHERE code = $1`,
        [CODE],
      );
      const changed = await as(t.super_admin)
        .get(`/audit/verify/product/${CODE}`)
        .expect(200);
      expect(changed.body.data.mismatches).toEqual(
        expect.arrayContaining(['lotSize', 'tick']),
      );
      await db.query(
        `UPDATE products SET lot_size = 2000, tick_poisha = 25 WHERE code = $1`,
        [CODE],
      );
      // A row the ledger never heard of.
      await db.query(
        `INSERT INTO products (code, name, name_bn, produce_code, lot_size, price_unit_code, price_unit_size,
           tick_poisha, price_limit_bps, site_id, details_hash)
         SELECT 'GHOST-${RUN}', 'Ghost ${RUN}', 'Ghost', produce_code, lot_size, price_unit_code, price_unit_size,
           tick_poisha, price_limit_bps, site_id, details_hash FROM products WHERE code = $1`,
        [CODE],
      );
      const ghost = await as(t.super_admin)
        .get(`/audit/verify/product/GHOST-${RUN}`)
        .expect(200);
      expect(ghost.body.data.onLedger).toBe(false);
      await db.query(`DELETE FROM products WHERE code = 'GHOST-${RUN}'`);
    });

    it('rebuilds the same products and versions from the ledger', async () => {
      const snapshot = async () => ({
        products: await db.query(
          'SELECT code, chain_state, version FROM products ORDER BY code',
        ),
        versions: await db.query(
          'SELECT product_code, version, lot_size, tick_poisha, active FROM product_versions ORDER BY product_code, version',
        ),
      });
      const indexer = chain.app.get(EventIndexerService);
      await indexer.catchUp();
      const before = await snapshot();
      await indexer.reindex();
      await indexer.catchUp();
      expect(await snapshot()).toEqual(before);
    });
  });
});
