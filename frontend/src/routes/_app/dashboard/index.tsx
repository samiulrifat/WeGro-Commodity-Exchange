import { createFileRoute } from '@tanstack/react-router';
import { dashboardApi } from '@/api/generated/dashboard';
import { hasOfficeDashboard } from '@/app/navigation';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { MyDashboardPage } from '@/features/dashboard/my-dashboard-page';
import { LenderDashboardPage } from '@/features/lenders/my-bank';
import { useAppSelector } from '@/store/hooks';

export const Route = createFileRoute('/_app/dashboard/')({
  staticData: { area: 'dashboard' },
  // The figures are asked for as soon as the session is known, while the
  // page's code loads: everyone's home page opens a round trip sooner.
  loader: ({ context: { store } }) => {
    const role = store.getState().session.user?.role;
    // A lender's staff see their bank, not the market's queues.
    if (!role || role === 'lender') return;
    store.dispatch(
      hasOfficeDashboard(role)
        ? dashboardApi.util.prefetch('dashboardGet', undefined, {})
        : dashboardApi.util.prefetch('dashboardMine', undefined, {}),
    );
  },
  component: function Dashboard() {
    const role = useAppSelector((s) => s.session.user!.role);
    if (role === 'lender') return <LenderDashboardPage />;
    return hasOfficeDashboard(role) ? <DashboardPage /> : <MyDashboardPage />;
  },
});
