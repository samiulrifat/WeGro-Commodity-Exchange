import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runIdCheck } from '../modules/participants/id-check/id-check';
import { writeCredentials } from './credentials-file';
import { CsvFormatError, readCsv } from './csv-read';
import { IMPORT_FILES } from './import/import-files';
import { buildDataset, MARKET_FARMERS, MARKET_TRADERS } from './seed/dataset';

describe('readCsv', () => {
  it('reads Excel output: BOM, CRLF, quoted commas, quotes and line breaks', () => {
    const text =
      '﻿ Id ,NAME,Address\r\n' +
      'P1,"Rahim, Uddin","Road 1\r\nDhaka"\r\n' +
      '\r\n' +
      'P2,"Say ""hi""",  padded  \r\n';
    const { headers, rows } = readCsv(text);
    expect(headers).toEqual(['id', 'name', 'address']);
    expect(rows).toEqual([
      {
        line: 2,
        values: { id: 'P1', name: 'Rahim, Uddin', address: 'Road 1\r\nDhaka' },
      },
      { line: 5, values: { id: 'P2', name: 'Say "hi"', address: 'padded' } },
    ]);
  });

  it('fills short rows and takes a last line without a line end', () => {
    expect(readCsv('a,b,c\n1\n2,3,4').rows).toEqual([
      { line: 2, values: { a: '1', b: '', c: '' } },
      { line: 3, values: { a: '2', b: '3', c: '4' } },
    ]);
  });

  it('treats an empty or blank file as having nothing', () => {
    expect(readCsv('')).toEqual({ headers: [], rows: [] });
    expect(readCsv('﻿\n , \n')).toEqual({ headers: [], rows: [] });
  });

  it.each([
    ['a,b\n1,2,3', 2, '3 cells but 2 columns'],
    ['a,b\n1,"open\n\n', 2, 'a quoted cell never ends'],
    ['a,b\n1,x"y"', 2, 'a quote inside an unquoted cell'],
    ['a,A\n1,2', 1, 'column "a" twice'],
    ['a,,b\n1,2,3', 1, 'empty column name'],
  ])('refuses %j at line %d', (text, line, reason) => {
    let error: unknown;
    try {
      readCsv(text);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CsvFormatError);
    expect(error).toMatchObject({ line, reason });
  });
});

describe('buildDataset', () => {
  const parse = (data: ReturnType<typeof buildDataset>) =>
    Object.fromEntries(
      Object.entries(data.files).map(([file, text]) => [file, readCsv(text)]),
    );

  it('is the same every time', () => {
    const a = buildDataset(1);
    const b = buildDataset(1);
    expect(a.files).toEqual(b.files);
    expect(a.deposits).toEqual(b.deposits);
    expect(a.lenderStaff).toEqual(b.lenderStaff);
  });

  it('keeps the partner bank’s staff member out of the import, for the seed to register at the bank', () => {
    const data = buildDataset(1);
    expect(data.lenderStaff.slice(0, 2)).toEqual(['S-LENDER-001', 'lender']);
    expect(data.people.lender).toEqual(['S-LENDER-001']);
    expect(data.files['people.csv']).not.toContain('S-LENDER-001');
  });

  it.each([1, 5])(
    'at scale %d, is a valid import with every story',
    (scale) => {
      const data = buildDataset(scale);
      const csv = parse(data);
      for (const spec of IMPORT_FILES) {
        const parsed = csv[spec.file];
        if (!parsed) continue;
        expect(parsed.headers.filter((h) => !(h in spec.columns))).toEqual([]);
        expect(
          spec.required.filter((h) => !parsed.headers.includes(h)),
        ).toEqual([]);
        const own = new Set(parsed.rows.map((r) => r.values[spec.idColumn]));
        expect(own.size).toBe(parsed.rows.length);
        for (const r of parsed.rows) {
          for (const col of spec.required) expect(r.values[col]).not.toBe('');
        }
      }

      const people = csv['people.csv'].rows.map((r) => r.values);
      // The stories' sellers and buyers, and the market past's farmers
      // (sellers) and traders (buyers), the same at every size.
      const sellers = people.filter(
        (p) => p.role === 'seller' && p.id.startsWith('S-SELLER-'),
      );
      expect(sellers).toHaveLength(5 * scale);
      expect(people.filter((p) => p.role === 'buyer')).toHaveLength(
        3 * scale + MARKET_TRADERS,
      );
      expect(data.people.farmer).toHaveLength(MARKET_FARMERS);
      expect(data.people.trader).toHaveLength(MARKET_TRADERS);
      for (const id of data.people.farmer) {
        expect(people.find((p) => p.id === id)?.role).toBe('seller');
      }
      expect(people.filter((p) => p.role === 'warehouse')).toHaveLength(2);
      for (const key of ['phone', 'nid']) {
        expect(new Set(people.map((p) => p[key])).size).toBe(people.length);
      }
      for (const p of people) {
        const report = runIdCheck({
          fullName: p.full_name,
          phone: p.phone,
          nid: p.nid,
          dateOfBirth: p.date_of_birth,
          district: p.district,
          address: p.address,
        });
        expect(report.checks.filter((c) => c.result !== 'pass')).toEqual([]);
      }

      // One deposit per seller, every story `scale` times, both warehouses
      // used; each bid by a buyer of its own.
      expect(data.deposits.map((d) => d.sellerId).sort()).toEqual(
        sellers.map((f) => f.id).sort(),
      );
      const bidders = data.deposits.flatMap((d) =>
        d.buyerId ? [d.buyerId] : [],
      );
      expect(bidders).toHaveLength(3 * scale);
      expect(new Set(bidders)).toEqual(new Set(data.people.buyer));
      expect(
        data.deposits.every(
          (d) => !!d.buyerId === !['stored', 'rechecked'].includes(d.story),
        ),
      ).toBe(true);
      const stories = new Map<string, number>();
      for (const d of data.deposits) {
        stories.set(d.story, (stories.get(d.story) ?? 0) + 1);
      }
      expect(stories.size).toBe(5);
      expect([...stories.values()].every((n) => n === scale)).toBe(true);
      expect(new Set(data.deposits.map((d) => d.site))).toEqual(
        new Set([0, 1]),
      );
    },
  );
});

describe('writeCredentials', () => {
  it('writes one-time passwords readable only by the owner, never over another file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wegro-creds-'));
    try {
      const people = [
        {
          id: 'P1',
          role: 'seller',
          fullName: 'Rahim Uddin',
          phone: '+8801711000001',
          temporaryPassword: 'Kp7w-Xq3m-Rt9z',
        },
      ];
      const file = writeCredentials(dir, 'sample-credentials', people);
      expect(file).toMatch(/sample-credentials-\d{4}-.*\.csv$/);
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(readCsv(readFileSync(file, 'utf8')).rows[0].values).toEqual({
        id: 'P1',
        role: 'seller',
        full_name: 'Rahim Uddin',
        phone: '+8801711000001',
        temporary_password: 'Kp7w-Xq3m-Rt9z',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
