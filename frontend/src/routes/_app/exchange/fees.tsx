import { createFileRoute } from '@tanstack/react-router';
import { FeesPage } from '@/features/exchange/fees-page';

export const Route = createFileRoute('/_app/exchange/fees')({
  staticData: { area: 'exchange', page: '/exchange/fees' },
  component: FeesPage,
});
