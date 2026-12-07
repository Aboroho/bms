import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { ProductForm } from '@/components/products/product-form';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';

export const metadata: Metadata = { title: 'New product' };
export const dynamic = 'force-dynamic';

export default async function NewProductPage() {
  await requirePermission('products.manage');
  const [categories, brands, attributes] = await Promise.all([
    prisma.category.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.brand.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.attribute.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="New product"
        description="A product needs at least one variant. Use variants for sizes, colours or packs."
        breadcrumbs={[{ label: 'Products', href: '/products' }, { label: 'New product' }]}
      />
      <ProductForm categories={categories} brands={brands} attributes={attributes} />
    </div>
  );
}
