import { DataSource } from 'typeorm';

const importer = { validate: jest.fn(), apply: jest.fn() };
jest.mock('../import/importer', () => ({ Importer: jest.fn(() => importer) }));

import { ContractsRegistry } from '../../blockchain/contracts.registry';
import { Seeder } from './seeder';

/**
 * The sample data goes through the real importer; if its own rows are
 * wrong, the seeder stops and says which. The stories run end to end in
 * data.chain-spec.ts.
 */
describe('Seeder', () => {
  const build = (alreadyLoaded = false) =>
    new Seeder(
      {
        get: (token: unknown) =>
          token === DataSource
            ? {
                getRepository: () => ({
                  existsBy: () => Promise.resolve(alreadyLoaded),
                }),
              }
            : undefined,
      } as never,
      { scale: 1, log: () => undefined },
    );
  beforeEach(() => jest.clearAllMocks());

  it('runs once per database', async () => {
    await expect(build(true).run()).rejects.toThrow(
      'Sample data is already loaded; reset first (npm run data:reset)',
    );
    expect(importer.validate).not.toHaveBeenCalled();
  });

  it('stops on the first problems in its own rows, naming them', async () => {
    importer.validate.mockResolvedValueOnce([
      { file: 'people.csv', line: 2, id: 'S-P1', message: 'phone is missing' },
    ]);
    await expect(build().run()).rejects.toThrow(
      'Sample data failed validation: people.csv:2 phone is missing',
    );
  });

  it('stops when rows fail to import, naming them', async () => {
    importer.validate.mockResolvedValueOnce([]);
    importer.apply.mockResolvedValueOnce({
      outcomes: [
        { id: 'S-P1', result: 'imported', message: '' },
        { id: 'S-P2', result: 'failed', message: 'ledger refused' },
      ],
      credentials: [],
    });
    await expect(build().run()).rejects.toThrow(
      'Import failed: S-P2: ledger refused',
    );
  });
});

/**
 * The market past's quieter turns, which a real run rarely takes: nothing to
 * sell, every trader short of money, nothing to collect or take out, and a
 * clock already past the time asked for.
 */
describe('Seeder, the market past', () => {
  const query = jest.fn();
  const send = jest.fn();
  const getBlock = jest.fn();
  const seeder = new Seeder(
    {
      get: (token: unknown) =>
        token === DataSource
          ? { query }
          : token === ContractsRegistry
            ? { provider: { getBlock, send } }
            : undefined,
    } as never,
    { scale: 1, log: () => undefined },
  );
  // Its private steps, as the history step calls them.
  const steps = seeder as unknown as {
    ids: Map<string, string>;
    lastBlock: number;
    holding(...a: unknown[]): Promise<unknown>;
    collect(...a: unknown[]): Promise<void>;
    moveTo(ms: number): Promise<void>;
  };
  beforeEach(() => {
    jest.clearAllMocks();
    steps.ids = new Map([
      ['T1', 'u1'],
      ['T2', 'u2'],
    ]);
  });

  it('has nothing to sell when no one holds 100 kg of the product', async () => {
    query.mockResolvedValueOnce([]);
    expect(await steps.holding('MAIZE-BOG', 300, ['u1'], () => 0)).toBeNull();
  });

  it('collects nothing when no trader holds 300 kg, asking each in turn', async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await steps.collect({ people: {} }, ['T1', 'T2'], 1);
    // The second trader's turn first, then the first's.
    expect(query.mock.calls.map((c) => (c[1] as string[])[0])).toEqual([
      'u2',
      'u1',
    ]);
  });

  it('leaves a clock already past the time alone', async () => {
    steps.lastBlock = 0;
    getBlock.mockResolvedValueOnce({ timestamp: 2_000 });
    await steps.moveTo(1_000_000);
    expect(send).not.toHaveBeenCalled();
    expect(steps.lastBlock).toBe(2_000);
  });
});
