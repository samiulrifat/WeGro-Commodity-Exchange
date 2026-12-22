import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type PriceGuideDto,
  type ReceiptSettlementDto,
  type SettlementDto,
  useSettlementsForReceiptQuery,
  useSettlementsReturnReceiptMutation,
  useSettlementsSettleMutation,
} from '@/api/generated/loan-settlements';
import type { ReceiptDetailDto } from '@/api/generated/warehouse';
import { FormError } from '@/app/auth/form-error';
import { holdsRole } from '@/app/navigation';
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
import { useFormat } from '@/i18n/use-format';
import { toPoisha, toTaka, typedTaka } from '@/lib/money';
import { useAppSelector } from '@/store/hooks';
import { portion, settlementTone } from './settlement-parts';

/** Who sees a receipt's settlements: the office; and who settles: Accounts (the super admin holds its power). */
const OFFICE = new Set(['super_admin', 'admin', 'accounts', 'auditor']);
const SETTLES = new Set(['super_admin', 'accounts']);

/**
 * On a Loan Settlement receipt, or one with settlements: for Accounts, the
 * way to settle the seller's WeGro loan with the crop or hand the receipt
 * back; for the seller, what waits and what was done.
 */
export function ReceiptSettlementCard({
  receipt: r,
}: {
  receipt: ReceiptDetailDto;
}) {
  const user = useAppSelector((s) => s.session.user!);
  const office = OFFICE.has(user.role);
  const mine = r.owner.id === user.id && holdsRole(user, 'seller');
  const settling = r.purpose === 'loan_settlement';
  // Sellers see their own Loan Settlement receipts; the office every such one.
  if (!settling || !(office || mine)) return null;
  return <Settlement receiptId={r.id} office={office} />;
}

function Settlement({
  receiptId,
  office,
}: {
  receiptId: string;
  office: boolean;
}) {
  const { t } = useTranslation();
  const user = useAppSelector((s) => s.session.user!);
  const [step, setStep] = useState<'settle' | 'return' | null>(null);
  const [back] = useSettlementsReturnReceiptMutation();
  const query = useSettlementsForReceiptQuery({ receiptId });
  if (!query.data) return null;
  const v = query.data.data;
  const sending = v.settlements.find((s) => s.status === 'submitted');
  const acts = v.settleable && SETTLES.has(user.role);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('settlements.card')}</CardTitle>
        <CardDescription>
          {sending
            ? t('settlements.sending')
            : v.settleable
              ? t(office ? 'settlements.officeText' : 'settlements.sellerText')
              : null}
        </CardDescription>
      </CardHeader>
      {(acts || v.settlements.length > 0) && (
        <CardContent className="grid gap-3">
          {acts && (
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11" onClick={() => setStep('settle')}>
                {t('settlements.settle')}
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setStep('return')}
              >
                {t('settlements.return')}
              </Button>
            </div>
          )}
          <Done list={v.settlements} office={office} />
        </CardContent>
      )}
      {step === 'settle' && (
        <SettleDialog view={v} onClose={() => setStep(null)} />
      )}
      {step === 'return' && (
        <StepDialog
          title={t('settlements.returnTitle')}
          text={t('settlements.returnText')}
          fields={['reason']}
          confirm={t('settlements.return')}
          done={t('settlements.returned')}
          onSubmit={(x) =>
            back({ returnReceiptDto: { receiptId, reason: x.reason! } })
          }
          onClose={() => setStep(null)}
        />
      )}
    </Card>
  );
}

/** What was done with the crop: a line for each settlement, the office's linked to it. */
function Done({ list, office }: { list: SettlementDto[]; office: boolean }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  return list.map((s) => {
    const words =
      s.status === 'returned'
        ? t('settlements.returnedBy', {
            name: s.decidedBy.fullName,
            at: fmt.dateTime(s.decidedAt ?? s.createdAt),
          })
        : t('settlements.preview', {
            kg: fmt.number(s.quantityTaken ?? 0),
            worth: fmt.taka(s.worth ?? '0'),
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
 * Accounts settles the seller's WeGro loan: one of their running loans on
 * the exchange (what is owed today filled in) or, by its reference, one
 * made outside it; what is owed and the price a kilogram (the market's
 * guide filled in). Shows what WeGro would take, and what becomes of the
 * loan, before it is sent.
 */
function SettleDialog({
  view,
  onClose,
}: {
  view: ReceiptSettlementDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const named = useNamed();
  const [settle, settling] = useSettlementsSettleMutation();
  const first = view.loans[0];
  const [loanId, setLoanId] = useState(first?.id ?? OUTSIDE);
  const loan = view.loans.find((l) => l.id === loanId);
  const [reference, setReference] = useState('');
  const [owed, setOwed] = useState(first ? plainTaka(first.amountOwed) : '');
  const [price, setPrice] = useState(
    view.guide?.pricePerKg.replace(/\.00$/, '') ?? '',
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
      await settle({
        settleLoanDto: {
          receiptId: view.receipt.id,
          ...(loan ? { loanId: loan.id } : { loanReference: reference.trim() }),
          amountOwed: owedTaka!,
          pricePerKg: priceTaka!,
        },
      }).unwrap();
      toast.success(t('settlements.settled'));
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          onSubmit={(e) => void submit(e)}
          noValidate
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t('settlements.settleTitle')}</DialogTitle>
            <DialogDescription>
              {t('settlements.settleText', {
                unit: view.receipt.unitKg,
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
                  worth: fmt.taka(
                    toTaka(BigInt(preview.taken) * toPoisha(priceTaka!)),
                  ),
                })}
              </p>
              <p>
                {preview.taken < kg
                  ? t('settlements.previewLeft', {
                      kg: fmt.number(kg - preview.taken),
                    })
                  : t('settlements.previewAll')}
              </p>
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
            <Button type="submit" disabled={settling.isLoading}>
              {settling.isLoading
                ? t('people.actions.working')
                : t('settlements.settle')}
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
