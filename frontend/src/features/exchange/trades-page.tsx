import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowLeftRight, BadgeCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  type TradeDto,
  type TradeSideDto,
  useOrdersTradeQuery,
  useOrdersTradesQuery,
  useTradeProofsForTradeQuery,
} from '@/api/generated/orders';
import type { PaymentAccountDto } from '@/api/generated/payment-accounts';
import { actsAs, hasOfficeDashboard, isStaff } from '@/app/navigation';
import { Amount, PayTo } from '@/components/payments/payment-parts';
import { ProofDialog } from '@/components/payments/proof-dialog';
import { PageHeader } from '@/components/page-header';
import { Pager } from '@/components/pager';
import { SearchBox } from '@/components/search-box';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { StatusPill } from '@/components/status-pill';
import { PillTabs, StepDialog } from '@/components/step-dialog';
import { Button } from '@/components/ui/button';
import { type ListSearch, tabOf } from '@/lib/list-search';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';
import { TradeProofCard } from '@/features/buyer-payments/trade-proof-card';
import { PayoutCard } from '@/features/seller-payouts/payout-card';
import { usePayoutsForTradeQuery } from '@/api/generated/payouts';
import {
  useOrdersConfirmPaymentMutation,
  useTradeProofsSubmitMutation,
} from './api';
import { TradeRow } from './exchange-parts';
import {
  TRADE_TABS,
  TRADE_TONE,
  tradeTabStatus,
  useKg,
  useNamed,
  usePrice,
} from './exchange-utils';

const PAGE_SIZE = 20;

/**
 * Trades, newest first (waiting ones by deadline): a trader's own (their
 * side only: the other is always the exchange), or every trade with both
 * sides for the office. Tabs pick by payment.
 */
export function TradesPage({ search }: { search: ListSearch }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const office = isStaff(useAppSelector((s) => s.session.user!.role));
  const page = search.page ?? 1;
  const tab = tabOf(TRADE_TABS, search.tab);
  const query = useOrdersTradesQuery({
    q: search.q,
    status: tradeTabStatus(tab),
    page,
    limit: PAGE_SIZE,
  });
  const set = (patch: Partial<ListSearch>) =>
    void navigate({
      to: '/exchange/trades',
      search: { ...search, ...patch, page: undefined },
    });
  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={t(office ? 'nav.sub.trades' : 'nav.sub.myTrades')}
        description={t(
          office ? 'exchange.tradesIntro' : 'exchange.myTradesIntro',
        )}
      />
      <PillTabs
        tabs={TRADE_TABS}
        current={tab}
        label={t('exchange.tradeTabs')}
        word={(x) => t(`exchange.tradeTab.${x}`)}
        onPick={(x) => set({ tab: x === 'all' ? undefined : x })}
      />
      <SearchBox
        className="lg:max-w-xl"
        value={search.q}
        onSearch={(q) => set({ q })}
        placeholder={t(
          office ? 'exchange.searchTradesOffice' : 'exchange.searchTrades',
        )}
      />
      {query.isLoading ? (
        <LoadingState />
      ) : query.error ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={ArrowLeftRight}
          title={
            search.q ? t('exchange.noMatch') : t(`exchange.noTrades.${tab}`)
          }
        />
      ) : (
        <>
          <ul className="divide-y rounded-2xl border bg-card px-4">
            {rows.map((x) => (
              <TradeRow key={x.id} trade={x} />
            ))}
          </ul>
          {meta && (
            <Pager
              page={page}
              pages={meta.totalPages}
              total={meta.total}
              onPage={(p) =>
                void navigate({
                  to: '/exchange/trades',
                  search: { ...search, page: p },
                })
              }
            />
          )}
        </>
      )}
    </div>
  );
}

/**
 * One trade: what, at what price, whether it is paid, and each side the
 * reader may see. A buyer still to pay sees where to pay WeGro; Accounts
 * confirms the payment here.
 */
