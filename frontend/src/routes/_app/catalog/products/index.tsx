import { createFileRoute } from '@tanstack/react-router';
import { parseProductSearch } from '@/features/products/product-utils';
import { ProductsPage } from '@/features/products/products-page';
import { onlyChecked } from '@/lib/search';

export const Route = createFileRoute('/_app/catalog/products/')({
  staticData: { area: 'catalog', page: '/catalog/products' },
  validateSearch: onlyChecked(parseProductSearch),
  component: function ProductsRoute() {
    return <ProductsPage search={Route.useSearch()} />;
  },
});
