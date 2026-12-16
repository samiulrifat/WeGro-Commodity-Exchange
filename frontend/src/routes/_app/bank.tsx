import { createFileRoute } from '@tanstack/react-router';
import { MyBankPage } from '@/features/lenders/my-bank';

export const Route = createFileRoute('/_app/bank')({
  staticData: { area: 'bank' },
  component: MyBankPage,
});