export function TradePage({ id }: { id: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const price = usePrice();
  const kg = useKg();
  const role = useAppSelector((s) => s.session.user!.role);
  const office = isStaff(role);
  const number = Number(id);
  const query = useOrdersTradeQuery({ id: number });
  return (
    <div className="grid max-w-3xl gap-6">
      <Link
        to="/exchange/trades"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t(office ? 'nav.sub.trades' : 'nav.sub.myTrades')}
      </Link>
      {query.isLoading ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState
          error={toApiError(query.error)!}
          onRetry={() => void query.refetch()}
        />
      ) : (
        (() => {
          const x = query.data.data;
          return (
            <>
              <article className="grid gap-4 rounded-2xl border bg-card p-4">
                <div className="grid gap-0.5">
                  <h1 className="text-xl font-bold">
                    {t(`exchange.tradeTitle.${x.mySide ?? 'office'}`, {
                      id: x.id,
                      quantity: x.quantity,
                      product: named(x.product),
                    })}
                  </h1>
                  <span className="text-sm text-muted-foreground">
                    {fmt.dateTime(x.tradedAt)}
                  </span>
                </div>
                <Payment trade={x} accounts={actsAs(role, 'accounts')} />
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Amount
                    label={t('exchange.quantity')}
                    value={kg(x.quantity)}
                  />
                  <Amount
                    label={t('exchange.price')}
                    value={price(x.price, x)}
                  />
                  <Amount
                    label={t('exchange.total')}
                    value={fmt.taka(x.total)}
                  />
                </dl>
                {x.buy && <Side kind="buy" side={x.buy} />}
                {x.sell && <Side kind="sell" side={x.sell} />}
                <p className="text-sm text-muted-foreground">
                  {t('exchange.txHash')}:{' '}
                  <span className="font-mono break-all">{x.txHash}</span>
                </p>
              </article>
              <SellerPayout trade={x} />
            </>
          );
        })()
      )}
    </div>
  );
}

/**
 * Once the buyer's payment is confirmed, what the seller is owed and is
 * paid: for the seller and the office, never the buyer.
 */
function SellerPayout({ trade: x }: { trade: TradeDto }) {
  const role = useAppSelector((s) => s.session.user!.role);
  const shown =
    x.status === 'paid' && (x.mySide === 'sold' || hasOfficeDashboard(role));
  const query = usePayoutsForTradeQuery({ id: x.id }, { skip: !shown });
  if (!shown || !query.data) return null;
  return <PayoutCard payout={query.data.data} office={false} />;
}

/**
 * Where the trade's payment stands: paid when, lapsed when, or due by when,
 * with how much Accounts accepted and how much is under review. While it
 * waits, the buyer sees WeGro's accounts and sends proof of each payment
 * (in parts if they like), which puts the deadline on hold until Accounts
 * checks it. The buyer and the office see the proofs; Accounts decides
 * them here, or, while nothing was sent, confirms the whole payment at
 * once with the bank's reference.
 */
