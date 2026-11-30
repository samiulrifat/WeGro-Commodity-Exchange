import { actor, fakeClock, Role } from '../../../test/support/unit';
import { queuesFor } from './dashboard-queues';
import { DashboardService } from './dashboard.service';

const NOW = new Date('2026-10-14T06:00:00Z'); // 14 Oct, Dhaka

/** Answers each query by what it selects; counts how often each kind ran. */
function database() {
  const ran: Record<string, number> = {};
  const params: unknown[][] = [];
  const count = (k: string) => (ran[k] = (ran[k] ?? 0) + 1);
  const query = jest.fn((sql: string, p: unknown[] = []) => {
    params.push(p);
    if (sql.includes('AS sales,')) {
      count('figures');
      return Promise.resolve([
        { sales: '250050', fees: '10000', payouts: '125000', stored: '7' },
      ]);
    }
    if (sql.includes('GROUP BY r.role'))
      return Promise.resolve([{ role: 'farmer', n: '10' }]);
    if (
      sql.includes("month('delivered_at')") ||
      sql.includes('delivered_at >=')
    )
      return Promise.resolve([{ m: '2026-10', v: '10000000' }]);
    if (sql.includes('issued_at >='))
      return Promise.resolve([{ m: '2026-04', v: '3' }]);
    if (sql.includes('seller_paid_at >=')) return Promise.resolve([]);
    if (sql.includes('LIMIT 5')) {
      return Promise.resolve([
        {
          id: '12  ',
          title: 'Deal #12',
          detail: null,
          person_id: 'u1',
          since: NOW,
          params: { id: 12, amount: '480000' },
        },
      ]);
    }
    if (/SELECT COUNT\(\*\)/i.test(sql) && !sql.includes('AS m')) {
      count('queue');
      return Promise.resolve([{ n: '2' }]);
    }
    return Promise.resolve([]);
  });
  return { dataSource: { query }, ran, params };
}

describe('DashboardService', () => {
  const build = (clock = fakeClock(NOW)) => {
    const db = database();
    const people = {
      names: jest.fn((ids: string[]) =>
        Promise.resolve(new Map(ids.map((id) => [id, `name-${id}`]))),
      ),
    };
    const service = new DashboardService(
      db.dataSource as never,
      people as never,
      clock as never,
    );
    return { service, people, clock, ...db };
  };

  it('fills the 12-month trends with zeros where nothing happened', async () => {
    const d = await build().service.dashboard(actor(Role.ADMIN));
    expect(d.trends.months[0]).toBe('2025-11');
    expect(d.trends.months[11]).toBe('2026-10');
    expect(d.trends.salesDelivered.slice(-2)).toEqual(['0.00', '100000.00']);
    expect(d.trends.sellerPayouts.every((v) => v === '0.00')).toBe(true);
    expect(d.trends.receiptsIssued[5]).toBe(3); // April 2026
    expect(d.figures).toEqual({
      salesDelivered: '2500.50',
      feesEarned: '100.00',
      sellerPayouts: '1250.00',
      receiptsStored: 7,
      participants: { farmer: 10 },
    });
  });

  it('shows each role only its own queues, and passes the ledger time where a queue needs it', async () => {
    const { service, params } = build();
    const d = await service.dashboard(actor(Role.ACCOUNTS));
    expect(d.queues.map((q) => q.key)).toEqual(
      queuesFor(Role.ACCOUNTS).map((q) => q.key),
    );
    expect(d.queues.every((q) => q.count === 2)).toBe(true);
    expect(params.some((p) => p[0] === NOW)).toBe(true);
    const everything = await service.dashboard(actor(Role.AUDITOR));
    expect(everything.queues.length).toBeGreaterThan(d.queues.length);
  });

  it('shows each waiting item with its person, and its money in taka', async () => {
    const d = await build().service.dashboard(actor(Role.ACCOUNTS));
    expect(d.queues[0].oldest[0]).toEqual({
      id: '12',
      title: 'Deal #12',
      detail: null,
      params: { id: 12, amount: '4800.00' },
      person: { id: 'u1', name: 'name-u1' },
      since: NOW,
    });
  });

  it('computes figures once for requests arriving together, then reuses them for a minute', async () => {
    const clock = fakeClock(NOW);
    const { service, ran } = build(clock);
    await Promise.all([
      service.dashboard(actor(Role.ADMIN)),
      service.dashboard(actor(Role.ADMIN)),
      service.dashboard(actor(Role.ADMIN)),
    ]);
    expect(ran.figures).toBe(1);
    clock.now.mockResolvedValue(new Date(NOW.getTime() + 59_000));
    const later = await service.dashboard(actor(Role.ADMIN));
    expect(ran.figures).toBe(1);
    expect(later.figuresAsOf).toEqual(NOW);
    clock.now.mockResolvedValue(new Date(NOW.getTime() + 61_000));
    await service.dashboard(actor(Role.ADMIN));
    expect(ran.figures).toBe(2);
  });

  it('looks every name on the page up in one call', async () => {
    const { service, people } = build();
    await service.dashboard(actor(Role.ADMIN));
    expect(people.names).toHaveBeenCalledTimes(1);
    expect(people.names.mock.calls[0][0]).toContain('u1');
  });
});
