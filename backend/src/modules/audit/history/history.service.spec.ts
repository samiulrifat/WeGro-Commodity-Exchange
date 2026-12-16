import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { encodeBytes32String } from 'ethers';
import { codeToBytes32, uuidToBytes32 } from '../../../blockchain/utils/ids';
import { fakeRepo, matchesWhere, Role } from '../../../../test/support/unit';
import { readableArgs } from './event-format';
import { HistoryService } from './history.service';

const SITE = randomUUID();
const BUYER = randomUUID();
const ORDER = randomUUID();
const OPERATOR = '0x' + '0f'.repeat(20);
const CURRENT_KEY = '0x' + '11'.repeat(20);
const OLD_KEY = '0x' + '22'.repeat(20);
const STRANGER = '0x' + '33'.repeat(20);

const event = (over: Record<string, unknown>) => ({
  block_number: '10',
  log_index: 0,
  block_time: new Date('2026-10-01T00:00:00Z'),
  tx_hash: '0xabc   ', // char(66) padding from the database
  tx_from: CURRENT_KEY,
  contract: 'OrderBook',
  event_name: 'OrderPlaced',
  args: {
    orderId: uuidToBytes32(ORDER),
    owner: uuidToBytes32(BUYER),
    price: '240000',
  },
  ...over,
});

