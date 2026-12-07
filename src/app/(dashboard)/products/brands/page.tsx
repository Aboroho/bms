import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { BrandsManager } from './brands-manager';

export const metadata: Metadata = { title: 'Brands' };
export const dynamic = 'force-dynamic';

export default async function BrandsPage() {
  await requirePermission('categories.manage');
  const brands = await prisma.brand.findMany({
    include: { _count: { select: { products: true } } },
    orderBy: { name: 'asc' },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Brands"
        description="Optional brand grouping used for filtering and supplier comparison."
        breadcrumbs={[{ label: 'Products', href: '/products' }, { label: 'Brands' }]}
      />
      <BrandsManager
        brands={brands.map((brand) => ({ id: brand.id, name: brand.name, isActive: brand.isActive, productCount: brand._count.products }))}
      />
    </div>
  );
}
