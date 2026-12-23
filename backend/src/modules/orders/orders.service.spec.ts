import {
  actor,
  fakeClock,
  fakeQueryBuilder,
  fakeRepo,
  fakeTx,
  revert,
  ChainState,
  ParticipantStatus,
  Role,
} from '../../../test/support/unit';
import { uuidToBytes32 } from '../../blockchain/utils/ids';
import { WEGRO_LENDER_ID } from '../lenders/entities/lender.entity';
import { ReceiptStatus } from '../warehouse/warehouse.enums';
import { OrderSide, OrderStatus } from './orders.enums';
import { OrdersService } from './orders.service';

const NOW = new Date('2026-12-03T06:00:00Z'); // 2026-12-03 in Dhaka
const RECEIPT = `0x${'ab'.repeat(32)}`;

/** The service over fakes: a verified buyer and seller, an active product, ৳1,00,000 available. */
function setup(
  over: {
    roles?: Role[];
    receipt?: Record<string, unknown> | null;
    paused?: (method: string) => boolean;
    fails?: (method: string) => boolean;
  } = {},
) {
  const me = actor(Role.BUYER);
  const rows = new Map<string, Record<string, unknown>>();
  const orders = fakeRepo({
    insert: jest.fn((row: Record<string, unknown>) => {
      rows.set(String(row.id), { ...row });
      return Promise.resolve({});
    }),
    delete: jest.fn((where: { id: string }) => {
      rows.delete(where.id);
      return Promise.resolve({ affected: 1 });
    }),
    // Once sent, the ledger's events have opened it.
    findOneBy: jest.fn((where: { id: string }) => {
      const row = rows.get(where.id);
      return Promise.resolve(
        row ? { ...row, status: OrderStatus.OPEN, placedAt: NOW } : null,
      );
    }),
    createQueryBuilder: jest.fn(() => fakeQueryBuilder().qb),
    query: jest.fn(() => Promise.resolve([{ hint: null, held: null }])),
  });
  const product = {
    code: 'MAIZE',
    name: 'Maize',
    nameBn: 'ভুট্টা',
    priceUnitCode: 'KG',
    priceUnitSize: 1,
    tickPoisha: 10,
    priceLimitBps: 1000,
    status: 'active',
    chainState: 'registered',
  };
  const market = {
    product: jest.fn(() => Promise.resolve(product)),
    checkPrice: jest.fn(() => Promise.resolve()),
    unitOf: () => ({
      priceUnit: 'KG',
      priceUnitSymbol: 'kg',
      priceUnitSymbolBn: 'কেজি',
      priceUnitSize: 1,
    }),
  };
  const users = fakeRepo({
    findOneBy: jest.fn(() =>
      Promise.resolve({
        id: me.id,
        role: over.roles?.[0] ?? Role.BUYER,
        extraRoles: over.roles?.slice(1) ?? [],
        status: ParticipantStatus.VERIFIED,
        chainState: ChainState.CONFIRMED,
      }),
    ),
  });
  const receipts = fakeRepo({
    findOneBy: jest.fn(() =>
      Promise.resolve(
        over.receipt === undefined
          ? {
              id: RECEIPT,
              ownerId: me.id,
              status: ReceiptStatus.ISSUED,
              purpose: 'for_sale',
              quantity: 5000,
              unitKg: 100,
              expiresOn: '2027-05-31',
              productCode: 'MAIZE',
            }
          : over.receipt && {
              id: RECEIPT,
              ownerId: me.id,
              purpose: 'for_sale',
              ...over.receipt,
            },
      ),
    ),
  });
  const paused = over.paused ?? (() => false);
  const tx = fakeTx((call) => {
    if (over.fails?.(call.method)) throw new Error('node went away');
    return paused(call.method)
      ? [
          {
            contract: 'OrderBook',
            name: 'MatchingPaused',
            args: { orderId: call.args[0] as string },
            logIndex: 0,
          },
        ]
      : [];
  });
  const applier = { apply: jest.fn(() => Promise.resolve()) };
  const service = new OrdersService(
    orders as never,
    fakeRepo() as never,
    fakeRepo({ findBy: jest.fn(() => Promise.resolve([product])) }) as never,
    users as never,
    receipts as never,
    market as never,
    fakeClock(NOW) as never,
    { names: jest.fn(() => Promise.resolve(new Map())) } as never,
    { condition: jest.fn(() => null) } as never,
    tx.tx as never,
    applier as never,
  );
  return { service, me, rows, orders, tx, applier, market };
}

