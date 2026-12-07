import { createFileRoute } from '@tanstack/react-router';
import { PricePage } from '@/features/prices/prices-page';

/** Public: one product's prices, history and book, without signing in. */
export const Route = createFileRoute('/prices/$code')({
  component: function Price() {
    return <PricePage code={Route.useParams().code} />;
  },
});
