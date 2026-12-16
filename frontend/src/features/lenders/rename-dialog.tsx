import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { type ApiError, toApiError } from '@/api/errors';
import {
  type LenderDto,
  useLendersRenameMutation,
} from '@/api/generated/lenders';
import { FormError } from '@/app/auth/form-error';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { TextField } from '@/features/catalog/entry-form';
import { nameBnOk } from './lender-parts';

/** A partner bank's Bengali name; its English name is the bank list's. */
export function RenameDialog({
  lender,
  onClose,
}: {
  lender: LenderDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [rename, renaming] = useLendersRenameMutation();
  const [nameBn, setNameBn] = useState(lender.nameBn);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!nameBnOk(nameBn)) return;
    setError(null);
    try {
      await rename({
        id: lender.id,
        renameLenderDto: { nameBn: nameBn.trim() },
      }).unwrap();
      toast.success(t('lenders.renamed'));
      onClose();
    } catch (err) {
      setError(toApiError(err as never));
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('lenders.renameTitle')}</DialogTitle>
          <DialogDescription>
            {t('lenders.renameText', { name: lender.name })}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => void submit(e)}
          className="grid gap-5"
        >
          <TextField
            id="lender-name-bn"
            label={t('lenders.nameBn')}
            value={nameBn}
            maxLength={100}
            onChange={setNameBn}
            error={
              tried && !nameBnOk(nameBn) ? t('lenders.nameBnNeeded') : undefined
            }
          />
          <FormError error={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('catalog.cancel')}
            </Button>
            <Button type="submit" disabled={renaming.isLoading}>
              {renaming.isLoading ? t('catalog.saving') : t('catalog.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
