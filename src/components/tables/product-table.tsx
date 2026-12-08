'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Archive, ChevronDown, ChevronRight, Package, Pencil } from 'lucide-react';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Money } from '@/components/shared/money';
import { formatMoney, formatQty } from '@/lib/formatting/money';
import { archiveProductAction } from '@/server/actions/product-actions';
import { cn } from '@/lib/utilities/cn';

export interface ProductRow {
  id: string;
  name: string;
  sku: string;
  imageUrl: string | null;
  category: string | null;
  brand: string | null;
  status: string;
  isActive: boolean;
  hasVariants: boolean;
  basePrice: string;
  baseDiscountPrice: string | null;
  baseCost: string;
  lowStockAlert: string | null;
  onHand: number;
  stockValue: number;
  isLowStock: boolean;
  updatedAt: string;
  variants: Array<{
    id: string;
    sku: string;
    barcode: string | null;
    name: string | null;
    attributes: string;
    price: string;
    cost: string;
    onHand: number;
    reserved: number;
    onOrder: number;
    isActive: boolean;
  }>;
}

/**
 * Products table with inline variant expansion (one row per product, variants nested) so
 * operators can see stock per variant without leaving the list.
 */
export function ProductTable({ rows, canManage, showStock }: { rows: ProductRow[]; canManage: boolean; showStock: boolean }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [archiveTarget, setArchiveTarget] = useState<ProductRow | null>(null);
  const router = useRouter();

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allExpanded = rows.length > 0 && rows.every((row) => expanded.has(row.id));

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8">
              <button
                type="button"
                onClick={() => setExpanded(allExpanded ? new Set() : new Set(rows.map((r) => r.id)))}
                className="text-muted-foreground hover:text-foreground"
                aria-label={allExpanded ? 'Collapse all variants' : 'Expand all variants'}
              >
                {allExpanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              </button>
            </TableHead>
            <TableHead>Product</TableHead>
            <TableHead>Category</TableHead>
            <TableHead className="text-right">Price</TableHead>
            {showStock ? <TableHead className="text-right">Available</TableHead> : null}
            {showStock ? <TableHead className="text-right">Stock value</TableHead> : null}
            <TableHead className="text-center">Variants</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-20" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const isOpen = expanded.has(row.id);
            const available = row.variants.reduce((acc, v) => acc + Math.max(0, v.onHand - v.reserved), 0);
            return (
              <Fragment key={row.id}>
                <TableRow className={cn(isOpen && 'bg-muted/40')}>
                  <TableCell>
                    <button
                      type="button"
                      onClick={() => toggle(row.id)}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? 'Hide variants' : 'Show variants'}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                    </button>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {row.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={row.imageUrl} alt="" className="size-9 rounded border object-cover" />
                      ) : (
                        <div className="grid size-9 place-items-center rounded border bg-muted">
                          <Package className="size-4 text-muted-foreground" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <Link href={`/products/${row.id}`} className="block truncate text-sm font-medium hover:text-primary hover:underline">
                          {row.name}
                        </Link>
                        <p className="text-2xs text-muted-foreground">
                          {row.sku}
                          {row.brand ? ` · ${row.brand}` : ''}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{row.category ?? '—'}</TableCell>
                  <TableCell className="text-right">
                    <Money value={row.baseDiscountPrice ?? row.basePrice} />
                    {row.baseDiscountPrice ? (
                      <span className="block text-2xs text-muted-foreground line-through">
                        {formatMoney(row.basePrice)}
                      </span>
                    ) : null}
                  </TableCell>
                  {showStock ? (
                    <TableCell className="text-right">
                      <span className={cn('tabular', available <= 0 ? 'text-destructive' : row.isLowStock ? 'text-warning' : '')}>
                        {formatQty(available)}
                      </span>
                      {row.isLowStock ? <span className="block text-2xs text-warning">low</span> : null}
                    </TableCell>
                  ) : null}
                  {showStock ? (
                    <TableCell className="text-right text-xs">
                      <Money value={row.stockValue} muted />
                    </TableCell>
                  ) : null}
                  <TableCell className="text-center">
                    <Badge variant="muted">{row.variants.length}</Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-0.5">
                      <StatusBadge status={row.status} />
                      {!row.isActive ? <span className="text-2xs text-muted-foreground">inactive</span> : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    {canManage ? (
                      <div className="flex items-center gap-1">
                        <Button asChild variant="ghost" size="icon-sm" aria-label={`Edit ${row.name}`}>
                          <Link href={`/products/${row.id}`}>
                            <Pencil className="size-3.5" />
                          </Link>
                        </Button>
                        {row.status !== 'ARCHIVED' ? (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Archive ${row.name}`}
                            onClick={() => setArchiveTarget(row)}
                          >
                            <Archive className="size-3.5 text-muted-foreground" />
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>

                {isOpen ? (
                  <TableRow className="bg-muted/20 hover:bg-muted/20">
                    <TableCell />
                    <TableCell colSpan={showStock ? 7 : 5} className="p-0">
                      <div className="border-l-2 border-primary/30 px-3 py-2">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-2xs uppercase tracking-wide text-muted-foreground">
                              <th className="py-1 pr-3 text-left font-semibold">Variant</th>
                              <th className="py-1 pr-3 text-left font-semibold">SKU</th>
                              <th className="py-1 pr-3 text-left font-semibold">Barcode</th>
                              <th className="py-1 pr-3 text-right font-semibold">Price</th>
                              <th className="py-1 pr-3 text-right font-semibold">Cost</th>
                              {showStock ? <th className="py-1 pr-3 text-right font-semibold">On hand</th> : null}
                              {showStock ? <th className="py-1 pr-3 text-right font-semibold">Reserved</th> : null}
                              {showStock ? <th className="py-1 pr-3 text-right font-semibold">Available</th> : null}
                              <th className="py-1 text-right font-semibold">Sold</th>
                            </tr>
                          </thead>
                          <tbody>
                            {row.variants.map((variant) => (
                              <tr key={variant.id} className="border-t border-border/50">
                                <td className="py-1.5 pr-3">
                                  {variant.name ?? (variant.attributes || 'Default')}
                                  {!variant.isActive ? <Badge variant="muted" className="ml-1">inactive</Badge> : null}
                                </td>
                                <td className="py-1.5 pr-3 font-mono text-2xs">{variant.sku}</td>
                                <td className="py-1.5 pr-3 font-mono text-2xs text-muted-foreground">{variant.barcode ?? '—'}</td>
                                <td className="py-1.5 pr-3 text-right tabular">{formatMoney(variant.price)}</td>
                                <td className="py-1.5 pr-3 text-right tabular text-muted-foreground">{formatMoney(variant.cost)}</td>
                                {showStock ? <td className="py-1.5 pr-3 text-right tabular">{formatQty(variant.onHand)}</td> : null}
                                {showStock ? <td className="py-1.5 pr-3 text-right tabular text-muted-foreground">{formatQty(variant.reserved)}</td> : null}
                                {showStock ? (
                                  <td className="py-1.5 pr-3 text-right tabular">
                                    {formatQty(Math.max(0, variant.onHand - variant.reserved))}
                                  </td>
                                ) : null}
                                <td className="py-1.5 text-right tabular text-muted-foreground">{variant.onOrder}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <div className="mt-2 flex items-center justify-between">
                          <span className="text-2xs text-muted-foreground">
                            Base cost {formatMoney(row.baseCost)}
                            {row.lowStockAlert ? ` · alert at ${formatQty(row.lowStockAlert)}` : ''}
                          </span>
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/products/${row.id}`}>Open product</Link>
                          </Button>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell />
                  </TableRow>
                ) : null}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>

      <ConfirmDialog
        open={!!archiveTarget}
        onOpenChange={(open) => !open && setArchiveTarget(null)}
        title={`Archive ${archiveTarget?.name ?? 'product'}?`}
        description="Archived products cannot be sold. Historical orders, stock movements and reports keep their snapshots."
        confirmLabel="Archive product"
        variant="warning"
        onConfirm={async () => {
          if (!archiveTarget) return;
          const result = await archiveProductAction(archiveTarget.id);
          if (result.ok) {
            toast.success(result.message ?? 'Product archived.');
            setArchiveTarget(null);
            router.refresh();
          } else {
            toast.error(result.message);
          }
        }}
      />
    </>
  );
}