function Payment({
  trade: x,
  accounts,
}: {
  trade: TradeDto;
  accounts: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [confirming, setConfirming] = useState(false);
  const [into, setInto] = useState<PaymentAccountDto | null>(null);
  const [confirm] = useOrdersConfirmPaymentMutation();
  const [submit] = useTradeProofsSubmitMutation();
  // The seller never sees the buyer's payments.
  const proofs = useTradeProofsForTradeQuery({ id: x.id }, { skip: !x.payment })
    .data?.data;
  const waiting = x.status === 'awaiting_payment';
  const held = waiting && x.onHold && x.pausedRemainingSeconds !== null;
  const toSend = x.payment && Number(x.payment.remaining) > 0;
  // Paid without a proof in the app; once there are proofs, they decide it.
  const nothingSent =
    !x.payment ||
    (Number(x.payment.paid) === 0 && Number(x.payment.underReview) === 0);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusPill tone={TRADE_TONE[x.status]} appearance="soft">
          {t(`exchange.tradeStatus.${x.status}`)}
        </StatusPill>
        <span className="text-muted-foreground">
          {x.paidAt
            ? t('exchange.paidOn', { when: fmt.dateTime(x.paidAt) })
            : x.expiredAt
              ? t('exchange.lapsedOn', { when: fmt.dateTime(x.expiredAt) })
              : held
                ? t('tradePay.onHold', {
                    left: t('tradePay.left', {
                      days: fmt.number(
                        Math.floor(x.pausedRemainingSeconds! / 86_400),
                      ),
                      hours: fmt.number(
                        Math.floor((x.pausedRemainingSeconds! % 86_400) / 3600),
                      ),
                    }),
                  })
                : t('exchange.payBy', { when: fmt.dateTime(x.dueAt) })}
        </span>
      </div>
      {x.payment && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Amount
            label={t('tradePay.paid')}
            value={fmt.taka(x.payment.paid)}
            tone="text-brand"
          />
          <Amount
            label={t('tradePay.underReview')}
            value={fmt.taka(x.payment.underReview)}
          />
          {waiting && (
            <Amount
              label={t('tradePay.remaining')}
              value={fmt.taka(x.payment.remaining)}
            />
          )}
        </dl>
      )}
      {waiting && x.mySide === 'bought' && toSend && (
        <>
          <p className="text-sm">
            {t('exchange.payWeGro', {
              amount: fmt.taka(x.payment!.remaining),
              when: fmt.dateTime(x.dueAt),
            })}
          </p>
          <PayTo onPaid={setInto} />
        </>
      )}
      {waiting && x.mySide === 'sold' && (
        <p className="text-sm">{t('exchange.sellerWaits')}</p>
      )}
      {waiting && accounts && nothingSent && (
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" onClick={() => setConfirming(true)}>
            <BadgeCheck /> {t('exchange.confirmPayment')}
          </Button>
        </div>
      )}
      {proofs && proofs.length > 0 && (
        <section className="grid gap-3">
          <h2 className="font-semibold">{t('tradePay.proofs')}</h2>
          {proofs.map((p) => (
            <TradeProofCard key={p.id} proof={p} office={false} />
          ))}
        </section>
      )}
      {into && (
        <ProofDialog
          text={t('tradePay.sendText')}
          onSubmit={(body) =>
            submit({
              id: x.id,
              body: { ...body, paymentAccountId: into.id },
            }).unwrap()
          }
          onClose={() => setInto(null)}
        />
      )}
      {confirming && (
        <StepDialog
          title={t('exchange.confirmPayment')}
          text={t('exchange.confirmPaymentText', {
            amount: fmt.taka(x.total),
          })}
          fields={['reference']}
          confirm={t('exchange.confirmPayment')}
          done={t('exchange.paymentConfirmed')}
          onSubmit={(v) =>
            confirm({
              id: x.id,
              confirmTradePaymentDto: { reference: v.reference! },
            }).unwrap()
          }
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

/** One side of a trade: its order and receipt, and for the office, who. */
function Side({ kind, side }: { kind: 'buy' | 'sell'; side: TradeSideDto }) {
  const { t } = useTranslation();
  return (
    <section className="grid gap-1 rounded-xl bg-muted p-3 text-sm">
      <h2 className="font-semibold">
        {t(`exchange.side.${kind}`)}
        {side.person ? ` · ${side.person.fullName}` : ''}
      </h2>
      <p>
        <Link
          to="/exchange/orders/$orderId"
          params={{ orderId: side.orderId }}
          className="font-medium underline"
        >
          {t('exchange.theOrder')}
        </Link>
        {side.receiptId && (
          <>
            {' · '}
            <Link
              to="/warehouse/receipts/$receiptId"
              params={{ receiptId: side.receiptId }}
              className="font-medium underline"
            >
              {t(`exchange.theReceipt.${kind}`)}
            </Link>
          </>
        )}
      </p>
    </section>
  );
}
