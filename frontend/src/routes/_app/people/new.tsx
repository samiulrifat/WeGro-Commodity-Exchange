import { createFileRoute } from '@tanstack/react-router';
import { RegisterPerson } from '@/features/people/register-person';

/** Admins and the super admin (who also registers staff). */
export const Route = createFileRoute('/_app/people/new')({
  staticData: { area: 'people', page: '/people/new' },
  component: RegisterPerson,
});
