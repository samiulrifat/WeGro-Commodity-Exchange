import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type PriceGuideDto,
  type ReceiptSettlementDto,
  type SettlementDto,
  type SettlementStepDto,
  useSettlementsAcceptMutation,
  useSettlementsConfirmMutation,
  useSettlementsCounterMutation,
  useSettlementsForReceiptQuery,
  useSettlementsOfferMutation,
  useSettlementsRejectMutation,
  useSettlementsReturnReceiptMutation,
} from '@/api/generated/loan-settlements';
import { loansApi } from '@/api/generated/loans';
import { settlementPayoutsApi } from '@/api/generated/settlement-payouts';
import { type ReceiptDetailDto, warehouseApi } from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
import { actsAs, holdsRole } from '@/app/navigation';
import { StatusPill } from '@/components/status-pill';
import { StepDialog } from '@/components/step-dialog';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useNamed } from '@/features/exchange/exchange-utils';
import { percentOf } from '@/features/seller-payouts/payout-parts';
import { useFormat } from '@/i18n/use-format';
import { toPoisha, toTaka, typedTaka } from '@/lib/money';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { portion, settlementTone } from './settlement-parts';

/** Who sees a receipt's settlements: the office, Output among them. */
const OFFICE = new Set([
  'super_admin',
  'admin',
  'accounts',
  'auditor',
  'output',
]);
/** Settlements still being agreed. */
const OPEN = new Set(['submitted', 'offered', 'countered', 'agreed']);
type OpenStatus = 'submitted' | 'offered' | 'countered' | 'agreed';
/** The offers and answers there can be: Output offers or accepts; the seller asks more, accepts or turns down. */
type StepKey =
  | 'output.offered'
  | 'output.agreed'
  | 'seller.countered'
  | 'seller.agreed'
  | 'seller.rejected';

type Step = 'offer' | 'return' | 'counter' | 'accept' | 'reject' | 'confirm';

/**
 * On a Loan Settlement receipt, or one with settlements (the seller's
 * receipt after one, For Sale again, or what WeGro took): for Output, the
 * way to offer terms for the seller's WeGro loan, answer the seller and
 * confirm what both agreed, or hand the receipt back; for the seller, the
 * terms to accept, turn down or ask a higher price for; for both, what was
 * done.
 */
export function ReceiptSettlementCard({
  receipt: r,
}: {
  receipt: ReceiptDetailDto;
}) {
  const user = useAppSelector((s) => s.session.user!);
  const office = OFFICE.has(user.role);
  const mine = r.owner.id === user.id && holdsRole(user, 'seller');
  // Sellers see their own receipts' settlements; the office every one's.
  if (!(office || mine)) return null;
  return (
    <Settlement
      receiptId={r.id}
      office={office}
      seller={mine}
      settling={r.purpose === 'loan_settlement'}
    />
  );
}

