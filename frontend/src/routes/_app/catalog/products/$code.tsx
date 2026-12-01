import { createFileRoute } from '@tanstack/react-router';
import { ProductPage } from '@/features/products/product-page';

export const Route = createFileRoute('/_app/catalog/products/$code')({
  staticData: { area: 'catalog', page: '/catalog/products' },
  component: function ProductRoute() {
    return <ProductPage code={Route.useParams().code} />;
  },
});
