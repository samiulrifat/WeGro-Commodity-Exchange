import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ContractName } from '../../blockchain/contracts.registry';
import type { ChainEvent } from '../../blockchain/indexer/chain-event.entity';
import { EventHandlerRegistry } from '../../blockchain/indexer/event-handler.registry';
import { bytes32ToCode, bytes32ToUuid } from '../../blockchain/utils/ids';
import { poishaToTaka } from '../../blockchain/utils/money';
import { ROLE_BY_CHAIN_ID, Role, STAFF_ROLES } from '../users/roles';
import { type Note, NotificationWriter } from './notification-writer';
import { NotificationCategory, NotificationKind } from './notification.enums';

const { ACTION, OUTCOME } = NotificationCategory;

type Rule = (e: ChainEvent, m: EntityManager, ctx: Context) => Promise<unknown>;

/** What every rule needs: the writer, lookups, and a per-event dedupe key. */
class Context {
  constructor(
    private readonly writer: NotificationWriter,
    private readonly m: EntityManager,
    private readonly e: ChainEvent,
  ) {}

  private doerId: Promise<string | null> | null = null;

  /** Occasion key: this event, this kind of notice. */
  key(kind: string): string {
    return `ev:${this.e.blockNumber}:${this.e.logIndex}:${kind}`;
  }

  /** Whose transaction this was (by the sending key); they did it, so they are not told. */
  doer(): Promise<string | null> {
    this.doerId ??= this.e.txFrom
      ? this.one<{ id: string }>('SELECT id FROM users WHERE account = $1', [
          this.e.txFrom,
        ]).then((r) => r?.id ?? null)
      : Promise.resolve(null);
    return this.doerId;
  }

  /**
   * To everyone listed except the doer; `toDoer` when the key that sent it
   * acted for someone else (a holder's confirmation sent at the gate).
   */
  async send(
    to: Iterable<string | null | undefined>,
    note: Omit<Note, 'key'>,
    toDoer = false,
  ) {
    const doer = toDoer ? null : await this.doer();
    return this.writer.send(
      this.m,
      [...to].filter((id) => id !== doer),
      { ...note, key: this.key(note.kind) },
    );
  }

  role(roles: readonly Role[], except: Array<string | null> = []) {
    return this.writer.withRole(this.m, roles, except);
  }

  async one<T>(sql: string, params: unknown[]): Promise<T | undefined> {
    const rows: T[] = await this.m.query(sql, params);
    return rows[0];
  }

  many<T>(sql: string, params: unknown[]): Promise<T[]> {
    return this.m.query(sql, params);
  }

  /** A catalog entry's English and Bengali names, for wording in either language. */
  async named(table: 'produce_types' | 'input_types', code: string) {
    const row = await this.one<{ name: string; name_bn: string }>(
      `SELECT name, name_bn FROM ${table} WHERE code = $1`,
      [code],
    );
    return row
      ? { name: row.name, nameBn: row.name_bn }
      : { name: code, nameBn: null };
  }

  /** A collection with its receipt's product, its site and who works there. */
  async release(id: string | null) {
    const r = await this.one<{
      holder_id: string;
      site_id: string;
      site: string;
      quantity: number;
      product: string | null;
      product_bn: string | null;
      dispute_reason: string | null;
      resolution_reason: string | null;
    }>(
      `SELECT r.holder_id, r.site_id, s.name AS site, r.quantity, p.name AS product,
              p.name_bn AS product_bn, r.dispute_reason, r.resolution_reason
         FROM releases r JOIN warehouse_sites s ON s.id = r.site_id
         LEFT JOIN warehouse_receipts w ON w.id = r.receipt_id
         LEFT JOIN products p ON p.code = w.product_code
        WHERE r.id = $1`,
      [id],
    );
    if (!r) return undefined;
    const operators = await this.many<{ operator_id: string }>(
      'SELECT operator_id FROM warehouse_operators WHERE site_id = $1',
      [r.site_id],
    );
    return { ...r, operators: operators.map((o) => o.operator_id) };
  }