function Settlement({
  receiptId,
  office,
  seller,
  settling,
}: {
  receiptId: string;
  office: boolean;
  seller: boolean;
  /** Chosen for Loan Settlement now; else shown only for what was done. */
  settling: boolean;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const dispatch = useAppDispatch();
  const role = useAppSelector((s) => s.session.user!.role);
  const [step, setStep] = useState<Step | null>(null);
  const [back] = useSettlementsReturnReceiptMutation();
  const [counter] = useSettlementsCounterMutation();
  const [accept] = useSettlementsAcceptMutation();
  const [reject] = useSettlementsRejectMutation();
  const [confirm] = useSettlementsConfirmMutation();
  const query = useSettlementsForReceiptQuery({ receiptId });
  if (!query.data) return null;
  const v = query.data.data;
  // Once settled the rest is For Sale again: what was done stays shown.
  if (!settling && v.settlements.length === 0) return null;
  const open = v.settlements.find((s) => OPEN.has(s.status));
  const done = v.settlements.filter((s) => !OPEN.has(s.status));
  const output = actsAs(role, 'output');
  // What the seller and Output may do at each step.
  const may = {
    offer: output && (v.settleable || open?.status === 'countered'),
    back: output && v.settleable,
    answer: seller && open?.status === 'offered',
    reject:
      seller && (open?.status === 'offered' || open?.status === 'countered'),
    acceptPrice: output && open?.status === 'countered',
    confirm: output && open?.status === 'agreed',
  };
  // The receipt, the loan and any payout change with the crop.
  const refresh = () => {
    dispatch(warehouseApi.util.invalidateTags(['Warehouse']));
    dispatch(loansApi.util.invalidateTags(['Loans']));
    dispatch(settlementPayoutsApi.util.invalidateTags(['Settlement Payouts']));
  };
  const after = async (p: { unwrap: () => Promise<unknown> }) => {
    await p.unwrap();
    refresh();
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('settlements.card')}</CardTitle>
        <CardDescription>
          {open
            ? t(
                `settlements.${office ? 'officeStep' : 'sellerStep'}.${open.status as OpenStatus}`,
              )
            : v.settleable
              ? t(office ? 'settlements.officeText' : 'settlements.sellerText')
              : null}
        </CardDescription>
      </CardHeader>
      {(may.offer || may.back || open || done.length > 0) && (
        <CardContent className="grid gap-4">
          {open && open.status !== 'submitted' && (
            <div className="grid gap-3 rounded-xl bg-muted p-3">
              <Terms settlement={open} />
              <Steps steps={open.steps} />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {may.answer && (
              <Button className="min-h-11" onClick={() => setStep('accept')}>
                {t('settlements.accept')}
              </Button>
            )}
            {may.acceptPrice && (
              <Button className="min-h-11" onClick={() => setStep('accept')}>
                {t('settlements.acceptPrice')}
              </Button>
            )}
            {may.confirm && (
              <Button className="min-h-11" onClick={() => setStep('confirm')}>
                {t('settlements.confirm')}
              </Button>
            )}
            {may.offer && (
              <Button
                className="min-h-11"
                variant={open ? 'outline' : 'default'}
                onClick={() => setStep('offer')}
              >
                {t(open ? 'settlements.offerAgain' : 'settlements.offer')}
              </Button>
            )}
            {may.answer && (
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setStep('counter')}
              >
                {t('settlements.counter')}
              </Button>
            )}
            {may.reject && (
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setStep('reject')}
              >
                {t('settlements.reject')}
              </Button>
            )}
            {may.back && (
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setStep('return')}
              >
                {t('settlements.return')}
              </Button>
            )}
          </div>
          <Done list={done} office={office} />
        </CardContent>
      )}
      {step === 'offer' && (
        <OfferDialog
          view={v}
          open={open ?? null}
          onDone={refresh}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'return' && (
        <StepDialog
          title={t('settlements.returnTitle')}
          text={t('settlements.returnText')}
          fields={['reason']}
          confirm={t('settlements.return')}
          done={t('settlements.returned')}
          onSubmit={(x) =>
            after(back({ returnReceiptDto: { receiptId, reason: x.reason! } }))
          }
          onClose={() => setStep(null)}
        />
      )}
      {open && step === 'counter' && (
        <StepDialog
          title={t('settlements.counterTitle')}
          text={t('settlements.counterText', {
            price: fmt.taka(open.pricePerKg ?? '0'),
          })}
          fields={['amount']}
          labels={{ amount: t('settlements.askedPrice') }}
          confirm={t('settlements.counter')}
          done={t('settlements.countered')}
          onSubmit={(x) =>
            counter({
              id: open.id,
              counterSettlementDto: { pricePerKg: x.amount! },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
      {open && step === 'accept' && (
        <StepDialog
          title={t(
            seller ? 'settlements.acceptTitle' : 'settlements.acceptPriceTitle',
          )}
          text={t('settlements.acceptText', {
            price: fmt.taka(open.pricePerKg ?? '0'),
          })}
          confirm={t(seller ? 'settlements.accept' : 'settlements.acceptPrice')}
          done={t('settlements.agreed')}
          onSubmit={() => accept({ id: open.id }).unwrap()}
          onClose={() => setStep(null)}
        />
      )}
      {open && step === 'reject' && (
        <StepDialog
          title={t('settlements.rejectTitle')}
          text={t('settlements.rejectText')}
          confirm={t('settlements.reject')}
          destructive
          done={t('settlements.rejected')}
          onSubmit={() => after(reject({ id: open.id }))}
          onClose={() => setStep(null)}
        />
      )}
      {open && step === 'confirm' && (
        <StepDialog
          title={t('settlements.confirmTitle')}
          text={t('settlements.confirmText')}
          confirm={t('settlements.confirm')}
          done={t('settlements.settled')}
          onSubmit={() => after(confirm({ id: open.id }))}
          onClose={() => setStep(null)}
        />
      )}
    </Card>
  );
}

/**
 * The terms on the table: the price, what WeGro takes, its commission, and
 * the rest. Every settlement past its first record carries them.
 */
function Terms({ settlement: s }: { settlement: SettlementDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const extra = toPoisha(s.extra ?? '0');
  const owes = toPoisha(s.stillOwed ?? '0');
  return (
    <div className="grid gap-1 text-sm">
      <p className="font-medium">
        {t('settlements.terms', {
          price: fmt.taka(s.pricePerKg!),
          owed: fmt.taka(s.amountOwed!),
        })}
      </p>
      <p>
        {t('settlements.preview', {
          kg: fmt.number(s.quantityTaken ?? 0),
          worth: fmt.taka(s.worth ?? '0'),
        })}
      </p>
      <p>
        {t('settlements.previewCommission', {
          rate: percentOf(fmt, s.commissionBps ?? 0),
          amount: fmt.taka(s.commission ?? '0'),
        })}
      </p>
      {extra > 0n && (
        <p>{t('settlements.previewExtra', { amount: fmt.taka(s.extra!) })}</p>
      )}
      {owes > 0n && (
        <p>
          {t('settlements.previewOwed', { amount: fmt.taka(s.stillOwed!) })}
        </p>
      )}
    </div>
  );
}

/** Each offer and answer so far, oldest first. */
export function Steps({ steps }: { steps: SettlementStepDto[] }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return (
    <ol className="grid gap-1 text-sm">
      {steps.map((x, i) => (
        <li key={i} className="grid gap-0.5">
          <span>
            {t(`settlements.step.${`${x.side}.${x.step}` as StepKey}`, {
              price: fmt.taka(x.pricePerKg ?? '0'),
            })}
          </span>
          <span className="text-muted-foreground">
            {x.by && (
              <>
                <span translate="no">{x.by.fullName}</span>
                {' · '}
              </>
            )}
            {fmt.dateTime(x.at)}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** What was done with the crop: a line for each settlement, the office's linked to it. */
function Done({ list, office }: { list: SettlementDto[]; office: boolean }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return list.map((s) => {
    const words =
      s.status === 'settled'
        ? t('settlements.preview', {
            kg: fmt.number(s.quantityTaken ?? 0),
            worth: fmt.taka(s.worth ?? '0'),
          })
        : s.status === 'rejected'
          ? t('settlements.rejectedOn', {
              at: fmt.dateTime(s.decidedAt ?? s.createdAt),
            })
          : t('settlements.returnedBy', {
              name: s.decidedBy.fullName,
              at: fmt.dateTime(s.decidedAt ?? s.createdAt),
            });
    return (
      <div
        key={s.id}
        className="flex flex-wrap items-center justify-between gap-2 text-sm"
      >
        <div className="grid gap-0.5">
          {office ? (
            <Link
              to="/loans/settlements/$settlementId"
              params={{ settlementId: s.id }}
              className="inline-flex min-h-11 items-center font-medium underline"
            >
              {words}
            </Link>
          ) : (
            <span>{words}</span>
          )}
          {s.loanId && (
            <Link
              to="/loans/$loanId"
              params={{ loanId: s.loanId }}
              className="inline-flex min-h-11 items-center text-muted-foreground underline"
            >
              {t('settlements.paidLoan')}
            </Link>
          )}
          {s.stillOwed && toPoisha(s.stillOwed) > 0n && (
            <span className="text-muted-foreground">
              {t('settlements.previewOwed', { amount: fmt.taka(s.stillOwed) })}
            </span>
          )}
          {s.payout && (
            <span className="text-muted-foreground">
              {s.payout.status === 'paid'
                ? t('settlements.payoutPaid', {
                    amount: fmt.taka(s.payout.finalPayable),
                    at: fmt.dateTime(s.payout.paidOutAt ?? s.createdAt),
                  })
                : t('settlements.payoutToPay', {
                    amount: fmt.taka(s.payout.finalPayable),
                  })}
            </span>
          )}
          {s.reason && (
            <span className="text-muted-foreground">
              {t('settlements.reason')}: <span translate="no">{s.reason}</span>
            </span>
          )}
        </div>
        <StatusPill tone={settlementTone(s.status)} appearance="soft">
          {t(`settlements.status.${s.status}`)}
        </StatusPill>
      </div>
    );
  });
}

/** Settling a loan made outside the exchange: given by its reference. */
const OUTSIDE = 'outside';
const plainTaka = (taka: string) => taka.replace(/\.00$/, '');

/**
 * Output offers terms for the seller's WeGro loan: one of their running
 * loans on the exchange (what is owed today filled in) or, by its
 * reference, one made outside it; what is owed and the price a kilogram
 * (the market's guide filled in; after the seller asked more, their price).
 * Shows what WeGro would take, its commission, and what becomes of the loan
 * and the rest, before it goes to the seller.
 */
function OfferDialog({
  view,
  open,
  onDone,
  onClose,
}: {
  view: ReceiptSettlementDto;
  /** The settlement being agreed, when answering the seller with new terms. */
  open: SettlementDto | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const [offer, offering] = useSettlementsOfferMutation();
  const first = open
    ? view.loans.find((l) => l.id === open.loanId)
    : view.loans[0];
  const [loanId, setLoanId] = useState(first?.id ?? OUTSIDE);
  const loan = view.loans.find((l) => l.id === loanId);
  const [reference, setReference] = useState(open?.loanReference ?? '');
  const [owed, setOwed] = useState(
    open?.amountOwed
      ? plainTaka(open.amountOwed)
      : first
        ? plainTaka(first.amountOwed)
        : '',
  );
  const [price, setPrice] = useState(
    plainTaka(open?.pricePerKg ?? view.guide?.pricePerKg ?? ''),
  );
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const owedTaka = typedTaka(owed);
  const priceTaka = typedTaka(price);
  const problems = {
    reference: !loan && !reference.trim(),
    owed: owedTaka === null || toPoisha(owedTaka) <= 0n,
    price: priceTaka === null || toPoisha(priceTaka) <= 0n,
  };
  const show = (k: keyof typeof problems) => tried && problems[k];
  const kg = view.receipt.kg;
  const preview =
    problems.owed || problems.price
      ? null
      : portion(
          toPoisha(owedTaka!),
          toPoisha(priceTaka!),
          kg,
          view.receipt.unitKg,
          view.commissionBps,
        );

  function choose(id: string) {
    setLoanId(id);
    const picked = view.loans.find((l) => l.id === id);
    setOwed(picked ? plainTaka(picked.amountOwed) : '');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (Object.values(problems).some(Boolean)) return;
    try {
      await offer({
        offerSettlementDto: {
          receiptId: view.receipt.id,
          ...(loan ? { loanId: loan.id } : { loanReference: reference.trim() }),
          amountOwed: owedTaka!,
          pricePerKg: priceTaka!,
        },
      }).unwrap();
      toast.success(t('settlements.offered'));
      onDone();
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <form
          onSubmit={(e) => void submit(e)}
          noValidate
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t('settlements.offerTitle')}</DialogTitle>
            <DialogDescription>
              {t('settlements.offerText', {
                unit: view.receipt.unitKg,
                rate: percentOf(fmt, view.commissionBps),
              })}
            </DialogDescription>
          </DialogHeader>
          {view.loans.length > 0 && (
            <Field>
              <FieldLabel id="settle-which">
                {t('settlements.whichLoan')}
              </FieldLabel>
              <RadioGroup
                value={loanId}
                onValueChange={choose}
                aria-labelledby="settle-which"
                className="grid gap-2"
              >
                {view.loans.map((l) => (
                  <Field
                    key={l.id}
                    orientation="horizontal"
                    className="min-h-11 rounded-lg border px-3 py-2"
                  >
                    <RadioGroupItem id={`settle-loan-${l.id}`} value={l.id} />
                    <FieldLabel
                      htmlFor={`settle-loan-${l.id}`}
                      className="grid gap-0.5 font-normal"
                    >
                      <span>
                        {t('settlements.exchangeLoan', {
                          amount: fmt.taka(l.amount),
                          kg: fmt.number(l.receipt.kg),
                          product: named(l.receipt.product),
                          due: fmt.date(l.dueOn),
                        })}
                      </span>
                      <span className="text-muted-foreground">
                        {t(
                          l.partlySettled
                            ? 'settlements.owedAfterEarlier'
                            : 'settlements.owedToday',
                          { amount: fmt.taka(l.amountOwed) },
                        )}
                      </span>
                    </FieldLabel>
                  </Field>
                ))}
                <Field
                  orientation="horizontal"
                  className="min-h-11 rounded-lg border px-3 py-2"
                >
                  <RadioGroupItem id="settle-loan-outside" value={OUTSIDE} />
                  <FieldLabel
                    htmlFor="settle-loan-outside"
                    className="font-normal"
                  >
                    {t('settlements.outsideLoan')}
                  </FieldLabel>
                </Field>
              </RadioGroup>
            </Field>
          )}
          {!loan && (
            <Field data-invalid={show('reference') || undefined}>
              <FieldLabel htmlFor="settle-reference">
                {t('settlements.loanReference')}
              </FieldLabel>
              <Input
                id="settle-reference"
                maxLength={128}
                value={reference}
                aria-invalid={show('reference') || undefined}
                onChange={(e) => setReference(e.target.value)}
                className="font-mono"
                translate="no"
              />
              {show('reference') ? (
                <FieldError>{t('settlements.referenceNeeded')}</FieldError>
              ) : (
                <FieldDescription>
                  {t('settlements.loanReferenceHint')}
                </FieldDescription>
              )}
            </Field>
          )}
          <Field data-invalid={show('owed') || undefined}>
            <FieldLabel htmlFor="settle-owed">
              {t('settlements.amountOwed')}
            </FieldLabel>
            <Input
              id="settle-owed"
              inputMode="decimal"
              value={owed}
              aria-invalid={show('owed') || undefined}
              onChange={(e) => setOwed(e.target.value)}
              className="text-lg font-bold"
            />
            {show('owed') && <FieldError>{t('step.amountRule')}</FieldError>}
          </Field>
          <Field data-invalid={show('price') || undefined}>
            <FieldLabel htmlFor="settle-price">
              {t('settlements.pricePerKg')}
            </FieldLabel>
            <Input
              id="settle-price"
              inputMode="decimal"
              value={price}
              aria-invalid={show('price') || undefined}
              onChange={(e) => setPrice(e.target.value)}
            />
            {show('price') ? (
              <FieldError>{t('settlements.priceRule')}</FieldError>
            ) : (
              <FieldDescription>
                <Guide guide={view.guide ?? null} />
              </FieldDescription>
            )}
          </Field>
          {preview && (
            <div className="grid gap-1 rounded-xl bg-muted p-3 text-sm">
              <p className="font-medium">
                {t('settlements.preview', {
                  kg: fmt.number(preview.taken),
                  worth: fmt.taka(toTaka(preview.worth)),
                })}
              </p>
              <p>
                {t('settlements.previewCommission', {
                  rate: percentOf(fmt, view.commissionBps),
                  amount: fmt.taka(toTaka(preview.commission)),
                })}
              </p>
              <p>
                {preview.taken < kg
                  ? t('settlements.previewLeft', {
                      kg: fmt.number(kg - preview.taken),
                    })
                  : t('settlements.previewAll')}
              </p>
              {preview.extra > 0n && (
                <p>
                  {t('settlements.previewExtra', {
                    amount: fmt.taka(toTaka(preview.extra)),
                  })}
                </p>
              )}
              {preview.stillOwed > 0n && (
                <p>
                  {t('settlements.previewOwed', {
                    amount: fmt.taka(toTaka(preview.stillOwed)),
                  })}
                </p>
              )}
              {loan && (
                <p>
                  {preview.stillOwed > 0n
                    ? t('settlements.loanRuns')
                    : t('settlements.loanCloses', {
                        kg: fmt.number(loan.receipt.kg),
                      })}
                </p>
              )}
            </div>
          )}
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={offering.isLoading}>
              {offering.isLoading
                ? t('people.actions.working')
                : t('settlements.send')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Guide({ guide }: { guide: PriceGuideDto | null }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  if (!guide) return <>{t('settlements.noGuide')}</>;
  return (
    <>
      {t('settlements.guide', {
        price: fmt.taka(guide.pricePerKg),
        basis: t(`settlements.basis.${guide.basis}`),
      })}
    </>
  );
}
