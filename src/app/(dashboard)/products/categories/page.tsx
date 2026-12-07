import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { CategoriesManager } from './categories-manager';

export const metadata: Metadata = { title: 'Categories' };
export const dynamic = 'force-dynamic';

export default async function CategoriesPage() {
  await requirePermission('categories.manage');
  const [categories, products] = await Promise.all([
    prisma.category.findMany({
      include: { parent: { select: { name: true } }, _count: { select: { products: true, children: true } } },
      orderBy: { name: 'asc' },
    }),
    prisma.product.count(),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Categories"
        description="Group the catalogue for reporting, filtering and merchandising."
        breadcrumbs={[{ label: 'Products', href: '/products' }, { label: 'Categories' }]}
      />
      <CategoriesManager
        categories={categories.map((category) => ({
          id: category.id,
          name: category.name,
          slug: category.slug,
          parentId: category.parentId,
          parentName: category.parent?.name ?? null,
          description: category.description,
          isActive: category.isActive,
          productCount: category._count.products,
          childCount: category._count.children,
        }))}
        totalProducts={products}
      />
    </div>
  );
}
