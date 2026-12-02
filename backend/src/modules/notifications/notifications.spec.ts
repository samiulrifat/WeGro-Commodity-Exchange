import {
  AccessRegistry__factory,
  CashLedger__factory,
  TradeLedger__factory,
  WarehouseReceipt__factory,
} from '../../blockchain/generated';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { uuidToBytes32 } from '../../blockchain/utils/ids';
import { NotificationRules, RULES } from './notification-rules';
import type { NotificationWriter } from './notification-writer';

const ABIS: Record<string, readonly { type: string; name?: string }[]> = {
  AccessRegistry: AccessRegistry__factory.abi,
  WarehouseReceipt: WarehouseReceipt__factory.abi,
  TradeLedger: TradeLedger__factory.abi,
  CashLedger: CashLedger__factory.abi,
};

describe('notification rules', () => {
  it('listen only for events their contracts really emit', () => {
    const missing = Object.entries(RULES).flatMap(([contract, rules]) =>
      Object.keys(rules ?? {})
        .filter(
          (name) =>
            !ABIS[contract]?.some((x) => x.type === 'event' && x.name === name),
        )
        .map((name) => `${contract}.${name}`),
    );
    expect(missing).toEqual([]);
  });

  it('cover the events behind every queue on the dashboard', () => {
    const has = (contract: string, name: string) =>
      Object.keys(RULES[contract as keyof typeof RULES] ?? {}).includes(name);
    for (const [contract, name] of [
      ['AccessRegistry', 'ParticipantRegistered'],
      ['WarehouseReceipt', 'ReceiptIssued'],
      ['TradeLedger', 'ExternalListingCreated'],
      ['TradeLedger', 'OfferMade'],
      ['TradeLedger', 'OfferApproved'],
      ['TradeLedger', 'BuyerPaymentConfirmed'],
      ['TradeLedger', 'DeliveryConfirmed'],
      ['TradeLedger', 'DealDelivered'],
    ]) {
      expect(`${contract}.${name}: ${has(contract, name)}`).toBe(
        `${contract}.${name}: true`,
      );
    }
  });

  it('tell everyone connected but the person who did it', async () => {
    const SELLER = '22222222-2222-4222-8222-222222222222';
    const BUYER = '33333333-3333-4333-8333-333333333333';
    // The buyer's own key sent the transaction (their delivery confirmation).
    const answers: Array<[RegExp, unknown[]]> = [
      [/FROM users WHERE account/, [{ id: BUYER }]],
      [
        /FROM offers o JOIN listings/,
        [
          {
            buyer_id: BUYER,
            receipt_id: `0x${'ab'.repeat(32)}`,
            seller_id: SELLER,
          },
        ],
      ],
    ];
    const m = {
      query: jest.fn((sql: string) =>
        Promise.resolve(answers.find(([re]) => re.test(sql))?.[1] ?? []),
      ),
    };
    const sent: Array<{ to: string[]; kind: string }> = [];
    const writer = {
      send: jest.fn(
        (_m: unknown, to: Iterable<string>, note: { kind: string }) => {
          sent.push({ to: [...to], kind: note.kind });
          return Promise.resolve(0);
        },
      ),
      withRole: jest.fn(() => Promise.resolve(['accounts'])),
    } as unknown as NotificationWriter;
    const live: Array<(e: ChainEvent, m: unknown) => Promise<void>> = [];
    new NotificationRules(
      {
        onLive: (contract: string, name: string, h: (typeof live)[number]) => {
          if (contract === 'TradeLedger' && name === 'DealDelivered')
            live.push(h);
        },
      } as never,
      writer,
    ).onModuleInit();
    await live[0]!(
      {
        blockNumber: 1,
        logIndex: 0,
        txFrom: '0xbuyer',
        args: { offerId: 9n, amount: 480000n },
      } as unknown as ChainEvent,
      m,
    );
    expect(sent).toEqual([
      { to: [SELLER], kind: 'deal.delivered' },
      { to: ['accounts'], kind: 'seller.payout-due' },
    ]);
  });
  /**
   * Runs one event through its rule against scripted database answers and
   * returns who was told what. The doer is nobody here.
   */
  async function notify(
    contract: string,
    name: string,
    args: Record<string, unknown>,
    answers: Array<[RegExp, unknown[]]> = [],
  ) {
    const m = {
      query: jest.fn((sql: string) =>
        Promise.resolve(answers.find(([re]) => re.test(sql))?.[1] ?? []),
      ),
    };
    const sent: Array<{
      to: string[];
      kind: string;
      title?: string;
      body?: string;
      params?: object;
      subject?: object | null;
    }> = [];
    const writer = {
      send: jest.fn(
        (
          _m: unknown,
          to: Iterable<string | null>,
          note: {
            kind: string;
            title?: string;
            body?: string;
            params?: object;
            subject?: object | null;
          },
        ) => {
          sent.push({
            to: [...to].filter((t): t is string => !!t),
            kind: note.kind,
            title: note.title,
            body: note.body,
            params: note.params,
            subject: note.subject,
          });
          return Promise.resolve(0);
        },
      ),
      withRole: jest.fn(() => Promise.resolve(['admin'])),
    } as unknown as NotificationWriter;
    const handlers = new Map<
      string,
      (e: ChainEvent, m: unknown) => Promise<void>
    >();
    new NotificationRules(
      {
        onLive: (
          c: string,
          n: string,
          h: (e: ChainEvent, m: unknown) => Promise<void>,
        ) => handlers.set(`${c}.${n}`, h),
      } as never,
      writer,
    ).onModuleInit();
    await handlers.get(`${contract}.${name}`)!(
      {
        blockNumber: 1,
        logIndex: 0,
        txFrom: '0xnobody',
        blockTime: new Date('2026-10-14T00:00:00Z'),
        args,
      } as unknown as ChainEvent,
      m,
    );
    return sent;
  }

  describe('who decides an offer', () => {
    const offered = (receiptId: string | null) =>
      notify(
        'TradeLedger',
        'OfferMade',
        { offerId: 4n, listingId: 3n, quantity: 10n, unitPrice: 2500n },
        [
          [
            /FROM listings WHERE id/,
            [{ seller_id: 'seller', receipt_id: receiptId }],
          ],
        ],
      );

    it('is the seller, on a receipt or on their own produce', async () => {
      for (const receiptId of [`0x${'ab'.repeat(32)}`, null]) {
        expect(await offered(receiptId)).toEqual([
          expect.objectContaining({ to: ['seller'], kind: 'offer.made' }),
        ]);
      }
    });
  });

  describe('a paid deal', () => {
    const deal = (receiptId: string | null) =>
      notify('TradeLedger', 'BuyerPaymentConfirmed', { offerId: 9n }, [
        [
          /FROM offers o JOIN listings/,
          [
            {
              buyer_id: 'buyer',
              receipt_id: receiptId,
              seller_id: 'seller',
            },
          ],
        ],
        [/JOIN warehouse_operators w/, [{ operator_id: 'operator' }]],
      ]);

    it("asks the receipt's warehouse to hand over, and tells the seller", async () => {
      expect(
        (await deal(`0x${'ab'.repeat(32)}`)).map((x) => [x.to, x.kind]),
      ).toEqual([
        [['buyer'], 'deal.paid'],
        [['operator'], 'deal.deliver'],
        [['seller'], 'deal.buyer-paid'],
      ]);
    });

    it('asks an outside seller to hand over, with WeGro arranging it', async () => {
      expect((await deal(null)).map((x) => [x.to, x.kind])).toEqual([
        [['buyer'], 'deal.paid'],
        [['seller'], 'deal.deliver'],
        [['admin'], 'deal.arrange-handover'],
      ]);
    });
  });

  describe('a quality inspector', () => {
    const site = uuidToBytes32('11111111-1111-4111-8111-111111111111');
    const inspector = uuidToBytes32('22222222-2222-4222-8222-222222222222');
    const told = (assigned: boolean, named = true) =>
      notify(
        'WarehouseReceipt',
        'InspectorAssigned',
        { inspectorId: inspector, siteId: site, assigned },
        named ? [[/FROM warehouse_sites/, [{ name: 'Hub' }]]] : [],
      );

    it('is told of a site to cover, and of being taken off one', async () => {
      const [on] = await told(true);
      expect(on).toMatchObject({
        kind: 'site.inspection-assigned',
        title: 'You now inspect at Hub',
        params: { site: 'Hub' },
        subject: { type: 'site', id: '11111111-1111-4111-8111-111111111111' },
      });
      expect(on!.to).toEqual(['22222222-2222-4222-8222-222222222222']);
      const [off] = await told(false);
      expect(off).toMatchObject({
        kind: 'site.inspection-ended',
        title: 'You no longer inspect at Hub',
        subject: null,
      });
    });

    it('still hears of a site gone from the database', async () => {
      const [on] = await told(true, false);
      expect(on).toMatchObject({
        title: 'You now inspect at a warehouse site',
        params: { site: null },
      });
    });
  });

  describe('a listing that opens', () => {
    const listing = (status: string): [RegExp, unknown[]] => [
      /FROM listings/,
      [
        {
          status,
          seller_id: 'seller',
          produce_code: 'MAIZE',
          available: '500',
          asking_unit_price: '2500',
        },
      ],
    ];
    const wanting: [RegExp, unknown[]] = [
      /FROM buyer_requests/,
      [{ buyer_id: 'buyer-1' }, { buyer_id: 'buyer-2' }],
    ];

    it('tells the buyers whose open requests it can fill, when created open', async () => {
      const sent = await notify(
        'TradeLedger',
        'ListingCreated',
        { listingId: 9n },
        [listing('open'), wanting],
      );
      expect(sent.map((x) => [x.to, x.kind])).toEqual([
        [['buyer-1', 'buyer-2'], 'request.listing-added'],
      ]);
      expect(sent[0].params).toMatchObject({
        listingId: '9',
        quantity: '500',
        askingUnitPrice: '25.00',
      });
    });

    it('tells nobody while it waits for an admin, or when no request fits', async () => {
      expect(
        await notify('TradeLedger', 'ListingCreated', { listingId: 9n }, [
          listing('pending'),
          wanting,
        ]),
      ).toEqual([]);
      expect(
        await notify('TradeLedger', 'ListingCreated', { listingId: 9n }, [
          listing('open'),
        ]),
      ).toEqual([]);
    });

    it('tells them on approval, beside the seller', async () => {
      const sent = await notify(
        'TradeLedger',
        'ListingApproved',
        { listingId: 9n },
        [listing('open'), wanting],
      );
      expect(sent.map((x) => x.kind)).toEqual([
        'listing.approved',
        'request.listing-added',
      ]);
    });
  });

  it('names a crop it cannot read by nothing rather than failing', async () => {
    const sent = await notify('WarehouseReceipt', 'ReceiptIssued', {
      receiptId: `0x${'ab'.repeat(32)}`,
      owner: uuidToBytes32('44444444-4444-4444-8444-444444444444'),
      produceCode: 'not-a-code',
      quantity: 500n,
    });
    expect(sent[0].body).toBe('500  in storage');
  });

  it('sends nothing for an owner id it cannot read', async () => {
    const sent = await notify('WarehouseReceipt', 'ReceiptIssued', {
      receiptId: `0x${'cd'.repeat(32)}`,
      owner: '0x12',
      produceCode: 'not-a-code',
      quantity: 500n,
    });
    expect(sent.map((x) => x.to)).toEqual([[]]);
  });
});
