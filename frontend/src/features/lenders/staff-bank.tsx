import { skipToken } from '@reduxjs/toolkit/query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '@/api/errors';
import {
  useLendersListQuery,
  useLendersPlaceStaffMutation,
} from '@/api/generated/lenders';
import type { ParticipantDetailDto } from '@/api/generated/participants';
import { FormError } from '@/app/auth/form-error';
import { StepDialog } from '@/components/step-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SearchSelect } from '@/components/ui/combobox';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { participantsApi } from '@/api/generated/participants';
import { useFormat } from '@/i18n/use-format';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { lenderName } from './lender-parts';

/** The partner banks (not WeGro) staff can be placed at, by name. */
function useBankOptions(enabled = true) {
  const fmt = useFormat();
  const query = useLendersListQuery(
    enabled ? { page: 1, limit: 100 } : skipToken,
  );
  const options = useMemo(
    () =>
      (query.data?.data ?? [])
        .filter((l) => l.kind === 'bank')
        .map((l) => ({ value: l.id, label: lenderName(l, fmt.lang) })),
    [query.data, fmt.lang],
  );
  return { query, options };
}

/** Which partner bank a new lender's staff member works for: for good. */
export function StaffBankPicker({
  value,
  onChange,
  invalid,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  invalid: boolean;
}) {
  const { t } = useTranslation();
  const { query, options } = useBankOptions();
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor="staff-bank">{t('lenders.worksAt')}</FieldLabel>
      <SearchSelect
        id="staff-bank"
        options={options}
        value={value}
        onValueChange={onChange}
        placeholder={t('lenders.chooseBank')}
        emptyText={t('lenders.noBanks')}
        disabled={query.isLoading}
        invalid={invalid}
      />
      <FieldDescription>{t('lenders.worksAtHint')}</FieldDescription>
      {invalid && <FieldError>{t('lenders.bankNeeded')}</FieldError>}
      <FormError error={toApiError(query.error)} />
    </Field>
  );
}

/**
 * Where a lender's staff member works. The super admin places one who is
 * not placed yet (the ledger was slow when they were registered).
 */
export function StaffBankCard({ person }: { person: ParticipantDetailDto }) {
  const { t } = useTranslation();
  const fmt = useFormat();
  const viewer = useAppSelector((s) => s.session.user!.role);
  const placing = viewer === 'super_admin' && !person.lender;
  const [open, setOpen] = useState(false);
  const [bank, setBank] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [place] = useLendersPlaceStaffMutation();
  const dispatch = useAppDispatch();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t('lenders.worksAt')}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className={person.lender ? 'font-medium' : 'text-muted-foreground'}>
          {person.lender
            ? lenderName(person.lender, fmt.lang)
            : t('lenders.notPlacedYet')}
        </p>
        {placing && person.chainState === 'confirmed' && (
          <>
            <StaffBankPicker
              value={bank}
              onChange={setBank}
              invalid={tried && bank === null}
            />
            <Button
              className="min-h-11 justify-self-start"
              onClick={() => {
                setTried(true);
                if (bank !== null) setOpen(true);
              }}
            >
              {t('lenders.place')}
            </Button>
          </>
        )}
        {open && bank !== null && (
          <StepDialog
            title={t('lenders.placeTitle', { name: person.fullName })}
            text={t('lenders.placeText')}
            confirm={t('lenders.place')}
            done={t('lenders.placed')}
            onSubmit={async () => {
              await place({
                id: bank,
                placeStaffDto: { staffId: person.id },
              }).unwrap();
              dispatch(participantsApi.util.invalidateTags(['Participants']));
            }}
            onClose={() => setOpen(false)}
          />
        )}
      </CardContent>
    </Card>
  );
}
