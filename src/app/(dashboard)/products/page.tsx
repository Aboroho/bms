import type { Metadata } from 'next';
import Link from 'next/link';
import { FolderTree, Package, Plus, Tags } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { FilterSelect } from '@/components/shared/filter-select';
import { Pagination } from '@/components/shared/pagination';
import { Money, Qty } from '@/components/shared/money';
import { StatusBadge, Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ProductTable, type ProductRow } from '@/components/tables/product-table';
import { requireAuth, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getEnum, getInt, getString, pageToSkip } from '@/lib/http/params';
import type { Prisma } from '@prisma/client';

export const metadata: Metadata = { title: 'Products' };
export const dynamic = 'force-dynamic';

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireAuth();
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const query = getString(params, 'q');
  const status = getEnum(params, 'status', ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const);
  const categoryId = getString(params, 'category');
  const brandId = getString(params, 'brand');
  const stockFilter = getEnum(params, 'stock', ['low', 'out', 'in'] as const);
  const storeId = session.activeStoreId;

  const where: Prisma.ProductWhereInput = {
    ...(status ? { status } : { status: { not: 'ARCHIVED' } }),
    ...(categoryId ? { categoryId } : {}),
    ...(brandId ? { brandId } : {}),
    ...(query
      ? {
          OR: [
            { name: { contains: query } },
            { sku: { contains: query } },
            { variants: { some: { sku: { contains: query } } } },
            { variants: { some: { barcode: { contains: query } } } },
          ],
        }
      : {}),
    ...(stockFilter && storeId
      ? stockFilter === 'out'
        ? { variants: { some: { inventory: { some: { storeId, quantityOnHand: { lte: 0 } } } } } }
        : stockFilter === 'in'
          ? { variants: { some: { inventory: { some: { storeId, quantityOnHand: { gt: 0 } } } } } }
          : {}
      : {}),
  };

  const [total, products, categories, brands] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        category: { select: { name: true } },
        brand: { select: { name: true } },
        images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { mediaFileId: true, externalUrl: true } },
        variants: {
          orderBy: { sortOrder: 'asc' },
          include: {
            attributes: { include: { attribute: { select: { name: true } } }, orderBy: { sortOrder: 'asc' } },
            inventory: storeId ? { where: { storeId } } : { take: 0 },
            _count: { select: { orderItems: true } },
          },
        },
      },
    }),
    prisma.category.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.brand.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);

  const rows: ProductRow[] = products.map((product) => {
    const totalOnHand = product.variants.reduce(
      (acc, variant) => acc + Number(variant.inventory[0]?.quantityOnHand ?? 0),
      0,
    );
    const value = product.variants.reduce((acc, variant) => acc + Number(variant.inventory[0]?.inventoryValue ?? 0), 0);
    const low = product.lowStockAlert
      ? product.variants.some((variant) => {
          const balance = variant.inventory[0];
          return balance ? Number(balance.quantityOnHand) <= Number(product.lowStockAlert) : false;
        })
      : false;
    return {
      id: product.id,
      name: product.name,
      sku: product.sku,
      imageUrl: product.images[0]
        ? (product.images[0].externalUrl ?? (product.images[0].mediaFileId ? `/api/media/${product.images[0].mediaFileId}` : null))
        : null,
      category: product.category?.name ?? null,
      brand: product.brand?.name ?? null,
      status: product.status,
      isActive: product.isActive,
      hasVariants: product.hasVariants,
      basePrice: String(product.basePrice),
      baseDiscountPrice: product.baseDiscountPrice ? String(product.baseDiscountPrice) : null,
      baseCost: String(product.baseCost),
      lowStockAlert: product.lowStockAlert ? String(product.lowStockAlert) : null,
      onHand: totalOnHand,
      stockValue: value,
      isLowStock: low,
      updatedAt: product.updatedAt.toISOString(),
      variants: product.variants.map((variant) => ({
        id: variant.id,
        sku: variant.sku,
        name: variant.name,
        attributes: variant.attributes.map((a) => `${a.attribute.name}: ${a.value}`).join(', '),
        price: String(variant.priceOverride ?? product.basePrice),
        cost: String(variant.costOverride ?? product.baseCost),
        onHand: variant.inventory[0] ? Number(variant.inventory[0].quantityOnHand) : 0,
        reserved: variant.inventory[0] ? Number(variant.inventory[0].quantityReserved) : 0,
        onOrder: variant._count.orderItems,
        isActive: variant.isActive,
      })),
    };
  });

  const pageCount = Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE));
  const canManage = hasPermission(session, 'products.manage');

  return (
    <div className="space-y-4">
      <PageHeader
        title="Products"
        description={storeId ? 'Stock shown for the active store.' : 'Select a store to see stock levels.'}
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Products' }]}
        actions={
          <>
            {hasPermission(session, 'categories.manage') ? (
              <>
                <Button asChild variant="outline" size="sm">
                  <Link href="/products/categories">
                    <FolderTree className="size-4" /> Categories
                  </Link>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <Link href="/products/brands">
                    <Tags className="size-4" /> Brands
                  </Link>
                </Button>
              </>
            ) : null}
            {canManage ? (
              <Button asChild size="sm">
                <Link href="/products/new">
                  <Plus className="size-4" /> New product
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <SearchInput placeholder="Name, product SKU or variant SKU/barcode" className="w-full sm:w-80" />
          <FilterSelect
            paramName="status"
            placeholder="Active & draft"
            options={[
              { value: 'ACTIVE', label: 'Active' },
              { value: 'DRAFT', label: 'Draft' },
              { value: 'ARCHIVED', label: 'Archived' },
            ]}
            className="w-[140px]"
          />
          <FilterSelect
            paramName="category"
            placeholder="All categories"
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
            className="w-[160px]"
          />
          <FilterSelect
            paramName="brand"
            placeholder="All brands"
            options={brands.map((b) => ({ value: b.id, label: b.name }))}
            className="w-[150px]"
          />
          {storeId ? (
            <FilterSelect
              paramName="stock"
              placeholder="All stock"
              options={[
                { value: 'in', label: 'In stock' },
                { value: 'low', label: 'Low stock' },
                { value: 'out', label: 'Out of stock' },
              ]}
              className="w-[140px]"
            />
          ) : null}
          <span className="ml-auto text-xs text-muted-foreground">{total.toLocaleString()} product(s)</span>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={Package}
            title={query || status ? 'No products match these filters' : 'No products yet'}
            description={
              query
                ? 'Try a different name, SKU or barcode.'
                : 'Add your first product — each needs at least one variant, even if it has no options.'
            }
            action={
              canManage ? (
                <Button asChild size="sm">
                  <Link href="/products/new">Add a product</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ProductTable rows={rows} canManage={canManage} showStock={!!storeId} />
        )}

        {rows.length > 0 ? (
          <Pagination
            page={page}
            pageCount={pageCount}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/products"
            searchParams={Object.fromEntries(
              Object.entries(params).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]),
            )}
          />
        ) : null}
      </Card>
    </div>
  );
}
