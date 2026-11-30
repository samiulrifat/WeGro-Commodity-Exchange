import { getMetadataArgsStorage } from 'typeorm';
import { AuditLog } from '../modules/audit/entities/audit-log.entity';
import { ListingDetails } from '../modules/trade/entities/listing-details.entity';

/**
 * Columns whose default is an SQL expression: what the database fills in
 * when a row leaves them out. The migration holds the same defaults; this
 * keeps the entities saying so.
 */
describe('column defaults', () => {
  const defaults = (target: object) =>
    Object.fromEntries(
      getMetadataArgsStorage()
        .columns.filter(
          (c) => c.target === target && typeof c.options.default === 'function',
        )
        .map((c) => [c.propertyName, (c.options.default as () => string)()]),
    );

  it('stamps the time a row is written', () => {
    expect(defaults(AuditLog)).toMatchObject({ at: 'now()' });
    expect(defaults(ListingDetails)).toMatchObject({ createdAt: 'now()' });
  });

  it('starts objects empty, never null', () => {
    expect(defaults(AuditLog)).toEqual({ at: 'now()', params: "'{}'" });
  });
});
