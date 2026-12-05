import { Logger } from '@nestjs/common';
import { fakeClock } from '../../../test/support/unit';
import type { Note } from './notification-writer';
import { NotificationKind } from './notification.enums';
import { ReminderJob } from './reminder.job';

const NOW = new Date('2026-10-14T06:00:00Z');

/**
 * Who is reminded of what, from rows as the database returns them. The
 * queries themselves run against Postgres in the chain suite.
 */
function setup(rows: Partial<Record<string, object[]>>) {
  const sent: Array<{ userId: string; note: Note }> = [];
  const query = jest.fn((sql: string) => {
    const table = Object.keys(rows).find((t) => sql.includes(`FROM ${t}`));
    return Promise.resolve(table ? rows[table] : []);
  });
  const writer = {
    sendMany: jest.fn((_m: unknown, items: typeof sent) => {
      sent.push(...items);
      return Promise.resolve(items.length);
    }),
  };
  const job = new ReminderJob(
    { manager: { query } } as never,
    writer as never,
    fakeClock(NOW) as never,
  );
  const to = (kind: NotificationKind) =>
    sent.filter((s) => s.note.kind === kind).map((s) => s.userId);
  return { job, sent, to, writer };
}

describe('ReminderJob', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('tells whoever holds an expiring receipt, and its warehouse', async () => {
    const receipt = (id: string, over: object) => ({
      id,
      expires_on: '2026-10-20',
      owner_id: 'seller-1',
      operators: ['operator-1'],
      quantity: '500',
      produce_code: 'MAIZE',
      produce: null,
      produce_bn: null,
      ...over,
    });
    const { job, sent } = setup({
      'warehouse_receipts r': [
        receipt('0xaa  ', {}),
        // A buyer's part, at a site with no operator now.
        receipt('0xbb', {
          owner_id: 'buyer-1',
          operators: null,
        }),
      ],
    });
    await job.run();
    const of = (id: string) =>
      sent.filter((s) => s.note.subject?.id === id).map((s) => s.userId);
    expect(of('0xaa')).toEqual(['seller-1', 'operator-1']);
    expect(of('0xbb')).toEqual(['buyer-1']);
    // Without its name in the catalog, the produce is named by its code.
    expect(sent[0].note.key).toBe('receipt:0xaa:expiring:2026-10-20');
  });

  it('runs one sweep at a time, sharing it with whoever asks meanwhile', async () => {
    const { job, writer } = setup({});
    const [a, b] = await Promise.all([job.run(), job.run()]);
    expect(a).toBe(b);
    expect(writer.sendMany).toHaveBeenCalledTimes(1);
    await job.run();
    expect(writer.sendMany).toHaveBeenCalledTimes(2);
  });
});