const bid = {
  productCode: 'MAIZE',
  quantity: 1000,
  price: '30',
  endsOn: '2026-12-10',
};
const ask = {
  receiptId: RECEIPT,
  quantity: 1000,
  minQuantity: 100,
  price: '30',
  endsOn: '2026-12-10',
};

describe('OrdersService', () => {
  it('drops an order the ledger refuses, and keeps one whose fate is unknown', async () => {
    const { service, me, rows, tx } = setup();
    tx.fail(revert('OutsidePriceLimit'));
    await expect(service.placeBid(me, bid)).rejects.toMatchObject({
      response: { code: 'OutsidePriceLimit' },
    });
    expect(rows.size).toBe(0);
    // Not a refusal (the node went away): the ledger may have it.
    tx.fail(new Error('timeout'));
    await expect(service.placeBid(me, bid)).rejects.toThrow('timeout');
    expect(rows.size).toBe(1);
  });

  it('sends a bid ending at the end of its last day, Dhaka time', async () => {
    const { service, me, tx } = setup();
    const placed = await service.placeBid(me, bid);
    expect(tx.methods()).toEqual(['placeBid']);
    const [id, product, quantity, price, expiresAt, hint] = tx.sent[0]!.args;
    expect(id).toBe(uuidToBytes32(placed.id));
    expect(product).toMatch(/^0x4d41495a45/); // "MAIZE"
    expect([quantity, price, hint]).toEqual([1000, 3000n, 0n]);
    // The end of 10 December in Dhaka: 18:00 UTC that day.
    expect(expiresAt).toBe(Date.parse('2026-12-10T18:00:00Z') / 1000);
    expect(placed).toMatchObject({
      endsOn: '2026-12-10',
      status: 'open',
      side: 'bid',
    });
  });

  it('carries on matching a few times, then leaves the rest to the job', async () => {
    const always = setup({ paused: () => true });
    await always.service.placeBid(always.me, bid);
    expect(always.tx.methods()).toEqual([
      'placeBid',
      ...Array(5).fill('matchMore'),
    ]);
    // Each round signed by the platform, not the trader.
    expect(always.tx.sent[1]!.signer).toBe(0);

    // A round that fails is left to the job; the order stands.
    const failing = setup({
      paused: () => true,
      fails: (m) => m === 'matchMore',
    });
    const placed = await failing.service.placeBid(failing.me, bid);
    expect(placed.status).toBe('open');
    expect(failing.applier.apply).toHaveBeenCalledTimes(1);
  });

  it('clears an order’s pause once matching it more finishes', async () => {
    const { service, orders } = setup();
    await service.matchMore('5e8f0c1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e');
    expect(orders.update).toHaveBeenCalledWith(
      { id: '5e8f0c1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e' },
      { needsMatching: false },
    );
  });

  it('refuses an order on a product that takes none now', async () => {
    const s = setup();
    s.market.product.mockResolvedValueOnce({
      ...(await s.market.product()),
      status: 'paused',
    });
    await expect(s.service.placeBid(s.me, bid)).rejects.toMatchObject({
      response: { code: 'ORDER_PRODUCT_PAUSED' },
    });
  });

  it('refuses a bid from someone who is not a verified buyer', async () => {
    const seller = setup({ roles: [Role.SELLER] });
    await expect(seller.service.placeBid(seller.me, bid)).rejects.toMatchObject(
      {
        response: { code: 'ORDER_NOT_A_BUYER' },
      },
    );
    const staff = setup({ roles: [Role.WAREHOUSE] });
    await expect(staff.service.placeAsk(staff.me, ask)).rejects.toMatchObject({
      response: { code: 'NOT_A_TRADER' },
    });
  });

  it('sells only an issued receipt within its term, ending no later than its last day', async () => {
    const collected = setup({ receipt: { status: ReceiptStatus.COLLECTED } });
    await expect(
      collected.service.placeAsk(collected.me, ask),
    ).rejects.toMatchObject({
      response: {
        code: 'RECEIPT_NOT_ISSUED',
        details: { status: 'collected' },
      },
    });
    const pledged = setup({
      receipt: { status: ReceiptStatus.ISSUED, purpose: 'new_loan' },
    });
    await expect(
      pledged.service.placeAsk(pledged.me, ask),
    ).rejects.toMatchObject({
      response: {
        code: 'RECEIPT_NOT_FOR_SALE',
        details: { purpose: 'new_loan' },
      },
    });
    const expired = setup({
      receipt: {
        status: ReceiptStatus.ISSUED,
        expiresOn: '2026-12-02',
        quantity: 1000,
      },
    });
    await expect(
      expired.service.placeAsk(expired.me, ask),
    ).rejects.toMatchObject({
      response: { code: 'RECEIPT_EXPIRED' },
    });
    const soon = setup({
      receipt: {
        status: ReceiptStatus.ISSUED,
        expiresOn: '2026-12-05',
        quantity: 1000,
        unitKg: 100,
        productCode: 'MAIZE',
      },
    });
    await expect(soon.service.placeAsk(soon.me, ask)).rejects.toMatchObject({
      response: {
        code: 'ORDER_END_INVALID',
        details: { earliest: '2026-12-03', latest: '2026-12-05' },
      },
    });
    const placed = await soon.service.placeAsk(soon.me, {
      ...ask,
      endsOn: '2026-12-05',
    });
    expect(placed).toMatchObject({ side: OrderSide.ASK, receiptId: RECEIPT });
  });

  it('sells only whole units of the receipt, the least to one buyer too', async () => {
    const s = setup({
      receipt: {
        status: ReceiptStatus.ISSUED,
        quantity: 700,
        unitKg: 70,
        expiresOn: '2027-05-31',
        productCode: 'MAIZE',
      },
    });
    const refused = {
      response: { code: 'QUANTITY_NOT_WHOLE_UNITS', details: { unit: 70 } },
    };
    await expect(
      s.service.placeAsk(s.me, { ...ask, quantity: 650, minQuantity: 70 }),
    ).rejects.toMatchObject(refused);
    await expect(
      s.service.placeAsk(s.me, { ...ask, quantity: 700, minQuantity: 100 }),
    ).rejects.toMatchObject(refused);
  });

  it('lets who acts for a lender sell its crop, the order the lender’s', async () => {
    const wegros = {
      status: ReceiptStatus.ISSUED,
      ownerId: WEGRO_LENDER_ID,
      quantity: 400,
      unitKg: 100,
      expiresOn: '2027-05-31',
      productCode: 'MAIZE',
    };
    const s = setup({ receipt: wegros });
    // An admin is no trader, but acts for WeGro.
    const admin = actor(Role.ADMIN);
    const placed = await s.service.placeAsk(admin, { ...ask, quantity: 400 });
    expect(placed).toMatchObject({ side: OrderSide.ASK, receiptId: RECEIPT });
    expect([...s.rows.values()][0]).toMatchObject({
      participantId: WEGRO_LENDER_ID,
    });
    // Sent from the admin's own key.
    expect(s.tx.sent[0]).toMatchObject({
      method: 'placeAsk',
      signer: admin.keyIndex,
    });
    // Accounts acts for no lender, and is no trader either.
    await expect(
      setup({ receipt: wegros, roles: [Role.ACCOUNTS] }).service.placeAsk(
        actor(Role.ACCOUNTS),
        ask,
      ),
    ).rejects.toMatchObject({ response: { code: 'NOT_A_TRADER' } });
    // A trader finds no such receipt of theirs.
    const t = setup({ receipt: wegros });
    await expect(t.service.placeAsk(t.me, ask)).rejects.toMatchObject({
      response: { code: 'RECEIPT_NOT_FOUND' },
    });
  });

  it('lets who acts for a lender cancel its order, and nobody else', async () => {
    const s = setup({
      receipt: {
        status: ReceiptStatus.ISSUED,
        ownerId: WEGRO_LENDER_ID,
        quantity: 400,
        unitKg: 100,
        expiresOn: '2027-05-31',
        productCode: 'MAIZE',
      },
    });
    const admin = actor(Role.ADMIN);
    const { id } = await s.service.placeAsk(admin, { ...ask, quantity: 400 });
    await expect(
      s.service.cancel(actor(Role.ACCOUNTS), id),
    ).rejects.toMatchObject({ response: { code: 'ORDER_NOT_FOUND' } });
    await s.service.cancel(admin, id);
    expect(s.tx.methods().at(-1)).toBe('cancelOrder');
  });

  it('finds no trade of someone else’s', async () => {
    const { service, me } = setup();
    await expect(service.trade(me, 7)).rejects.toMatchObject({
      response: { code: 'TRADE_NOT_FOUND' },
    });
  });
});
