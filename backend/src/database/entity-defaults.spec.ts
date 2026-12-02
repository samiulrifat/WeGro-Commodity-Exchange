import { getMetadataArgsStorage } from 'typeorm';
import { AuditLog } from '../modules/audit/entities/audit-log.entity';
import { Product } from '../modules/products/entities/product.entity';
import { ListingDetails } from '../modules/trade/entities/listing-details.entity';
import { ReceiptRecheck } from '../modules/warehouse/entities/receipt-recheck.entity';
import { WarehouseReceipt } from '../modules/warehouse/entities/warehouse-receipt.entity';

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

  it('starts objects and lists empty, never null', () => {
    expect(defaults(AuditLog)).toEqual({ at: 'now()', params: "'{}'" });
    expect(defaults(Product)).toEqual({ qualityLimits: "'[]'" });
    expect(defaults(WarehouseReceipt)).toEqual({
      readings: "'[]'",
      placements: "'[]'",
    });
    expect(defaults(ReceiptRecheck)).toEqual({ readings: "'[]'" });
  });
});
