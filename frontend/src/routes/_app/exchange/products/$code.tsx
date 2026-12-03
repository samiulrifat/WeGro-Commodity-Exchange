import { createFileRoute } from '@tanstack/react-router';
import { BookPage } from '@/features/exchange/book-page';

export const Route = createFileRoute('/_app/exchange/products/$code')({
  staticData: { area: 'exchange' },
  component: function Book() {
    return <BookPage code={Route.useParams().code} />;
  },
});
