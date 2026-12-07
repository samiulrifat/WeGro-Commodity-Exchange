import { Logger } from '@nestjs/common';
import { fakeDataSource, fakeRepo } from '../../../test/support/unit';
import { AlertWriter } from './alert-writer';
import { AlertsService } from './alerts.service';
import { SurveillanceAlert } from './entities/surveillance-alert.entity';
import { SurveillanceHit } from './entities/surveillance-hit.entity';
import { SurveillanceSettingsService } from './surveillance-settings.service';
import { AlertRule, AlertStatus } from './surveillance.enums';
import { TradeWatch } from './trade-watch';

const ID = '00000000-0000-4000-8000-0000000000a1';

describe('AlertWriter', () => {
  it('tells nobody of no alerts, and never throws when telling fails', async () => {
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const writer = {
      withRole: jest.fn(() => Promise.reject(new Error('database went away'))),
      send: jest.fn(),
    };
    const alerts = new AlertWriter(fakeDataSource() as never, writer as never);
    await alerts.tell([]);
    expect(writer.withRole).not.toHaveBeenCalled();
    await expect(alerts.tell([ID])).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      'Notification surveillance.alert failed: database went away',
    );
    writer.withRole.mockImplementationOnce(() => Promise.reject('down'));
    await alerts.tell([ID]);
    expect(error).toHaveBeenLastCalledWith(
      'Notification surveillance.alert failed: down',
    );
    error.mockRestore();
  });

  it('words a pair’s alert without a product', async () => {
    const m = fakeRepo({
      query: jest.fn(() =>
        Promise.resolve([
          { id: ID, rule: AlertRule.PAIR_TRADING, name: null, name_bn: null },
        ]),
      ),
    });
    const writer = {
      withRole: jest.fn(() => Promise.resolve(['auditor-1'])),
      send: jest.fn(() => Promise.resolve(1)),
    };
    await new AlertWriter(fakeDataSource(m) as never, writer as never).tell([
      ID,
    ]);
    expect(writer.send).toHaveBeenCalledWith(
      m,
      ['auditor-1'],
      expect.objectContaining({
        title: 'Surveillance alert: two accounts that keep trading together',
        params: { rule: 'pair-trading', product: null, productBn: null },
      }),
    );
  });
});

describe('TradeWatch', () => {
  it('does nothing when there is no new trade', async () => {
    const m = fakeRepo({
      findOneByOrFail: jest.fn(() =>
        Promise.resolve({ id: 1, lastTradeId: 9 }),
      ),
    });
    const ds = fakeDataSource(m);
    const alerts = { trade: jest.fn(), tell: jest.fn() };
    const watch = new TradeWatch(
      ds as never,
      { current: () => Promise.resolve({}) } as never,
      alerts as never,
    );
    expect(await watch.run()).toBe(0);
    expect(ds.transaction).not.toHaveBeenCalled();
    expect(alerts.tell).toHaveBeenCalledWith([]);
  });
});

describe('AlertsService', () => {
  const row = {
    id: ID,
    rule: AlertRule.PAIR_TRADING,
    subjectKey: 'pair:a:b',
    status: AlertStatus.OPEN,
    productCode: null,
    accountId: 'a',
    otherAccountId: 'b',
    figures: {},
    hits: 1,
    raisedAt: new Date(0),
    lastSeenAt: new Date(0),
    endedAt: null,
    outcome: null,
    note: null,
    closedById: null,
    closedAt: null,
  } satisfies SurveillanceAlert;

  it('names a trade’s product by its code when the catalog lacks it', async () => {
    const service = new AlertsService(
      fakeDataSource() as never,
      fakeRepo({ findOneBy: jest.fn(() => Promise.resolve(row)) }) as never,
      fakeRepo({
        find: jest.fn(() =>
          Promise.resolve([
            {
              tradeId: 3,
              productCode: 'GONE',
              buyerId: 'a',
              sellerId: 'b',
              tradedAt: new Date(0),
              figures: {},
            } satisfies Partial<SurveillanceHit>,
          ]),
        ),
      }) as never,
      fakeRepo() as never,
      { names: () => Promise.resolve(new Map()) } as never,
      { condition: () => null } as never,
    );
    const got = await service.one(ID);
    expect(got.accounts).toEqual([
      { id: 'a', fullName: '' },
      { id: 'b', fullName: '' },
    ]);
    expect(got.trades[0]!.product).toEqual({ code: 'GONE', name: 'GONE' });
  });
});

describe('SurveillanceSettingsService', () => {
  it('reads settings no one has changed yet', async () => {
    const service = new SurveillanceSettingsService(
      fakeDataSource() as never,
      fakeRepo({
        findOneByOrFail: jest.fn(() =>
          Promise.resolve({
            id: 1,
            priceFarEnabled: true,
            priceFarBps: 500,
            priceFarHours: 24,
            pairEnabled: true,
            pairTrades: 5,
            pairDays: 7,
            moveEnabled: true,
            moveBps: 500,
            moveMinutes: 60,
            holdingEnabled: true,
            holdingBps: 5000,
            holdingMinKg: 5000,
            updatedById: null,
            updatedAt: new Date(0),
          }),
        ),
      }) as never,
      fakeRepo() as never,
      { names: () => Promise.resolve(new Map()) } as never,
      { apply: jest.fn() } as never,
    );
    expect(await service.get()).toMatchObject({
      priceFarPercent: '5.00',
      updatedBy: null,
    });
  });
});
