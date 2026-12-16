/** Importer and sample-data seeder end to end, against the local chain and a throwaway schema. */
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { Importer } from '../src/data/import/importer';
import { Seeder } from '../src/data/seed/seeder';
import { WEGRO_LENDER_ID } from '../src/modules/lenders/entities/lender.entity';
import { ParticipantsService } from '../src/modules/participants/participants.service';
import { ensureSuperAdmin } from '../src/scripts/super-admin';
import {
  type ChainApp,
  ledgerDisagreements,
  startChainApp,
} from './support/chain-app';

const RUN = randomBytes(3).toString('hex').toUpperCase();
const nid = () =>
  `${randomInt(1, 10)}${String(randomInt(0, 1e9)).padStart(9, '0')}`;
const phone = () => `0191${String(randomInt(0, 1e7)).padStart(7, '0')}`;

describe('Data tools (node + database)', () => {
  let chain: ChainApp;
  let db: DataSource;
  let folder: string;

  const write = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(folder, name), text);
    }
  };
  const importer = () => new Importer(chain.app, { folder });

  beforeAll(async () => {
    chain = await startChainApp({});
    db = chain.app.get(DataSource);
    await ensureSuperAdmin(chain.app, {
      fullName: 'Test Super Admin',
      phone: phone(),
      password: 'correct-horse-battery',
    });
    folder = mkdtempSync(join(tmpdir(), 'wegro-import-'));
  });

  afterAll(async () => {
    rmSync(folder, { recursive: true, force: true });
    await chain?.close();
  });

  describe('import', () => {
    // The imported buyer's: later rows that repeat them are refused.
    const taken = { phone: phone(), nid: nid() };
    const people = (rows: string[][]) =>
      [
        'id,role,full_name,phone,nid,date_of_birth,district,address,acknowledge_flags',
        // Quoted throughout: addresses carry commas.
        ...rows.map((r) => r.map((c) => `"${c}"`).join(',')),
      ].join('\n');

    it('reports every problem, with file and line, and writes nothing', async () => {
      const dupNid = nid();
      write({
        'people.csv': people([
          [
            'P1',
            'admin',
            'Imported Admin',
            phone(),
            nid(),
            '1980-01-01',
            'DHAKA',
            'Road 1, Dhaka',
            '',
          ],
          [
            'P2',
            'seller',
            'Bad Phone',
            '12345',
            dupNid,
            '1985-02-02',
            'BOGURA',
            'Village 2, Bogura',
            '',
          ],
          [
            'P3',
            'buyer',
            'Twin',
            phone(),
            dupNid,
            '1990-03-03',
            'DHAKA',
            'Road 3, Dhaka',
            '',
          ],
          [
            'P1',
            'buyer',
            'Again',
            phone(),
            nid(),
            '1990-03-03',
            'DHAKA',
            'Road 4, Dhaka',
            '',
          ],
        ]),
        'produce-types.csv': 'code,name\nX1,Missing columns',
        'stray.csv': 'a\n1',
      });
      const problems = await importer().validate();
      const text = problems.map((p) => `${p.file}:${p.line} ${p.message}`);
      expect(text).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^people\.csv:3 ID check PHONE_FORMAT/),
          expect.stringMatching(/^people\.csv:4 same NID as person P2/),
          expect.stringMatching(/^people\.csv:5 id also on line 2/),
          expect.stringMatching(
            /^produce-types\.csv:1 missing column\(s\): name_bn/,
          ),
          expect.stringMatching(/^stray\.csv:0 unknown file/),
        ]),
      );
      expect(
        await db.query('SELECT 1 FROM users WHERE role = $1', ['admin']),
      ).toEqual([]);
      await expect(importer().apply()).rejects.toThrow(/problem\(s\) found/);
    });

    it('names the rest of what can be wrong, file by file', async () => {
      const broken = mkdtempSync(join(tmpdir(), 'wegro-import-broken-'));
      const person = (cells: string) => {
        const [id, role, name, district, flags] = cells.split('|');
        return [
          id,
          role,
          name,
          phone(),
          nid(),
          '1985-02-02',
          district,
          `Road 9, ${district}`,
          flags ?? '',
        ];
      };
      const files: Record<string, string> = {
        'people.csv': people([
          person('Q1|buyer|Rokeya Begum|DHAKA'),
          person('Q2|seller|Karim Mia|BOGURA'),
          person('Q3|super_admin|Second Boss|DHAKA'),
          person('Q4|buyer|Shirin Akter|DHAKA'),
          person('Q5|seller|Rahim Uddin|BOGURA'),
          person('Q6|buyer|Nasrin Akter|DHAKA|maybe'),
          person('Q7|buyer|Jamal Hossain|DHAKA|yes'),
          person('Q8|buyer|Rina Das|DHAKA|no'),
        ]),
        // Unreadable: a quote that never closes.
        'units.csv':
          'code,name,name_bn,kind,symbol,symbol_bn\n"BASKET,Basket\n',
        'produce-types.csv':
          'code,name,name_bn,category,unit_code,colour\nMANGO,Mango,আম,perishable,BASKET,yellow\nPLUM,,বরই,storable_crop,KG,\n',
      };
      for (const [name, text] of Object.entries(files)) {
        writeFileSync(join(broken, name), text);
      }
      const problems = (
        await new Importer(chain.app, { folder: broken }).validate()
      ).map((p) => `${p.file}:${p.line} ${p.message}`);
      rmSync(broken, { recursive: true, force: true });
      expect(problems).toEqual(
        expect.arrayContaining([
          'produce-types.csv:2 unit_code "BASKET" is not in the catalog or units.csv',
          'units.csv:2 a quoted cell never ends',
          'people.csv:4 the super admin is created by the reset or user:super-admin, not imported',
          'produce-types.csv:1 unknown column(s): colour',
          expect.stringMatching(/^people\.csv:7 .*acknowledgeFlags/),
          expect.stringMatching(/^produce-types\.csv:3 empty: name/),
          'people.csv:0 no admin to verify people: add one to people.csv or pass --admin-phone',
        ]),
      );
      // Catalog codes are the entries' own and valid: never reported missing.
      expect(problems.filter((p) => /code must be/.test(p))).toEqual([]);

      const nowhere = await new Importer(chain.app, {
        folder: join(broken, 'gone'),
      }).validate();
      expect(nowhere).toEqual([
        expect.objectContaining({ line: 0, message: 'folder not found' }),
      ]);
    });

    it('brings people and the catalog in, then resumes without repeating', async () => {
      rmSync(join(folder, 'stray.csv'));
      write({
        'people.csv': people([
          [
            'P1',
            'admin',
            'Imported Admin',
            phone(),
            nid(),
            '1980-01-01',
            'DHAKA',
            'Road 1, Dhaka',
            '',
          ],
          [
            'P2',
            'accounts',
            'Imported Accounts',
            phone(),
            nid(),
            '1981-01-01',
            'DHAKA',
            'Road 2, Dhaka',
            '',
          ],
          [
            'P3',
            'warehouse',
            'Imported Operator',
            phone(),
            nid(),
            '1982-01-01',
            'BOGURA',
            'Road 3, Bogura',
            '',
          ],
          [
            'P4',
            'seller',
            'Imported Seller',
            phone(),
            nid(),
            '1975-04-04',
            'BOGURA',
            'Village 4, Bogura',
            '',
          ],
          [
            'P5',
            'buyer',
            'Imported Buyer',
            taken.phone,
            taken.nid,
            '1988-05-05',
            'DHAKA',
            'Road 5, Dhaka',
            '',
          ],
        ]),
        // The catalog too: a unit, and a crop sold in it.
        'units.csv':
          'code,name,name_bn,kind,symbol,symbol_bn\nMAUND,Maund,মণ,mass,maund,মণ\n',
        'produce-types.csv':
          'code,name,name_bn,category,unit_code\nJUTE,Jute,পাট,storable_crop,MAUND\n',
      });
      expect(await importer().validate()).toEqual([]);
      const { outcomes, credentials } = await importer().apply();
      expect(outcomes.filter((o) => o.result !== 'imported')).toEqual([]);
      expect(credentials.map((c) => c.id)).toEqual([
        'P1',
        'P2',
        'P3',
        'P4',
        'P5',
      ]);

      const [seller] = await db.query(
        `SELECT u.role, u.status
           FROM import_records r JOIN users u ON u.id::text = r.internal_id
          WHERE r.kind = 'person' AND r.external_id = 'P4'`,
      );
      expect(seller).toEqual({ role: 'seller', status: 'verified' });
      const [jute] = await db.query(
        `SELECT p.code, p.unit_code, u.symbol_bn FROM produce_types p
           JOIN units u ON u.code = p.unit_code WHERE p.code = 'JUTE'`,
      );
      expect(jute).toEqual({
        code: 'JUTE',
        unit_code: 'MAUND',
        symbol_bn: 'মণ',
      });
      const again = await importer().apply();
      expect(again.outcomes.every((o) => o.result === 'skipped')).toBe(true);
      expect(again.credentials).toEqual([]);
    });

    it('refuses what clashes with earlier imports, and records rows that fail', async () => {
      const clash = mkdtempSync(join(tmpdir(), 'wegro-import-clash-'));
      const put = (files: Record<string, string>) => {
        rmSync(clash, { recursive: true, force: true });
        mkdirSync(clash);
        for (const [name, text] of Object.entries(files)) {
          writeFileSync(join(clash, name), text);
        }
      };
      const clashing = () => new Importer(chain.app, { folder: clash });
      put({
        'people.csv': people([
          [
            'R1',
            'buyer',
            'Same Details',
            taken.phone,
            taken.nid,
            '1988-05-05',
            'DHAKA',
            'Road 6, Dhaka',
            '',
          ],
          [
            'R2',
            'buyer',
            'Old Card',
            phone(),
            // 13 digits from no known district: flagged, not refused.
            `99${String(randomInt(0, 1e9)).padStart(11, '0')}`,
            '1979-03-03',
            'DHAKA',
            'Road 7, Dhaka',
            '',
          ],
          [
            'R3',
            'admin',
            'Second Admin',
            phone(),
            nid(),
            '1983-03-03',
            'DHAKA',
            'Road 8, Dhaka',
            '',
          ],
        ]),
      });
      // As if the super admin were gone: staff could not be registered.
      const lookup = jest
        .spyOn(
          Importer.prototype as unknown as {
            superAdmin: () => Promise<null>;
          },
          'superAdmin',
        )
        .mockResolvedValue(null);
      const problems = (await clashing().validate()).map(
        (p) => `${p.file}:${p.line} ${p.message}`,
      );
      lookup.mockRestore();
      expect(problems).toEqual(
        expect.arrayContaining([
          'people.csv:2 phone is already registered',
          'people.csv:2 NID is already registered',
          'people.csv:3 ID check flagged NID_DISTRICT: review, then set acknowledge_flags to true',
          'people.csv:0 staff are registered by the super admin, who does not exist yet: run npm run user:super-admin first',
        ]),
      );

      // Clean files: catalog entries in, a repeat skipped, a clash failed.
      put({
        'units.csv': [
          'code,name,name_bn,kind,symbol,symbol_bn',
          'KG,Kilogram,কিলোগ্রাম,mass,kg,কেজি',
          `BALE,Bale ${RUN},গাঁট ${RUN},count,bale,গাঁট`,
        ].join('\n'),
        'produce-types.csv': [
          'code,name,name_bn,category,unit_code',
          `SESAME,Sesame ${RUN},তিল ${RUN},storable_crop,KG`,
          'FLAX,Jute,তিসি,storable_crop,KG',
        ].join('\n'),
      });
      let result: Awaited<ReturnType<Importer['apply']>>;
      try {
        result = await clashing().apply();
      } finally {
        rmSync(clash, { recursive: true, force: true });
      }
      const byId = new Map(result.outcomes.map((o) => [o.id, o]));
      expect(byId.get('KG')).toMatchObject({
        result: 'skipped',
        message: 'already in the catalog',
      });
      for (const id of ['BALE', 'SESAME'])
        expect(byId.get(id)).toMatchObject({ result: 'imported' });
      expect(byId.get('FLAX')).toMatchObject({
        result: 'failed',
        message: expect.stringMatching(/^CATALOG_NAME_EXISTS: /),
      });
      const [sesame] = await db.query(
        `SELECT category, unit_code FROM produce_types WHERE code = 'SESAME'`,
      );
      expect(sesame).toEqual({ category: 'storable_crop', unit_code: 'KG' });
    });

    it('acts only as the staff the phone options name', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'wegro-import-named-'));
      const adminPhone = phone();
      writeFileSync(
        join(dir, 'people.csv'),
        people([
          [
            'S1',
            'admin',
            'Named Admin',
            adminPhone,
            nid(),
            '1984-04-04',
            'DHAKA',
            'Road 10, Dhaka',
            '',
          ],
          [
            'S2',
            'buyer',
            'Waiting Buyer',
            phone(),
            nid(),
            '1990-09-09',
            'DHAKA',
            'Road 11, Dhaka',
            '',
          ],
        ]),
      );
      const named = (adminPhone?: string) =>
        new Importer(chain.app, { folder: dir, adminPhone });
      try {
        // Another admin in the file, or no phone number at all: refused.
        for (const given of [phone(), 'not-a-phone'])
          expect(await named(given).validate()).toEqual([
            expect.objectContaining({
              line: 0,
              message: `--admin-phone ${given} is not a verified admin here or in people.csv`,
            }),
          ]);
        expect(await named(adminPhone).validate()).toEqual([]);

        // The named admin's own row fails: who they would register fails too.
        const register = jest
          .spyOn(chain.app.get(ParticipantsService), 'register')
          .mockRejectedValueOnce(new Error('ledger refused'));
        const { outcomes } = await named(adminPhone).apply();
        register.mockRestore();
        expect(outcomes).toEqual([
          expect.objectContaining({
            id: 'S1',
            result: 'failed',
            message: 'ledger refused',
          }),
          expect.objectContaining({
            id: 'S2',
            result: 'failed',
            message: `No verified admin with phone ${adminPhone}`,
          }),
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('sample data', () => {
    it('builds the market past and every story through the real services, all agreeing with the ledger', async () => {
      const seeder = new Seeder(chain.app, {
        scale: 1,
        historyDays: 31,
        log: () => undefined,
      });
      const summary = await seeder.run();
      // The market past's people, apart from the stories'.
      const past: string[] = (
        await db.query(
          `SELECT internal_id AS id FROM import_records
            WHERE kind = 'person' AND (external_id LIKE 'S-FARMER-%' OR external_id LIKE 'S-TRADER-%')`,
        )
      ).map((r: { id: string }) => r.id);
      expect(past).toHaveLength(8);
      expect(summary.history.days).toBe(31);
      expect(summary.history.trades).toBeGreaterThan(0);
      // Every past trade between them, at the times planned: after the
      // day the crop came in, in trading hours (10:00 to 17:00 Dhaka).
      const pastTrades: Array<{ hour: number }> = await db.query(
        `SELECT EXTRACT(HOUR FROM traded_at AT TIME ZONE 'Asia/Dhaka')::int AS hour
           FROM trades WHERE buyer_id::text = ANY($1::text[])`,
        [past],
      );
      expect(pastTrades).toHaveLength(summary.history.trades);
      for (const t of pastTrades) {
        expect(t.hour).toBeGreaterThanOrEqual(10);
        expect(t.hour).toBeLessThan(17);
      }
      expect(
        await db.query(
          `SELECT COUNT(*)::int AS n FROM trades
            WHERE seller_id::text = ANY($1::text[]) AND NOT buyer_id::text = ANY($1::text[])`,
          [past],
        ),
      ).toEqual([{ n: 0 }]);
      // The partner bank, on the ledger, with its staff member placed there.
      expect(
        await db.query(
          `SELECT l.name, l.on_ledger AS "onLedger", COUNT(u.id)::int AS staff
             FROM lenders l LEFT JOIN users u ON u.lender_id = l.id
            WHERE l.kind = 'bank' GROUP BY l.id`,
        ),
      ).toEqual([{ name: 'BANGLADESH KRISHI BANK', onLedger: true, staff: 1 }]);
      // Everyone can sign in: one one-time password per sample person.
      expect(summary.credentials).toHaveLength(summary.people);
      expect(
        summary.credentials.every((c) =>
          /^\w{4}-\w{4}-\w{4}$/.test(c.temporaryPassword),
        ),
      ).toBe(true);
      expect(summary.stories).toEqual({
        stored: 1,
        rechecked: 1,
        traded: 1,
        'part-sold': 1,
        'open-orders': 1,
      });
      expect(summary.receipts).toBe(5);
      const count = async (sql: string) => Number((await db.query(sql))[0].n);
      const orders = Object.fromEntries(
        (
          await db.query(
            `SELECT side || ' ' || status AS k, COUNT(*)::int AS n FROM orders
              WHERE NOT participant_id::text = ANY($1::text[]) GROUP BY 1`,
            [past],
          )
        ).map((r: { k: string; n: number }) => [r.k, r.n]),
      );
      // The past's orders all met in full.
      expect(
        await db.query(
          `SELECT side || ' ' || status AS k, COUNT(*)::int AS n FROM orders
            WHERE participant_id::text = ANY($1::text[]) GROUP BY 1 ORDER BY 1`,
          [past],
        ),
      ).toEqual([
        { k: 'ask filled', n: summary.history.trades },
        { k: 'bid filled', n: summary.history.trades },
      ]);
      // Traded: both filled. Part sold: the bid filled, the ask's rest
      // waiting. Open orders: an ask and a bid that do not meet.
      expect(orders).toEqual({
        'bid filled': 2,
        'ask filled': 1,
        'ask open': 2,
        'bid open': 1,
      });
      expect(await count(`SELECT COUNT(*) AS n FROM trades`)).toBe(
        2 + summary.history.trades,
      );
      // Accounts confirmed what buyers paid; a few past trades were never
      // paid and went back to their sellers; the part-sold story's waits.
      const { trades: made, unpaid } = summary.history;
      expect(unpaid).toBeGreaterThan(0);
      expect(
        await db.query(
          `SELECT status, COUNT(*)::int AS n FROM trades GROUP BY status ORDER BY status`,
        ),
      ).toEqual([
        { status: 'awaiting_payment', n: 1 },
        { status: 'expired', n: unpaid },
        { status: 'paid', n: 1 + made - unpaid },
      ]);
      // The part-sold trade's buyer sent proof of half, still to check (its
      // clock stands); the first trade never paid had half accepted, now
      // owed back to its buyer.
      expect(
        await db.query(
          `SELECT pp.status, t.status AS trade, (t.paused_remaining IS NOT NULL) AS held,
                  pp.amount * 2 = t.total AS half
             FROM trade_proofs pp JOIN trades t ON t.id = pp.trade_id
            ORDER BY pp.status`,
        ),
      ).toEqual([
        { status: 'accepted', trade: 'expired', held: false, half: true },
        {
          status: 'pending',
          trade: 'awaiting_payment',
          held: true,
          half: true,
        },
      ]);
      // Collections: one waiting at the gate, one collected, one disputed.
      // The past: on day 20 a trader collected 300 kg of what they bought.
      expect(
        await db.query(
          `SELECT status, quantity, handed_over FROM releases
            WHERE holder_id::text = ANY($1::text[])`,
          [past],
        ),
      ).toEqual([{ status: 'closed', quantity: 300, handed_over: 300 }]);
      expect(
        await db.query(
          `SELECT status, quantity, handed_over FROM releases
            WHERE NOT holder_id::text = ANY($1::text[]) ORDER BY status`,
          [past],
        ),
      ).toEqual([
        { status: 'closed', quantity: 400, handed_over: 400 },
        { status: 'disputed', quantity: 500, handed_over: null },
        { status: 'requested', quantity: 1000, handed_over: null },
      ]);
      // Five deposits, the farmers' seven (one on day 30), and five more:
      // one waiting for its seller's choice, three pledged for loans and one
      // whose WeGro loan Accounts settled.
      expect(
        await count(
          `SELECT COUNT(*) AS n FROM warehouse_receipts WHERE parent_id IS NULL`,
        ),
      ).toBe(17);
      // What each holder chose: every bought part is for sale.
      expect(
        await db.query(
          `SELECT purpose, COUNT(*)::int AS n FROM warehouse_receipts
            WHERE parent_id IS NULL GROUP BY purpose ORDER BY purpose`,
        ),
      ).toEqual([
        { purpose: 'for_sale', n: 13 },
        { purpose: 'loan_settlement', n: 1 },
        { purpose: 'new_loan', n: 2 },
        { purpose: 'not_chosen', n: 1 },
      ]);
      // Loans against two of them: an application waiting for the partner
      // bank, and a WeGro loan Accounts approved, due in three months.
      expect(
        await db.query(
          `SELECT k.kind, l.status, l.amount_asked::int AS asked, l.rate_bps AS "rateBps"
             FROM loans l JOIN lenders k ON k.id = l.lender_id ORDER BY k.kind`,
        ),
      ).toEqual([
        { kind: 'bank', status: 'applied', asked: 1_500_000, rateBps: null },
        { kind: 'wegro', status: 'active', asked: 1_000_000, rateBps: 900 },
      ]);
      // The settlement: WeGro took the 400 kg the loan needed, 100 kg left For Sale.
      expect(
        await db.query(
          `SELECT s.status, s.quantity_taken AS taken, s.still_owed::int AS "stillOwed",
                  r.quantity::int AS kept, r.purpose, w.owner_id AS holder
             FROM loan_settlements s
             JOIN warehouse_receipts r ON r.id = s.receipt_id
             JOIN warehouse_receipts w ON w.id = s.taken_receipt_id`,
        ),
      ).toEqual([
        {
          status: 'settled',
          taken: 400,
          stillOwed: 0,
          kept: 100,
          purpose: 'for_sale',
          holder: WEGRO_LENDER_ID,
        },
      ]);
      // Every part a trader bought is for sale.
      expect(
        await count(
          `SELECT COUNT(*) AS n FROM warehouse_receipts
            WHERE parent_id IS NOT NULL AND purpose <> 'for_sale'
              AND owner_id NOT IN (SELECT id FROM lenders)`,
        ),
      ).toBe(0);
      // Work waiting at the sites: half a tonne checked by the inspector and
      // not yet taken in, a re-check of the open
      // orders' receipt, and the stored crop's term ending in ten days.
      expect(
        await db.query(
          `SELECT quantity::int FROM quality_checks WHERE status = 'issued'`,
        ),
      ).toEqual([{ quantity: 500 }]);
      expect(
        await count(
          `SELECT COUNT(*) AS n FROM receipt_rechecks WHERE status = 'pending'`,
        ),
      ).toBe(1);
      expect(
        await count(
          `SELECT COUNT(*) AS n FROM warehouse_receipts
            WHERE status = 'issued' AND expires_on - intake_date = 10`,
        ),
      ).toBe(1);
      expect(
        await count(
          `SELECT COUNT(*) AS n FROM warehouse_receipts WHERE parent_id IS NOT NULL`,
        ),
      ).toBe(1 + made - unpaid + 1);

      expect(await ledgerDisagreements(chain)).toEqual([]);
      await expect(seeder.run()).rejects.toThrow(/already loaded/);
    }, 300_000);
  });
});
