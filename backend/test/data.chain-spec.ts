/** Importer and sample-data seeder end to end, against the local chain and a throwaway schema. */
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { Importer } from '../src/data/import/importer';
import { Seeder } from '../src/data/seed/seeder';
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
    // The imported investor's: later rows that repeat them are refused.
    const taken = { phone: phone(), nid: nid() };
    const people = (rows: string[][]) =>
      [
        'id,role,full_name,phone,nid,date_of_birth,district,address,field_officer_id,acknowledge_flags',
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
            '',
          ],
          [
            'P2',
            'farmer',
            'Bad Phone',
            '12345',
            dupNid,
            '1985-02-02',
            'BOGURA',
            'Village 2, Bogura',
            'NOBODY',
            '',
          ],
          [
            'P3',
            'investor',
            'Twin',
            phone(),
            dupNid,
            '1990-03-03',
            'DHAKA',
            'Road 3, Dhaka',
            '',
            '',
          ],
          [
            'P1',
            'investor',
            'Again',
            phone(),
            nid(),
            '1990-03-03',
            'DHAKA',
            'Road 4, Dhaka',
            '',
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
          expect.stringMatching(
            /^people\.csv:3 field_officer_id "NOBODY" is not in people\.csv/,
          ),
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
        const [id, role, name, district, officer, flags] = cells.split('|');
        return [
          id,
          role,
          name,
          phone(),
          nid(),
          '1985-02-02',
          district,
          `Road 9, ${district}`,
          officer ?? '',
          flags ?? '',
        ];
      };
      const files: Record<string, string> = {
        'people.csv': people([
          person('Q1|investor|Rokeya Begum|DHAKA'),
          person('Q2|farmer|Karim Mia|BOGURA'),
          person('Q3|super_admin|Second Boss|DHAKA'),
          person('Q4|investor|Shirin Akter|DHAKA|Q2'),
          person('Q5|farmer|Rahim Uddin|BOGURA|Q1'),
          person('Q6|investor|Nasrin Akter|DHAKA||maybe'),
          person('Q7|investor|Jamal Hossain|DHAKA||yes'),
          person('Q8|investor|Rina Das|DHAKA||no'),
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
          'people.csv:5 only farmers have a field officer',
          'people.csv:6 field_officer_id "Q1" is a investor, not a field_officer',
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
            '',
          ],
          [
            'P3',
            'field_officer',
            'Imported Officer',
            phone(),
            nid(),
            '1982-01-01',
            'BOGURA',
            'Road 3, Bogura',
            '',
            '',
          ],
          [
            'P4',
            'farmer',
            'Imported Farmer',
            phone(),
            nid(),
            '1975-04-04',
            'BOGURA',
            'Village 4, Bogura',
            'P3',
            '',
          ],
          [
            'P5',
            'investor',
            'Imported Investor',
            taken.phone,
            taken.nid,
            '1988-05-05',
            'DHAKA',
            'Road 5, Dhaka',
            '',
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

      const [farmer] = await db.query(
        `SELECT u.id, u.status, u.field_officer_id, o.internal_id AS officer
           FROM import_records r JOIN users u ON u.id::text = r.internal_id
           JOIN import_records o ON o.kind = 'person' AND o.external_id = 'P3'
          WHERE r.kind = 'person' AND r.external_id = 'P4'`,
      );
      expect(farmer).toMatchObject({
        status: 'verified',
        field_officer_id: farmer.officer,
      });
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
            'investor',
            'Same Details',
            taken.phone,
            taken.nid,
            '1988-05-05',
            'DHAKA',
            'Road 6, Dhaka',
            '',
            '',
          ],
          [
            'R2',
            'investor',
            'Old Card',
            phone(),
            // 13 digits from no known district: flagged, not refused.
            `99${String(randomInt(0, 1e9)).padStart(11, '0')}`,
            '1979-03-03',
            'DHAKA',
            'Road 7, Dhaka',
            '',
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
            '',
          ],
          [
            'S2',
            'investor',
            'Waiting Investor',
            phone(),
            nid(),
            '1990-09-09',
            'DHAKA',
            'Road 11, Dhaka',
            '',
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
    it('builds every story through the real services, all agreeing with the ledger', async () => {
      const seeder = new Seeder(chain.app, { scale: 1, log: () => undefined });
      const summary = await seeder.run();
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
        'sold-and-paid-out': 1,
        'part-sold': 1,
        'open-offers': 1,
      });
      expect(summary.receipts).toBe(5);
      const count = async (sql: string) => Number((await db.query(sql))[0].n);
      const offers = Object.fromEntries(
        (
          await db.query(
            `SELECT status, COUNT(*)::int AS n FROM offers GROUP BY 1`,
          )
        ).map((r: { status: string; n: number }) => [r.status, r.n]),
      );
      // Two waiting for a decision (an admin's, an outside seller's), one
      // waiting for payment, one paid, one paid out.
      expect(offers).toEqual({
        pending: 2,
        approved: 1,
        paid: 1,
        seller_paid: 1,
      });
      expect(
        await count(
          `SELECT COUNT(*) AS n FROM warehouse_receipts WHERE parent_id IS NULL`,
        ),
      ).toBe(5);
      expect(
        await count(
          `SELECT COUNT(*) AS n FROM listings WHERE status = 'pending'`,
        ),
      ).toBe(1);
      expect(await count(`SELECT COUNT(*) AS n FROM buyer_requests`)).toBe(1);

      expect(await ledgerDisagreements(chain)).toEqual([]);
      await expect(seeder.run()).rejects.toThrow(/already loaded/);
    }, 300_000);
  });
});
