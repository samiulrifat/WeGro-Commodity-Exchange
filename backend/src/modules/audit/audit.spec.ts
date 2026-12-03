import { EventEmitter } from 'node:events';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AccessRegistry__factory,
  CashLedger__factory,
  OrderBook__factory,
  ProductRegistry__factory,
  TradeLedger__factory,
  WarehouseReceipt__factory,
} from '../../blockchain/generated';
import { codeToBytes32, uuidToBytes32 } from '../../blockchain/utils/ids';
import { AuditAction, Roles } from '../auth/decorators';
import { RolesGuard } from '../auth/guards';
import { ChainState } from '../users/entities/user.entity';
import { CHAIN_ROLE, ParticipantStatus, Role } from '../users/roles';
import type { AuditLog } from './entities/audit-log.entity';
import { hasTitle, readableArgs } from './history/event-format';
import { HISTORY_TYPES } from './history/history-types';
import { AuditLogMiddleware } from './log/audit-log.middleware';
import { AuditLogService } from './log/audit-log.service';

const ABIS = {
  AccessRegistry: AccessRegistry__factory.abi,
  WarehouseReceipt: WarehouseReceipt__factory.abi,
  TradeLedger: TradeLedger__factory.abi,
  ProductRegistry: ProductRegistry__factory.abi,
  CashLedger: CashLedger__factory.abi,
  OrderBook: OrderBook__factory.abi,
} as const;

type AbiItem = {
  type: string;
  name?: string;
  inputs?: readonly { name: string }[];
};
const events = (abi: readonly AbiItem[]) =>
  abi.filter((x) => x.type === 'event');

describe('history against the contracts', () => {
  it('has a plain-language title for every ledger event', () => {
    const untitled = Object.values(ABIS)
      .flatMap((abi) => events(abi as readonly AbiItem[]))
      .map((e) => e.name!)
      .filter((name) => !hasTitle(name));
    expect(untitled).toEqual([]);
  });

  it('looks each record up only by argument names its contracts really emit', () => {
    for (const [type, def] of Object.entries(HISTORY_TYPES)) {
      for (const source of def.sources) {
        const abis = [ABIS[source.contract]];
        const names = new Set(
          abis.flatMap((abi) =>
            events(abi as readonly AbiItem[]).flatMap((e) =>
              (e.inputs ?? []).map((i) => i.name),
            ),
          ),
        );
        for (const key of source.keys) {
          expect({ type, key, emitted: names.has(key) }).toEqual({
            type,
            key,
            emitted: true,
          });
        }
      }
    }
  });
});

describe('readable event arguments', () => {
  const SITE = '7d3f2c1a-0b4e-4f6a-9c8d-1e2f3a4b5c6d';

  it('shows money, times, codes and ids the way people read them', () => {
    expect(
      readableArgs('WarehouseReceipt', {
        siteId: uuidToBytes32(SITE),
        askingUnitPrice: '1000000',
        expiresAt: '1800000000',
        detailsHash: `0x${'ab'.repeat(32)}`,
      }),
    ).toEqual({
      siteId: SITE,
      askingUnitPrice: '10000.00',
      expiresAt: '2027-01-15T08:00:00.000Z',
      detailsHash: `0x${'ab'.repeat(32)}`,
    });
  });

  it('names roles, statuses, codes and empty ids', () => {
    expect(
      readableArgs('AccessRegistry', {
        role: CHAIN_ROLE[Role.SELLER],
        newStatus: '2',
      }),
    ).toEqual({ role: 'seller', newStatus: 'verified' });
    expect(
      readableArgs('TradeLedger', {
        receiptId: `0x${'0'.repeat(64)}`,
        produceCode: codeToBytes32('MAIZE'),
      }),
    ).toEqual({ receiptId: null, produceCode: 'MAIZE' });
  });

  it("names an order's side and why it stopped, and shows trade money in taka", () => {
    expect(
      readableArgs('OrderBook', {
        side: '1',
        reason: '0',
        total: '2950000',
        buyerFee: '25000',
        fromAvailable: '0',
      }),
    ).toEqual({
      side: 'ask',
      reason: 'short_of_money',
      total: '29500.00',
      buyerFee: '250.00',
      fromAvailable: '0.00',
    });
    expect(readableArgs('OrderBook', { side: '0', reason: '1' })).toEqual({
      side: 'bid',
      reason: 'owner_not_verified',
    });
    // An unknown value stays as it is; elsewhere the names mean nothing.
    expect(readableArgs('OrderBook', { reason: '7' })).toEqual({ reason: '7' });
    expect(readableArgs('TradeLedger', { side: '1' })).toEqual({ side: '1' });
  });
});

