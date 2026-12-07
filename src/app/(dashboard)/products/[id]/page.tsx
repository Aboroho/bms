import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Boxes, History } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { ProductForm, type ProductFormValues } from '@/components/products/product-form';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Money, Qty } from '@/components/shared/money';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Edit product' };
export const dynamic = 'force-dynamic';

export default async function ProductDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('products.view');
  const { id } = await params;

  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      category: true,
      brand: true,
      images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], include: { mediaFile: true } },
      variants: {
        orderBy: { sortOrder: 'asc' },
        include: {
          attributes: { include: { attribute: true }, orderBy: { sortOrder: 'asc' } },
          inventory: {
            include: { store: { select: { name: true, code: true } } },
            where: session.canAccessAllStores ? undefined : { storeId: { in: session.accessibleStoreIds } },
          },
        },
      },
    },
  });

  if (!product) notFound();

  const [categories, brands, attributes, movements] = await Promise.all([
    prisma.category.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.brand.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.attribute.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.inventoryMovement.findMany({
      where: { variantId: { in: product.variants.map((v) => v.id) } },
      orderBy: { createdAt: 'desc' },
      take: 15,
      include: { store: { select: { code: true } }, variant: { select: { sku: true } } },
    }),
  ]);

  const initial: ProductFormValues = {
    id: product.id,
    name: product.name,
    sku: product.sku,
    categoryId: product.categoryId ?? '',
    brandId: product.brandId ?? '',
    description: product.description ?? '',
    basePrice: String(product.basePrice),
    baseDiscountPrice: product.baseDiscountPrice ? String(product.baseDiscountPrice) : '',
    baseCost: String(product.baseCost),
    unitOfMeasure: product.unitOfMeasure,
    lowStockAlert: product.lowStockAlert ? String(product.lowStockAlert) : '',
    status: product.status,
    isActive: product.isActive,
    hasVariants: product.hasVariants,
    variants: product.variants.map((variant) => ({
      id: variant.id,
      sku: variant.sku,
      name: variant.name ?? '',
      priceOverride: variant.priceOverride ? String(variant.priceOverride) : '',
      discountPriceOverride: variant.discountPriceOverride ? String(variant.discountPriceOverride) : '',
      costOverride: variant.costOverride ? String(variant.costOverride) : '',
      barcode: variant.barcode ?? '',
      isActive: variant.isActive,
      attributes: variant.attributes.map((a) => ({ attributeId: a.attributeId, value: a.value })),
    })),
    images: product.images.map((image) => ({
      mediaId: image.mediaFileId,
      externalUrl: image.externalUrl,
      altText: image.altText,
      preview: image.externalUrl ?? (image.mediaFileId ? `/api/media/${image.mediaFileId}` : undefined),
    })),
  };

  const canManage = session.permissionCodes.includes('products.manage') || session.roleCodes.includes('ADMIN');
  const totalOnHand = product.variants.reduce(
    (acc, variant) => acc + variant.inventory.reduce((sum, balance) => sum + Number(balance.quantityOnHand), 0),
    0,
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={product.name}
        description={`${product.sku} · ${product.category?.name ?? 'Uncategorised'} · updated ${formatStamp(product.updatedAt)}`}
        breadcrumbs={[{ label: 'Products', href: '/products' }, { label: product.name }]}
        actions={
          <>
            <StatusBadge status={product.status} />
            <Button asChild variant="outline" size="sm">
              <Link href="/products">
                <ArrowLeft className="size-4" /> All products
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/inventory?variant=${product.variants[0]?.id ?? ''}`}>
                <Boxes className="size-4" /> Stock
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total on hand</p>
            <p className="mt-1 text-2xl font-semibold tabular">
              <Qty value={totalOnHand} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Variants</p>
            <p className="mt-1 text-2xl font-semibold tabular">{product.variants.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Selling price</p>
            <p className="mt-1 text-2xl font-semibold tabular">
              <Money value={product.baseDiscountPrice ?? product.basePrice} />
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {canManage ? (
            <ProductForm initial={initial} categories={categories} brands={brands} attributes={attributes} />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>Variants</CardTitle>
                <CardDescription>Read-only view — your role cannot edit products.</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>SKU</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead className="text-right">On hand</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {product.variants.map((variant) => (
                      <TableRow key={variant.id}>
                        <TableCell className="font-mono text-xs">{variant.sku}</TableCell>
                        <TableCell>{variant.name ?? '—'}</TableCell>
                        <TableCell className="text-right">
                          <Money value={variant.priceOverride ?? product.basePrice} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Qty value={variant.inventory.reduce((sum, b) => sum + Number(b.quantityOnHand), 0)} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Stock by store</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {product.variants.map((variant) => (
                <div key={variant.id} className="space-y-1">
                  <p className="flex items-center gap-1.5 text-xs font-medium">
                    {variant.sku}
                    {variant.attributes.length > 0 ? (
                      <Badge variant="muted">{variant.attributes.map((a) => `${a.attribute.name}: ${a.value}`).join(', ')}</Badge>
                    ) : null}
                  </p>
                  {variant.inventory.length === 0 ? (
                    <p className="text-2xs text-muted-foreground">No stock records in your stores.</p>
                  ) : (
                    <ul className="space-y-1">
                      {variant.inventory.map((balance) => (
                        <li key={balance.id} className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-muted-foreground">{balance.store.name}</span>
                          <span className="tabular">
                            <Qty value={balance.quantityOnHand} />
                            {Number(balance.quantityReserved) > 0 ? (
                              <span className="text-muted-foreground"> ({balance.quantityReserved.toString()} reserved)</span>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5">
                <History className="size-4" /> Recent movements
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 px-0 pb-2">
              {movements.length === 0 ? (
                <p className="px-4 text-xs text-muted-foreground">No stock movements yet.</p>
              ) : (
                <ul className="divide-y">
                  {movements.map((movement) => (
                    <li key={movement.id.toString()} className="flex items-center justify-between gap-2 px-4 py-1.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{movement.type.replaceAll('_', ' ').toLowerCase()}</p>
                        <p className="text-2xs text-muted-foreground">
                          {movement.store.code} · {movement.variant.sku} · {formatStamp(movement.createdAt)}
                        </p>
                      </div>
                      <span className="tabular shrink-0">{Number(movement.quantity) > 0 ? '+' : ''}{movement.quantity.toString()}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