  /** An order with its product's names, as the read model has it after the transaction. */
  order(id: string | null) {
    return this.one<{
      status: string;
      quantity: number;
      remaining: number;
      product: string;
      product_bn: string | null;
    }>(
      `SELECT o.status, o.quantity, o.remaining, p.name AS product, p.name_bn AS product_bn
         FROM orders o JOIN products p ON p.code = o.product_code WHERE o.id = $1`,
      [id],
    );
  }
}

const uuid = (v: unknown): string | null => {
  try {
    return typeof v === 'string' ? bytes32ToUuid(v) : null;
  } catch {
    return null;
  }
};
const code = (v: unknown) => {
  try {
    return bytes32ToCode(String(v));
  } catch {
    return '';
  }
};
const taka = (v: unknown) => poishaToTaka(BigInt(String(v)));
/** A ledger time as ISO, for params: the app shows it in Bangladesh time. */
const isoTime = (seconds: unknown) =>
  new Date(Number(seconds) * 1000).toISOString();

/**
 * Turns ledger events into notifications: "action" for whoever must act
 * next, "outcome" for the people a record belongs to. Runs only for
 * transactions this backend sends, after they commit (never on replay).
 */
@Injectable()
export class NotificationRules implements OnModuleInit {
  constructor(
    private readonly handlers: EventHandlerRegistry,
    private readonly writer: NotificationWriter,
  ) {}

  onModuleInit(): void {
    for (const [contract, events] of Object.entries(RULES) as Array<
      [ContractName, Record<string, Rule>]
    >) {
      for (const [name, rule] of Object.entries(events)) {
        this.handlers.onLive(contract, name, async (e, m) => {
          await rule(e, m, new Context(this.writer, m, e));
        });
      }
    }
  }
}

