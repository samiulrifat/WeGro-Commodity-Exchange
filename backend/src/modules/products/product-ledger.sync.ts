import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToCode } from '../../blockchain/utils/ids';

/**
 * Keeps products in step with ProductRegistry. Each version of the terms is
 * written once (keyed by product and version); a product moves to the
 * latest version only, so a replayed older event cannot take it back.
 */
@Injectable()
export class ProductLedgerSync implements OnModuleInit {
  constructor(private readonly handlers: EventHandlerRegistry) {}

  onModuleInit(): void {
    this.handlers.on('ProductRegistry', 'ProductTermsSet', (e, m) =>
      this.apply(e, m),
    );
    this.handlers.onReset(async (m) => {
      await m.query('DELETE FROM "product_versions"');
      await m.query(
        `UPDATE "products" SET "chain_state" = 'submitted', "version" = 0`,
      );
    });
  }

  async apply(event: ChainEvent, m: EntityManager): Promise<void> {
    const a = event.args;
    const code = bytes32ToCode(String(a.productId));
    const version = Number(a.version);
    await m.query(
      `INSERT INTO "product_versions" ("product_code", "version", "lot_size", "price_unit_size",
         "tick_poisha", "price_limit_bps", "active", "details_hash", "set_at", "chain_event_block", "chain_event_log")
       SELECT $1::varchar, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
        WHERE EXISTS (SELECT 1 FROM "products" WHERE "code" = $1::varchar)
       ON CONFLICT ("product_code", "version") DO NOTHING`,
      [
        code,
        version,
        String(a.lotSize),
        String(a.priceUnitSize),
        String(a.tick),
        Number(a.priceLimitBps),
        Boolean(a.active),
        String(a.detailsHash),
        event.blockTime ?? new Date(),
        event.blockNumber,
        event.logIndex,
      ],
    );
    await m.query(
      `UPDATE "products" SET "chain_state" = 'registered', "version" = $2
        WHERE "code" = $1 AND "version" < $2`,
      [code, version],
    );
  }
}
