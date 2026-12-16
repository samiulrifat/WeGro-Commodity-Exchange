import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLoansListQuery } from '@/api/generated/loans';
import type { ReceiptDetailDto } from '@/api/generated/warehouse';
import { holdsRole } from '@/app/navigation';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useFormat } from '@/i18n/use-format';
import { useAppSelector } from '@/store/hooks';
import { ApplyDialog } from './apply-dialog';
import { lenderOf, OPEN_LOAN, statusTone } from './loan-parts';

/**
 * On a seller's New Loan receipt: the loan or application it is held for,
 * or the way to apply for one.
 */
export function ReceiptLoanCard({ receipt: r }: { receipt: ReceiptDetailDto }) {
  const user = useAppSelector((s) => s.session.user!);
  const mine =
    r.owner.id === user.id &&
    r.status === 'issued' &&
    r.purpose === 'new_loan' &&
    holdsRole(user, 'seller');
  if (!mine) return null;
  return <LoanFor receiptId={r.id} />;
}

function LoanFor({ receiptId }: { receiptId: string }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [applying, setApplying] = useState(false);
  const query = useLoansListQuery({ receiptId, limit: 5 });
  if (!query.data) return null;
  const open = query.data.data.find((l) => OPEN_LOAN.includes(l.status));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('loans.card')}</CardTitle>
        <CardDescription>
          {open ? t('loans.held') : t('loans.cardText')}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        {open ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              to="/loans/$loanId"
              params={{ loanId: open.id }}
              className="inline-flex min-h-11 items-center font-medium underline"
            >
              {t('loans.from', { lender: lenderOf(open, fmt.lang) })}
            </Link>
            <StatusPill tone={statusTone(open.status)} appearance="soft">
              {t(`loans.status.${open.status}`)}
            </StatusPill>
          </div>
        ) : (
          <Button className="min-h-11" onClick={() => setApplying(true)}>
            {t('loans.apply')}
          </Button>
        )}
      </CardContent>
      {applying && (
        <ApplyDialog receiptId={receiptId} onClose={() => setApplying(false)} />
      )}
    </Card>
  );
}