export const RULES: Partial<Record<ContractName, Record<string, Rule>>> = {
  AccessRegistry: {
    ParticipantRegistered: async (e, _m, x) => {
      const role = ROLE_BY_CHAIN_ID.get(String(e.args.role));
      if (!role) return;
      const id = uuid(e.args.participantId);
      // The super admin verifies staff; admins verify everyone else.
      const verifiers = STAFF_ROLES.has(role)
        ? [Role.SUPER_ADMIN]
        : [Role.ADMIN];
      await x.send(await x.role(verifiers), {
        category: ACTION,
        kind: NotificationKind.PARTICIPANT_REGISTERED,
        title: `New ${role.replace('_', ' ')} registration awaiting verification`,
        params: { role },
        subject: id ? { type: 'participant', id } : null,
      });
    },
    ParticipantStatusChanged: async (e, _m, x) => {
      const id = uuid(e.args.participantId);
      const status = Number(e.args.newStatus);
      if (status !== 2 && status !== 3) return;
      // Rejected after being verified: access revoked, not a registration turned down.
      const revoked = status === 3 && Number(e.args.previousStatus) === 2;
      await x.send([id], {
        category: OUTCOME,
        kind:
          status === 2
            ? NotificationKind.PARTICIPANT_VERIFIED
            : revoked
              ? NotificationKind.PARTICIPANT_ACCESS_REVOKED
              : NotificationKind.PARTICIPANT_REJECTED,
        title:
          status === 2
            ? 'Your account is verified'
            : revoked
              ? 'Your access to WeGro has been revoked'
              : 'Your registration was not accepted',
        params: {},
        subject: id ? { type: 'participant', id } : null,
      });
    },
  },

  WarehouseReceipt: {
    IntakeRecorded: async (e, _m, x) => {
      const site = uuid(e.args.siteId);
      const product = code(e.args.productId);
      const p = await x.one<{ name: string; name_bn: string }>(
        'SELECT name, name_bn FROM products WHERE code = $1',
        [product],
      );
      const params = {
        quantity: String(e.args.quantity),
        product: p?.name ?? product,
        productBn: p?.name_bn ?? null,
      };
      const subject = { type: 'receipt', id: String(e.args.receiptId) };
      const inspectors = await x.many<{ inspector_id: string }>(
        'SELECT inspector_id FROM warehouse_inspectors WHERE site_id = $1 AND assigned',
        [site],
      );
      await x.send(
        inspectors.map((i) => i.inspector_id),
        {
          category: ACTION,
          kind: NotificationKind.INTAKE_AWAITING_INSPECTION,
          title: `An intake of ${params.quantity} ${params.product} awaits your inspection`,
          params,
          subject,
        },
      );
      await x.send([uuid(e.args.owner)], {
        category: OUTCOME,
        kind: NotificationKind.INTAKE_RECORDED,
        title: 'Your deposit was recorded and awaits inspection',
        params,
        subject,
      });
    },
    IntakeConfirmed: async (e, _m, x) => {
      const r = await x.one<{ issued_by_id: string | null }>(
        'SELECT issued_by_id FROM warehouse_receipts WHERE id = $1',
        [String(e.args.receiptId)],
      );
      await x.send([r?.issued_by_id], {
        category: OUTCOME,
        kind: NotificationKind.INTAKE_CONFIRMED,
        title: 'An intake you recorded was confirmed',
        params: {},
        subject: { type: 'receipt', id: String(e.args.receiptId) },
      });
    },
    IntakeRejected: async (e, _m, x) => {
      const r = await x.one<{
        issued_by_id: string | null;
        owner_id: string | null;
      }>(
        'SELECT issued_by_id, owner_id FROM warehouse_receipts WHERE id = $1',
        [String(e.args.receiptId)],
      );
      await x.send([r?.issued_by_id, r?.owner_id], {
        category: OUTCOME,
        kind: NotificationKind.INTAKE_REJECTED,
        title: 'An intake was rejected by the inspector',
        params: {},
        subject: { type: 'receipt', id: String(e.args.receiptId) },
      });
    },
    ReceiptIssued: async (e, _m, x) => {
      const owner = uuid(e.args.owner);
      const produce = await x.named('produce_types', code(e.args.produceCode));
      await x.send([owner], {
        category: OUTCOME,
        kind: NotificationKind.RECEIPT_ISSUED,
        title: 'Warehouse receipt issued',
        body: `${String(e.args.quantity)} ${code(e.args.produceCode)} in storage`,
        params: {
          quantity: String(e.args.quantity),
          produce: produce.name,
          produceBn: produce.nameBn,
        },
        subject: { type: 'receipt', id: String(e.args.receiptId) },
      });
    },
    PartTransferred: async (e, _m, x) => {
      const r = await x.one<{
        product: string | null;
        product_bn: string | null;
      }>(
        `SELECT p.name AS product, p.name_bn AS product_bn
           FROM warehouse_receipts r LEFT JOIN products p ON p.code = r.product_code
          WHERE r.id = $1`,
        [String(e.args.childId)],
      );
      await x.send([uuid(e.args.to)], {
        category: OUTCOME,
        kind: NotificationKind.RECEIPT_RECEIVED,
        title: `You now hold ${String(e.args.quantity)} kg on a warehouse receipt`,
        params: {
          quantity: String(e.args.quantity),
          product: r?.product ?? null,
          productBn: r?.product_bn ?? null,
        },
        subject: { type: 'receipt', id: String(e.args.childId) },
      });
    },
    RecheckRecorded: async (e, _m, x) => {
      const inspectors = await x.many<{ inspector_id: string }>(
        `SELECT i.inspector_id FROM warehouse_inspectors i
           JOIN warehouse_receipts r ON r.site_id = i.site_id
          WHERE r.id = $1 AND i.assigned`,
        [String(e.args.receiptId)],
      );
      await x.send(
        inspectors.map((i) => i.inspector_id),
        {
          category: ACTION,
          kind: NotificationKind.RECHECK_AWAITING_INSPECTION,
          title: 'A re-check awaits your confirmation',
          params: { newExpiresOn: isoTime(e.args.newExpiresAt) },
          subject: { type: 'receipt', id: String(e.args.receiptId) },
        },
      );
    },
    ExpiryExtended: async (e, m, x) => {
      await receiptOutcome(
        NotificationKind.RECEIPT_EXTENDED,
        'Storage of your receipt was extended',
      )(e, m, x);
      const c = await x.one<{ checked_by_id: string }>(
        'SELECT checked_by_id FROM receipt_rechecks WHERE recheck_hash = $1',
        [String(e.args.recheckHash)],
      );
      await x.send([c?.checked_by_id], {
        category: OUTCOME,
        kind: NotificationKind.RECHECK_CONFIRMED,
        title: 'A re-check you recorded was confirmed',
        params: {},
        subject: { type: 'receipt', id: String(e.args.receiptId) },
      });
    },
    RecheckRejected: async (e, _m, x) => {
      const r = await x.one<{ owner_id: string; checked_by_id: string | null }>(
        `SELECT r.owner_id,
                (SELECT c.checked_by_id FROM receipt_rechecks c
                  WHERE c.receipt_id = r.id ORDER BY c.created_at DESC LIMIT 1) AS checked_by_id
           FROM warehouse_receipts r WHERE r.id = $1`,
        [String(e.args.receiptId)],
      );
      await x.send([r?.checked_by_id, r?.owner_id], {
        category: OUTCOME,
        kind: NotificationKind.RECHECK_REJECTED,
        title: 'A re-check was rejected: the storage term was not extended',
        params: {},
        subject: { type: 'receipt', id: String(e.args.receiptId) },
      });
    },
    ReleaseRequested: async (e, _m, x) => {
      const id = uuid(e.args.releaseId);
      const r = await x.release(id);
      if (!r) return;
      await x.send(r.operators, {
        category: ACTION,
        kind: NotificationKind.RELEASE_REQUESTED,
        title: `${String(e.args.quantity)} kg of ${r.product ?? 'crop'} to hand over at ${r.site}`,
        params: { ...releaseParams(r), quantity: String(e.args.quantity) },
        subject: { type: 'release', id: id! },
      });
    },
    ReleaseDisputed: async (e, _m, x) => {
      const id = uuid(e.args.releaseId);
      const r = await x.release(id);
      if (!r) return;
      const params = { ...releaseParams(r), reason: r.dispute_reason };
      const subject = { type: 'release', id: id! };
      await x.send(await x.role([Role.ADMIN]), {
        category: ACTION,
        kind: NotificationKind.RELEASE_DISPUTED,
        title: `A collection at ${r.site} is disputed and awaits an admin`,
        body: r.dispute_reason ?? undefined,
        params,
        subject,
      });
      // The other side of the gate hears of it too.
      const byHolder = uuid(e.args.raisedBy) === r.holder_id;
      await x.send(byHolder ? r.operators : [r.holder_id], {
        category: OUTCOME,
        kind: NotificationKind.RELEASE_DISPUTED,
        title: `A collection at ${r.site} is disputed and awaits an admin`,
        body: r.dispute_reason ?? undefined,
        params,
        subject,
      });
    },
    ReleaseClosed: async (e, _m, x) => {
      const id = uuid(e.args.releaseId);
      const r = await x.release(id);
      if (!r) return;
      if (uuid(e.args.by) !== r.holder_id) {
        return settled(x, r, id!, String(e.args.quantity));
      }
      // At the gate the holder's own key confirms it, for the operator: the
      // holder is still told.
      await x.send(
        [r.holder_id],
        {
          category: OUTCOME,
          kind: NotificationKind.RELEASE_CLOSED,
          title: `${String(e.args.quantity)} kg of ${r.product ?? 'crop'} were collected from ${r.site}`,
          params: { ...releaseParams(r), quantity: String(e.args.quantity) },
          subject: { type: 'release', id: id! },
        },
        true,
      );
    },
    ReleaseCancelled: async (e, _m, x) => {
      const id = uuid(e.args.releaseId);
      const r = await x.release(id);
      if (!r) return;
      if (uuid(e.args.by) !== r.holder_id) return settled(x, r, id!, '0');
      await x.send(r.operators, {
        category: OUTCOME,
        kind: NotificationKind.RELEASE_CANCELLED,
        title: `A collection at ${r.site} was taken back by the holder`,
        params: releaseParams(r),
        subject: { type: 'release', id: id! },
      });
    },
    OperatorAssigned: async (e, _m, x) => {
      const site = uuid(e.args.siteId);
      if (!site) return; // taken off a site: their access ends with it
      const s = await x.one<{ name: string }>(
        'SELECT name FROM warehouse_sites WHERE id = $1',
        [site],
      );
      await x.send([uuid(e.args.operatorId)], {
        category: OUTCOME,
        kind: NotificationKind.SITE_ASSIGNED,
        title: `You were placed at ${s?.name ?? 'a warehouse site'}`,
        params: { site: s?.name ?? null },
        subject: { type: 'site', id: site },
      });
    },
    InspectorAssigned: async (e, _m, x) => {
      const site = uuid(e.args.siteId);
      const s = await x.one<{ name: string }>(
        'SELECT name FROM warehouse_sites WHERE id = $1',
        [site],
      );
      const name = s?.name ?? 'a warehouse site';
      const assigned = Boolean(e.args.assigned);
      await x.send([uuid(e.args.inspectorId)], {
        category: OUTCOME,
        kind: assigned
          ? NotificationKind.SITE_INSPECTION_ASSIGNED
          : NotificationKind.SITE_INSPECTION_ENDED,
        title: assigned
          ? `You now inspect at ${name}`
          : `You no longer inspect at ${name}`,
        params: { site: s?.name ?? null },
        // Off a site, they can no longer open it.
        subject: assigned && site ? { type: 'site', id: site } : null,
      });
    },
  },

  CashLedger: {
    WithdrawalRequested: async (e, _m, x) => {
      await x.send(await x.role([Role.ACCOUNTS]), {
        category: ACTION,
        kind: NotificationKind.WITHDRAWAL_REQUESTED,
        title: `A withdrawal of ৳${taka(e.args.amount)} waits to be paid`,
        params: { amount: taka(e.args.amount) },
        subject: { type: 'withdrawal', id: uuid(e.args.withdrawalId) ?? '' },
      });
    },
    WithdrawalCancelled: async (e, _m, x) => {
      await x.send(await x.role([Role.ACCOUNTS]), {
        category: OUTCOME,
        kind: NotificationKind.WITHDRAWAL_CANCELLED,
        title: `A withdrawal of ৳${taka(e.args.amount)} was taken back by the trader`,
        params: { amount: taka(e.args.amount) },
        subject: { type: 'withdrawal', id: uuid(e.args.withdrawalId) ?? '' },
      });
    },
    PayoutRecorded: async (e, _m, x) => {
      const w = await x.one<{ amount: string }>(
        'SELECT amount FROM withdrawals WHERE id = $1',
        [uuid(e.args.withdrawalId)],
      );
      await x.send(await x.role([Role.ACCOUNTS], [uuid(e.args.paidBy)]), {
        category: ACTION,
        kind: NotificationKind.WITHDRAWAL_PAID,
        title: 'A payout awaits your confirmation',
        params: { amount: w ? taka(w.amount) : null },
        subject: { type: 'withdrawal', id: uuid(e.args.withdrawalId) ?? '' },
      });
    },
    PayoutReturned: async (e, _m, x) => {
      const w = await x.one<{
        paid_by_id: string | null;
        return_reason: string | null;
      }>('SELECT paid_by_id, return_reason FROM withdrawals WHERE id = $1', [
        uuid(e.args.withdrawalId),
      ]);
      await x.send([w?.paid_by_id], {
        category: ACTION,
        kind: NotificationKind.WITHDRAWAL_RETURNED,
        title: 'A payout you recorded was sent back to be paid again',
        body: w?.return_reason ?? undefined,
        params: { reason: w?.return_reason ?? null },
        subject: { type: 'withdrawal', id: uuid(e.args.withdrawalId) ?? '' },
      });
    },
    PayoutConfirmed: async (e, _m, x) => {
      await x.send([uuid(e.args.participantId)], {
        category: OUTCOME,
        kind: NotificationKind.WITHDRAWAL_CONFIRMED,
        title: `৳${taka(e.args.amount)} was sent to your bank account`,
        params: { amount: taka(e.args.amount) },
        subject: { type: 'withdrawal', id: uuid(e.args.withdrawalId) ?? '' },
      });
    },
    WithdrawalRefused: async (e, _m, x) => {
      const w = await x.one<{ amount: string; refusal_reason: string | null }>(
        'SELECT amount, refusal_reason FROM withdrawals WHERE id = $1',
        [uuid(e.args.withdrawalId)],
      );
      await x.send([uuid(e.args.participantId)], {
        category: OUTCOME,
        kind: NotificationKind.WITHDRAWAL_REFUSED,
        title: 'Your withdrawal was refused: the amount is available again',
        body: w?.refusal_reason ?? undefined,
        params: {
          amount: w ? taka(w.amount) : null,
          reason: w?.refusal_reason ?? null,
        },
        subject: { type: 'withdrawal', id: uuid(e.args.withdrawalId) ?? '' },
      });
    },
    DepositRecorded: async (e, _m, x) => {
      const recorder = uuid(e.args.recordedBy);
      await x.send(await x.role([Role.ACCOUNTS], [recorder]), {
        category: ACTION,
        kind: NotificationKind.PAY_IN_RECORDED,
        title: `A pay-in of ৳${taka(e.args.amount)} awaits your approval`,
        params: { amount: taka(e.args.amount) },
        subject: { type: 'pay-in', id: uuid(e.args.depositId) ?? '' },
      });
    },
    DepositApproved: async (e, _m, x) => {
      await x.send([uuid(e.args.participantId)], {
        category: OUTCOME,
        kind: NotificationKind.PAY_IN_APPROVED,
        title: `৳${taka(e.args.amount)} was added to your balance`,
        params: { amount: taka(e.args.amount) },
        subject: { type: 'pay-in', id: uuid(e.args.depositId) ?? '' },
      });
    },
    DepositRejected: async (e, _m, x) => {
      const p = await x.one<{
        amount: string;
        rejection_reason: string | null;
      }>('SELECT amount, rejection_reason FROM pay_ins WHERE id = $1', [
        uuid(e.args.depositId),
      ]);
      await x.send([uuid(e.args.participantId)], {
        category: OUTCOME,
        kind: NotificationKind.PAY_IN_REJECTED,
        title: 'Your pay-in was not accepted',
        body: p?.rejection_reason ?? undefined,
        params: {
          amount: p ? taka(p.amount) : null,
          reason: p?.rejection_reason ?? null,
        },
        subject: { type: 'pay-in', id: uuid(e.args.depositId) ?? '' },
      });
    },
  },

  OrderBook: {
    // The trader whose order met a waiting one sees the result at once;
    // the waiting order's owner hears of it. A filled order is told once.
    Traded: async (e, _m, x) => {
      for (const [id, owner] of [
        [uuid(e.args.bidId), uuid(e.args.buyer)],
        [uuid(e.args.askId), uuid(e.args.seller)],
      ] as const) {
        const o = await x.order(id);
        // Filled, stopped or ended in the same go: that is told instead.
        if (o?.status !== 'open') continue;
        await x.send([owner], {
          category: OUTCOME,
          kind: NotificationKind.ORDER_PART_FILLED,
          title: `${String(e.args.quantity)} kg of your ${o.product} order traded at ৳${taka(e.args.price)}`,
          params: {
            quantity: String(e.args.quantity),
            price: taka(e.args.price),
            remaining: String(o.remaining),
            product: o.product,
            productBn: o.product_bn,
          },
          subject: { type: 'order', id: id ?? '' },
        });
      }
    },
    OrderFilled: orderOutcome(
      NotificationKind.ORDER_FILLED,
      (o) => `Your order for ${o.quantity} kg of ${o.product} is filled`,
    ),
    OrderExpired: orderOutcome(
      NotificationKind.ORDER_EXPIRED,
      (o) =>
        `Your order for ${o.product} ended with ${o.remaining} kg not traded`,
    ),
    OrderStopped: orderOutcome(
      NotificationKind.ORDER_STOPPED,
      (o) =>
        `Your order for ${o.product} was stopped with ${o.remaining} kg not traded`,
      (e) => ({
        reason:
          ['short_of_money', 'owner_not_verified'][Number(e.args.reason)] ??
          null,
      }),
    ),
  },
};

