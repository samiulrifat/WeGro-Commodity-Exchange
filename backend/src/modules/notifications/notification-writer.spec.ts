import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { WEGRO_LENDER_ID } from '../lenders/entities/lender.entity';
import { NotificationCategory, NotificationKind } from './notification.enums';
import { type Note, NotificationWriter } from './notification-writer';

describe('NotificationWriter', () => {
  const SONALI = randomUUID();
  const note: Note = {
    category: NotificationCategory.OUTCOME,
    kind: NotificationKind.RELEASE_CLOSED,
    title: 'Collected',
    params: {},
    key: 'release.closed:r1',
  };

  /**
   * A database whose lenders are `lenders`, with the people who act for
   * each in `people`; it records who the INSERT addresses.
   */
  function db(
    lenders: string[],
    people: Array<{ lender_id: string; id: string }> = [],
  ) {
    const addressed: string[][] = [];
    const queries: string[] = [];
    const m = {
      query: jest.fn((sql: string, params: unknown[]) => {
        queries.push(sql);
        if (sql.startsWith('SELECT id FROM lenders')) {
          const ids = params[0] as string[];
          return Promise.resolve(
            lenders.filter((l) => ids.includes(l)).map((id) => ({ id })),
          );
        }
        if (sql.includes('JOIN users u')) return Promise.resolve(people);
        addressed.push(params[0] as string[]);
        return Promise.resolve((params[0] as string[]).map(() => 1));
      }),
    } as unknown as EntityManager;
    return { m, addressed, queries };
  }

  it('writes to people as they are, asking nothing more when no lender is among them', async () => {
    const { m, addressed, queries } = db([WEGRO_LENDER_ID]);
    const writer = new NotificationWriter();
    await expect(writer.send(m, ['a', 'a', null, 'b'], note)).resolves.toBe(2);
    expect(addressed).toEqual([['a', 'b']]);
    expect(queries.some((q) => q.includes('JOIN users u'))).toBe(false);
    // Nobody to write to: nothing asked at all.
    await expect(writer.send(m, [null, undefined], note)).resolves.toBe(0);
    expect(addressed).toHaveLength(1);
  });

  it('sends a lender’s note to the people acting for it', async () => {
    const { m, addressed } = db(
      [WEGRO_LENDER_ID, SONALI],
      [
        { lender_id: WEGRO_LENDER_ID, id: 'admin1' },
        { lender_id: WEGRO_LENDER_ID, id: 'admin2' },
        { lender_id: SONALI, id: 'rupa' },
      ],
    );
    const writer = new NotificationWriter();
    await expect(
      writer.send(m, [WEGRO_LENDER_ID, SONALI, 'seller'], note),
    ).resolves.toBe(4);
    expect(addressed).toEqual([['admin1', 'admin2', 'rupa', 'seller']]);
  });

  it('writes nothing for a lender nobody acts for yet', async () => {
    const { m, addressed } = db([SONALI]);
    await expect(
      new NotificationWriter().send(m, [SONALI], note),
    ).resolves.toBe(0);
    expect(addressed).toEqual([]);
  });
});
