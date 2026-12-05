import { actor, fakeClock, Role } from '../../../test/support/unit';
import { queuesFor } from './dashboard-queues';
import { DashboardService } from './dashboard.service';

const NOW = new Date('2026-10-14T06:00:00Z'); // 14 Oct, Dhaka

/** Answers each query by what it selects; counts how often each kind ran. */
function database() {
  const ran: Record<string, number> = {};
  const count = (k: string) => (ran[k] = (ran[k] ?? 0) + 1);
  const query = jest.fn((sql: string) => {
    if (sql.includes('AS traded,')) {
      count('figures');
      return Promise.resolve([
        { traded: '250050', fees: '10000', paid_out: '125000', stored: '7' },
      ]);
    }
    if (sql.includes('GROUP BY r.role'))
      return Promise.resolve([{ role: 'farmer', n: '10' }]);
    if (sql.includes('traded_at >='))
      return Promise.resolve([{ m: '2026-10', v: '10000000' }]);
    if (sql.includes('issued_at >='))
      return Promise.resolve([{ m: '2026-04', v: '3' }]);
    if (sql.includes('decided_at >=')) return Promise.resolve([]);
    if (sql.includes('LIMIT 5')) {
      return Promise.resolve([
        {
          id: 'w-12  ',
          title: 'Withdrawal',
          detail: null,
          person_id: 'u1',
          since: NOW,
          params: { amount: '480000', note: null },
        },
      ]);
    }
    if (/SELECT COUNT\(\*\)/i.test(sql) && !sql.includes('AS m')) {
      count('queue');
      return Promise.resolve([{ n: '2' }]);
    }
    return Promise.resolve([]);
  });
  return { dataSource: { query }, ran };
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
    expect(d.trends.traded.slice(-2)).toEqual(['0.00', '100000.00']);
    expect(d.trends.paidOut.every((v) => v === '0.00')).toBe(true);
    expect(d.trends.receiptsIssued[5]).toBe(3); // April 2026
    expect(d.figures).toEqual({
      traded: '2500.50',
      feesEarned: '100.00',
      paidOut: '1250.00',
      receiptsStored: 7,
      participants: { farmer: 10 },
    });
  });

  it('shows each role only its own queues', async () => {
    const { service } = build();
    const d = await service.dashboard(actor(Role.ACCOUNTS));
    expect(d.queues.map((q) => q.key)).toEqual(
      queuesFor(Role.ACCOUNTS).map((q) => q.key),
    );
    expect(d.queues.every((q) => q.count === 2)).toBe(true);
    const everything = await service.dashboard(actor(Role.AUDITOR));
    expect(everything.queues.length).toBeGreaterThan(d.queues.length);
  });

  it('shows each waiting item with its person, and its money in taka', async () => {
    const d = await build().service.dashboard(actor(Role.ACCOUNTS));
    expect(d.queues[0].oldest[0]).toEqual({
      id: 'w-12',
      title: 'Withdrawal',
      detail: null,
      params: { amount: '4800.00', note: null },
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