describe('auditors only read', () => {
  const guard = new RolesGuard(new Reflector());
  const auditor = {
    id: 'a',
    role: Role.AUDITOR,
    status: ParticipantStatus.VERIFIED,
    chainState: ChainState.CONFIRMED,
    keyIndex: 1,
    mustChangePassword: false,
  };
  const context = (method: string, handler: () => void) =>
    ({
      getHandler: () => handler,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => ({ method, user: auditor }) }),
    }) as unknown as ExecutionContext;
  const route = (...decorators: MethodDecorator[]) => {
    class C {
      handler(): void {}
    }
    for (const d of decorators)
      d(
        C.prototype,
        'handler',
        Object.getOwnPropertyDescriptor(C.prototype, 'handler')!,
      );
    return Object.getOwnPropertyDescriptor(C.prototype, 'handler')!
      .value as () => void;
  };

  it('refuses an auditor any write, even where the role is listed', () => {
    const listed = route(Roles(Role.ADMIN, Role.AUDITOR));
    expect(guard.canActivate(context('GET', listed))).toBe(true);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(() => guard.canActivate(context(method, listed))).toThrow(
        'Auditors have read-only access',
      );
    }
  });

  it('allows the writes marked as audit actions', () => {
    const sweep = route(Roles(Role.AUDITOR), AuditAction());
    expect(guard.canActivate(context('POST', sweep))).toBe(true);
  });
});

describe('write-request log', () => {
  const request = (method = 'POST') =>
    Object.assign(new EventEmitter(), {
      method,
      path: '/api/projects/7/publish',
      route: { path: '/api/projects/:id/publish' },
      params: { id: '7' },
      id: 'req-1',
      user: { id: 'u-1', role: 'admin' },
    });
  const response = (statusCode = 201) =>
    Object.assign(new EventEmitter(), { statusCode, writableFinished: false });

  const setup = () => {
    const recorded: Array<Omit<AuditLog, 'id' | 'at'>> = [];
    const audit = {
      record: (entry: Omit<AuditLog, 'id' | 'at'>) => recorded.push(entry),
    } as unknown as AuditLogService;
    const middleware = new AuditLogMiddleware(audit);
    const run = (req = request(), res = response()) => {
      const next = jest.fn();
      middleware.use(req as never, res as never, next);
      expect(next).toHaveBeenCalledTimes(1);
      return res;
    };
    return { recorded, run };
  };

  it('logs a finished write once, with route, ids, status and outcome', () => {
    const { recorded, run } = setup();
    const res = run(request(), response(403));
    res.emit('finish');
    res.writableFinished = true;
    res.emit('close');
    expect(recorded).toEqual([
      expect.objectContaining({
        actorId: 'u-1',
        role: 'admin',
        method: 'POST',
        route: '/api/projects/:id/publish',
        params: { id: '7' },
        statusCode: 403,
        outcome: 'failed',
        requestId: 'req-1',
      }),
    ]);
  });

  it('logs a write the client abandoned as aborted (499)', () => {
    const { recorded, run } = setup();
    run().emit('close');
    expect(recorded).toEqual([
      expect.objectContaining({ statusCode: 499, outcome: 'aborted' }),
    ]);
  });

  it('leaves reads out', () => {
    const { recorded, run } = setup();
    const res = run(request('GET'));
    res.emit('finish');
    expect(recorded).toEqual([]);
  });

  it('waits at shutdown for every entry still being saved', async () => {
    let finish!: () => void;
    const insert = jest.fn(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const service = new AuditLogService({ insert } as never, {} as never);
    service.record({} as never, 'POST /x');
    let closed = false;
    const shutdown = service.onApplicationShutdown().then(() => {
      closed = true;
    });
    await Promise.resolve();
    expect(closed).toBe(false);
    finish();
    await shutdown;
    expect(closed).toBe(true);
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it('logs a failed save instead of throwing', async () => {
    const service = new AuditLogService(
      { insert: () => Promise.reject(new Error('db down')) } as never,
      {} as never,
    );
    const error = jest
      .spyOn(
        (service as unknown as { logger: { error: () => void } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);
    service.record({} as never, 'POST /x [req-1]');
    await service.onApplicationShutdown();
    expect(error).toHaveBeenCalledWith(
      'Could not log POST /x [req-1]: db down',
    );
  });
});