describe('HistoryService', () => {
  const build = (rows: object[]) => {
    const query = jest.fn((sql: string, params: unknown[] = []) => {
      if (sql.includes('COUNT(*)'))
        return Promise.resolve([{ total: String(rows.length) }]);
      if (sql.includes('CROSS JOIN LATERAL')) {
        // Keys since replaced: only what the users table no longer has.
        const asked = params[0] as string[];
        return Promise.resolve(
          asked.includes(OLD_KEY)
            ? [
                {
                  address: OLD_KEY,
                  participant: uuidToBytes32(BUYER),
                  role: 'buyer',
                },
              ]
            : [],
        );
      }
      return Promise.resolve(rows);
    });
    const users = fakeRepo({
      find: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          [{ id: BUYER, account: CURRENT_KEY, role: Role.BUYER }].filter((u) =>
            matchesWhere(u, where),
          ),
        ),
      ),
    });
    const service = new HistoryService(
      { query } as never,
      users as never,
      { operatorAddress: () => OPERATOR } as never,
      {
        names: jest.fn((ids: string[]) =>
          Promise.resolve(
            new Map(ids.map((id) => [id, `name-${id.slice(0, 4)}`])),
          ),
        ),
      } as never,
    );
    return { service, query, users };
  };

  it('finds every event naming the record, across the contracts its type lists', async () => {
    const { service, query } = build([event({})]);
    const receipt = '0x' + 'AB'.repeat(32);
    const value = receipt.toLowerCase();
    await service.history('receipt', receipt, {
      limit: 20,
      skip: 0,
    } as never);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain(
      'WHERE (contract = $2 AND args @> $1::jsonb) OR (contract = $4 AND args @> $3::jsonb)',
    );
    expect(sql).toContain('OR (contract = $6 AND args @> $5::jsonb)');
    // Loans against it, and loans settled with its crop.
    expect(sql).toContain('OR (contract = $8 AND args @> $7::jsonb)');
    expect(sql).toContain('OR (contract = $10 AND args @> $9::jsonb)');
    expect(sql).toContain('ORDER BY block_number ASC, log_index ASC');
    expect(params).toEqual([
      JSON.stringify({ receiptId: value }),
      'WarehouseReceipt',
      JSON.stringify({ parentId: value }),
      'WarehouseReceipt',
      JSON.stringify({ childId: value }),
      'WarehouseReceipt',
      JSON.stringify({ receiptId: value }),
      'LoanBook',
      JSON.stringify({ takenReceiptId: value }),
      'LoanBook',
    ]);
  });

  it('turns each id kind into its ledger form, and 404s an id that cannot be one', async () => {
    const { service, query } = build([]);
    await service.history('order', ORDER.toUpperCase(), {
      limit: 5,
      skip: 0,
    } as never);
    expect(query.mock.calls[0][1]).toEqual([
      JSON.stringify({ orderId: uuidToBytes32(ORDER) }),
      'OrderBook',
      JSON.stringify({ bidId: uuidToBytes32(ORDER) }),
      'OrderBook',
      JSON.stringify({ askId: uuidToBytes32(ORDER) }),
      'OrderBook',
    ]);
    await service.history('warehouse-site', SITE.toUpperCase(), {
      limit: 5,
      skip: 0,
    } as never);
    expect(query.mock.calls[2][1]).toEqual([
      JSON.stringify({ siteId: uuidToBytes32(SITE) }),
      'WarehouseReceipt',
      JSON.stringify({ siteId: uuidToBytes32(SITE) }),
      'ProductRegistry',
    ]);
    // A product by its catalog code.
    await service.history('product', 'MAIZE-BOG', {
      limit: 5,
      skip: 0,
    } as never);
    expect(query.mock.calls[4][1]).toEqual([
      JSON.stringify({ productId: codeToBytes32('MAIZE-BOG').toLowerCase() }),
      'ProductRegistry',
      JSON.stringify({ productId: codeToBytes32('MAIZE-BOG').toLowerCase() }),
      'WarehouseReceipt',
    ]);
    await expect(
      service.history('product', 'not a code', {
        limit: 5,
        skip: 0,
      } as never),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.history('warehouse-site', 'nope', {
        limit: 5,
        skip: 0,
      } as never),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.history('receipt', '0x12', { limit: 5, skip: 0 } as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('names the sender by their current key, or by a key they had before', async () => {
    const { service } = build([
      event({}),
      event({ tx_from: OLD_KEY, log_index: 1 }),
    ]);
    const page = await service.history('order', ORDER, {
      limit: 20,
      skip: 0,
    } as never);
    const [now, before] = page.items;
    expect(now.actor).toEqual({
      kind: 'participant',
      address: CURRENT_KEY,
      id: BUYER,
      name: `name-${BUYER.slice(0, 4)}`,
      role: Role.BUYER,
    });
    expect(before.actor).toMatchObject({ kind: 'participant', id: BUYER });
    expect(now.txHash).toBe('0xabc');
  });

  it('calls the operator’s expiries the system, and leaves unknown senders unnamed', async () => {
    const { service } = build([
      event({ tx_from: OPERATOR, event_name: 'OrderExpired' }),
      event({ tx_from: STRANGER }),
      event({ tx_from: null }),
    ]);
    const page = await service.history('order', ORDER, {
      limit: 20,
      skip: 0,
    } as never);
    expect(page.items.map((e) => e.actor)).toEqual([
      { kind: 'system', address: OPERATOR, name: 'System' },
      { kind: 'unknown', address: STRANGER },
      { kind: 'unknown', address: null },
    ]);
  });

  it('shows the people an event names, with readable arguments', async () => {
    const { service } = build([event({})]);
    const [entry] = (
      await service.history('order', ORDER, {
        limit: 20,
        skip: 0,
      } as never)
    ).items;
    expect(entry.parties).toEqual({
      [BUYER]: `name-${BUYER.slice(0, 4)}`,
    });
    expect(entry.details).toMatchObject({
      orderId: ORDER,
      owner: BUYER,
      price: '2400.00',
    });
    expect(entry.title).toEqual(expect.any(String));
  });

  it('looks up past keys only for addresses the users table does not know', async () => {
    const { service, query } = build([event({})]);
    await service.history('order', ORDER, {
      limit: 20,
      skip: 0,
    } as never);
    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes('CROSS JOIN LATERAL'),
      ),
    ).toBe(false);
  });
  it('opens only the records an event really names', async () => {
    const { service } = build([
      event({
        contract: 'WarehouseReceipt',
        event_name: 'SiteUpdated',
        // Not an id this platform made: named nowhere.
        args: { siteId: `0x${'1'.repeat(64)}` },
      }),
      event({
        contract: 'WarehouseReceipt',
        event_name: 'SiteUpdated',
        args: { siteId: uuidToBytes32(SITE) },
      }),
      event({
        contract: 'WarehouseReceipt',
        event_name: 'SiteUpdated',
        // Not text: no id at all.
        args: { siteId: 7 },
      }),
    ]);
    const [stray, site, number] = (
      await service.activity({ limit: 20, skip: 0 } as never)
    ).items;
    expect(stray.records).toEqual([]);
    expect(site.records).toEqual([{ type: 'warehouse-site', id: SITE }]);
    expect(number.records).toEqual([]);
  });

  it('opens a product by its code, and never bytes that are not one', async () => {
    const { service } = build(
      [
        codeToBytes32('MAIZE-BOG'),
        // Lower case and a space: words, but not a product code.
        encodeBytes32String('not a code'),
        // No closing zero byte: not text at all.
        `0x${'41'.repeat(32)}`,
      ].map((productId) =>
        event({
          contract: 'ProductRegistry',
          event_name: 'ProductRegistered',
          args: { productId },
        }),
      ),
    );
    const records = (
      await service.activity({ limit: 20, skip: 0 } as never)
    ).items.map((e) => e.records);
    expect(records).toEqual([[{ type: 'product', id: 'MAIZE-BOG' }], [], []]);
  });

  it('opens a receipt by its hash id, lower-cased, and never the empty one', async () => {
    const receipt = `0x${'AB'.repeat(32)}`;
    const { service } = build([
      event({
        contract: 'WarehouseReceipt',
        event_name: 'PartTransferred',
        args: { parentId: receipt, childId: `0x${'0'.repeat(64)}` },
      }),
    ]);
    const [entry] = (await service.activity({ limit: 20, skip: 0 } as never))
      .items;
    expect(entry.records).toEqual([
      { type: 'receipt', id: receipt.toLowerCase() },
    ]);
  });

  it('reads short texts the ledger keeps as words, and leaves hashes as they are', () => {
    const hash = `0x${'ab'.repeat(32)}`;
    expect(
      readableArgs('WarehouseReceipt', {
        bagMark: codeToBytes32('BAG-12'),
        detailsHash: hash,
      }),
    ).toEqual({ bagMark: 'BAG-12', detailsHash: hash });
  });
});