// --- Shared rule shapes ---

/** To the holder and the site: how an admin settled a dispute (0 kg: cancelled). */
async function settled(
  x: Context,
  r: NonNullable<Awaited<ReturnType<Context['release']>>>,
  id: string,
  quantity: string,
) {
  await x.send([r.holder_id, ...r.operators], {
    category: OUTCOME,
    kind: NotificationKind.RELEASE_SETTLED,
    title: `A disputed collection at ${r.site} was settled: ${quantity} kg left the warehouse`,
    body: r.resolution_reason ?? undefined,
    params: {
      ...releaseParams(r),
      quantity,
      reason: r.resolution_reason,
    },
    subject: { type: 'release', id },
  });
}

/** A collection's words: how much of what, where. */
function releaseParams(r: {
  quantity: number;
  product: string | null;
  product_bn: string | null;
  site: string;
}): Record<string, string | null> {
  return {
    quantity: String(r.quantity),
    product: r.product,
    productBn: r.product_bn,
    site: r.site,
  };
}

/** To an order's owner, about how it ended. */
function orderOutcome(
  kind: NotificationKind,
  title: (o: {
    quantity: number;
    remaining: number;
    product: string;
  }) => string,
  extra: (e: ChainEvent) => Record<string, string | null> = () => ({}),
): Rule {
  return async (e, _m, x) => {
    const id = uuid(e.args.orderId);
    const found = await x.order(id);
    if (!found) return;
    // As it ended: a filled order has none left.
    const o = { ...found, remaining: Number(e.args.remaining ?? 0) };
    await x.send([uuid(e.args.owner)], {
      category: OUTCOME,
      kind,
      title: title(o),
      params: {
        quantity: String(o.quantity),
        remaining: String(o.remaining),
        product: o.product,
        productBn: o.product_bn,
        ...extra(e),
      },
      subject: { type: 'order', id: id ?? '' },
    });
  };
}

/** To a receipt's owner: the seller who deposited, or a buyer of a part. */
function receiptOutcome(kind: NotificationKind, title: string): Rule {
  return async (e, _m, x) => {
    const r = await x.one<{ owner_id: string | null }>(
      'SELECT owner_id FROM warehouse_receipts WHERE id = $1',
      [String(e.args.receiptId)],
    );
    await x.send([r?.owner_id], {
      category: OUTCOME,
      kind,
      title,
      params: {},
      subject: { type: 'receipt', id: String(e.args.receiptId) },
    });
  };
}
