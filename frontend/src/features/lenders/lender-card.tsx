import { Link } from '@tanstack/react-router';
import { Ban, CircleCheck, Pencil } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type LenderDto,
  useLendersSetActiveMutation,
} from '@/api/generated/lenders';
import { StatusPill } from '@/components/status-pill';
import { StepDialog } from '@/components/step-dialog';
import { Button } from '@/components/ui/button';
import { useFormat } from '@/i18n/use-format';
import { lenderName } from './lender-parts';
import { RenameDialog } from './rename-dialog';

/**
 * One lender: its names, whether it takes new loans, its staff and the
 * crop it holds. The super admin renames a partner bank and takes it off
 * new loans or back on; WeGro's place is fixed.
 */
export function LenderCard({
  lender,
  manage = false,
  linkStaff = false,
  title,
}: {
  lender: LenderDto;
  /** The super admin's buttons. */
  manage?: boolean;
  /** Staff names open their pages (for the office). */
  linkStaff?: boolean;
  /** Its name links here, on a list. */
  title?: 'link';
}) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const [step, setStep] = useState<'rename' | 'active' | null>(null);
  const [setActive] = useLendersSetActiveMutation();
  const bank = lender.kind === 'bank';
  const name = lenderName(lender, fmt.lang);
  const other = fmt.lang === 'bn' ? lender.name : lender.nameBn;
  return (
    <article className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <h2 className="font-semibold">
            {title === 'link' ? (
              <Link
                to="/people/lenders/$lenderId"
                params={{ lenderId: lender.id }}
                className="underline-offset-4 hover:underline"
              >
                {name}
              </Link>
            ) : (
              name
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {bank ? other : t('lenders.wegroText')}
          </p>
        </div>
        <StatusPill
          tone={lender.active ? 'success' : 'neutral'}
          appearance="soft"
        >
          {lender.active ? t('lenders.active') : t('lenders.inactive')}
        </StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">
            {t('lenders.holds')}
          </dt>
          <dd className="font-medium">
            {t('lenders.holdings', {
              receipts: lender.holdings.receipts,
              kg: lender.holdings.kg,
            })}
          </dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-sm text-muted-foreground">
            {t('lenders.staff')}
          </dt>
          <dd className="font-medium">
            {bank
              ? t('lenders.staffCount', { count: lender.staff.length })
              : t('lenders.byAccounts')}
          </dd>
        </div>
      </dl>
      {lender.staff.length > 0 && (
        <ul className="grid gap-1 text-sm" aria-label={t('lenders.staff')}>
          {lender.staff.map((s) => (
            <li key={s.id}>
              {linkStaff ? (
                <Link
                  to="/people/$personId"
                  params={{ personId: s.id }}
                  className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
                >
                  {s.fullName}
                </Link>
              ) : (
                s.fullName
              )}
            </li>
          ))}
        </ul>
      )}
      {manage && bank && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => setStep('rename')}
          >
            <Pencil /> {t('lenders.rename')}
          </Button>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => setStep('active')}
          >
            {lender.active ? <Ban /> : <CircleCheck />}{' '}
            {lender.active ? t('lenders.deactivate') : t('lenders.activate')}
          </Button>
        </div>
      )}
      {step === 'rename' && (
        <RenameDialog lender={lender} onClose={() => setStep(null)} />
      )}
      {step === 'active' && (
        <StepDialog
          title={
            lender.active
              ? t('lenders.deactivateTitle', { name })
              : t('lenders.activateTitle', { name })
          }
          text={
            lender.active
              ? t('lenders.deactivateText')
              : t('lenders.activateText')
          }
          confirm={
            lender.active ? t('lenders.deactivate') : t('lenders.activate')
          }
          destructive={lender.active}
          done={
            lender.active ? t('lenders.deactivated') : t('lenders.activated')
          }
          onSubmit={() =>
            setActive({
              id: lender.id,
              setLenderActiveDto: { active: !lender.active },
            }).unwrap()
          }
          onClose={() => setStep(null)}
        />
      )}
    </article>
  );
}
