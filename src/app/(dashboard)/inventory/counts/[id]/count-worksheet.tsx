'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CheckCircle2, Filter, Save, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { saveStockCountAction, postStockCountAction } from '@/server/actions/count-actions';
import { formatMoney, formatQty } from '@/lib/formatting/money';
import { cn } from '@/lib/utilities/cn';

interface CountItem {
  itemId: string;
  variantId: string;
  productName: string;
  sku: string;
  variantLabel: string;
  systemQty: string;
  countedQty: string;
  unitCost: string;
}

type VarianceFilter = 'all' | 'variance' | 'uncounted' | 'zero';

/**
 * Counting worksheet. Quantities are typed against a mobile keyboard; the variance, its
 * money value and a running shrinkage total update immediately so the counter can see the
 * impact before posting.
 */
export function CountWorksheet({
  countId,
  reference,
  status,
  items,
  canPost,
}: {
  countId: string;
  reference: string;
  status: string;
  items: CountItem[];
  canPost: boolean;
}) {
  const router = useRouter();
  const [quantities, setQuantities] = useState<Record<string, string>>(
    Object.fromEntries(items.map((item) => [item.itemId, item.countedQty])),
  );
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<VarianceFilter>('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [postOpen, setPostOpen] = useState(false);
  const readOnly = status !== 'DRAFT';

  const rows = useMemo(() => {
    return items
      .map((item) => {
        const counted = quantities[item.itemId] ?? '';
        const numericCounted = Number(counted === '' ? item.systemQty : counted);
        const system = Number(item.systemQty);
        const variance = numericCounted - system;
        return {
          ...item,
          counted,
          system,
          variance,
          varianceValue: variance * Number(item.unitCost),
          isCounted: touched.has(item.itemId),
        };
      })
      .filter((row) => {
        if (search) {
          const needle = search.toLowerCase();
          if (!row.productName.toLowerCase().includes(needle) && !row.sku.toLowerCase().includes(needle)) return false;
        }
        if (filter === 'variance') return row.variance !== 0;
        if (filter === 'uncounted') return !row.isCounted;
        if (filter === 'zero') {
          // Expected-but-not-found: book says stock exists, counted zero
          return row.system > 0 && Number(row.counted) === 0;
        }
        return true;
      });
  }, [items, quantities, touched, filter, search]);

  const stats = useMemo(() => {
    let varianceLines = 0;
    let shrinkageUnits = 0;
    let surplusUnits = 0;
    let shrinkageValue = 0;
    let surplusValue = 0;
    let units = 0;
    for (const item of items) {
      const counted = Number(quantities[item.itemId] === '' ? item.systemQty : quantities[item.itemId]);
      const system = Number(item.systemQty);
      const variance = counted - system;
      units += counted;
      if (variance !== 0) {
        varianceLines += 1;
        if (variance < 0) {
          shrinkageUnits += Math.abs(variance);
          shrinkageValue += Math.abs(variance) * Number(item.unitCost);
        } else {
          surplusUnits += variance;
          surplusValue += variance * Number(item.unitCost);
        }
      }
    }
    return {
      varianceLines,
      shrinkageUnits,
      surplusUnits,
      shrinkageValue,
      surplusValue,
      units,
      netValue: surplusValue - shrinkageValue,
      countedLines: touched.size,
    };
  }, [items, quantities, touched]);

  const save = async () => {
    setBusy('save');
    const result = await saveStockCountAction({
      countId,
      items: items.map((item) => ({ itemId: item.itemId, countedQty: quantities[item.itemId] === '' ? '0' : quantities[item.itemId] })),
    });
    setBusy(null);
    if (result.ok) {
      toast.success(result.message ?? 'Saved.');
      router.refresh();
    } else {
      toast.error(result.message);
    }
  };

  const post = async (reason: string) => {
    // Save first so the posted variances match what is on screen.
    const saved = await saveStockCountAction({
      countId,
      items: items.map((item) => ({ itemId: item.itemId, countedQty: quantities[item.itemId] === '' ? '0' : quantities[item.itemId] })),
    });
    if (!saved.ok) {
      toast.error(saved.message);
      throw new Error(saved.message);
    }
    setBusy('post');
    const result = await postStockCountAction(countId, reason);
    setBusy(null);
    if (!result.ok) {
      toast.error(result.message);
      throw new Error(result.message);
    }
    toast.success(result.message ?? 'Count posted.');
    router.refresh();
  };

  const setAllSystem = () => {
    setQuantities(Object.fromEntries(items.map((item) => [item.itemId, item.systemQty])));
    setTouched(new Set());
    toast.success('Reset all lines to the book quantity.');
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-3">
            <p className="text-2xs text-muted-foreground">Lines counted</p>
            <p className="mt-0.5 text-xl font-semibold tabular">
              {stats.countedLines}
              <span className="text-sm font-normal text-muted-foreground"> / {items.length}</span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-2xs text-muted-foreground">Variance lines</p>
            <p className={cn('mt-0.5 text-xl font-semibold tabular', stats.varianceLines > 0 && 'text-warning')}>
              {stats.varianceLines}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-2xs text-muted-foreground">Shrinkage</p>
            <p className={cn('mt-0.5 text-xl font-semibold tabular', stats.shrinkageUnits > 0 && 'text-destructive')}>
              {formatQty(stats.shrinkageUnits)}
              <span className="ml-1 text-xs font-normal text-muted-foreground">({formatMoney(stats.shrinkageValue)})</span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <p className="text-2xs text-muted-foreground">Surplus</p>
            <p className="mt-0.5 text-xl font-semibold tabular text-success">
              {formatQty(stats.surplusUnits)}
              <span className="ml-1 text-xs font-normal text-muted-foreground">({formatMoney(stats.surplusValue)})</span>
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-2.5">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Find product or SKU"
              className="h-9 w-full pl-8 sm:w-56"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <Filter className="size-3.5 text-muted-foreground" />
            <Select
              value={filter}
              onChange={(event) => setFilter(event.target.value as VarianceFilter)}
              className="h-9 w-[170px] text-xs"
              aria-label="Filter lines"
            >
              <option value="all">All lines</option>
              <option value="variance">Only variances</option>
              <option value="uncounted">Not yet counted</option>
              <option value="zero">Counted zero (missing)</option>
            </Select>
          </div>
          {!readOnly ? (
            <Button variant="ghost" size="sm" onClick={setAllSystem}>
              Reset to book qty
            </Button>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            {!readOnly ? (
              <Button variant="outline" size="sm" onClick={save} loading={busy === 'save'}>
                <Save className="size-3.5" /> Save progress
              </Button>
            ) : null}
            {canPost ? (
              <Button size="sm" onClick={() => setPostOpen(true)} disabled={busy === 'post'}>
                <CheckCircle2 className="size-4" /> Post count
              </Button>
            ) : null}
          </div>
        </div>

        <div className="max-h-[65vh] overflow-auto scrollbar-thin">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-background">
              <tr className="border-b text-2xs uppercase tracking-wide text-muted-foreground">
                <th className="px-3 py-2 text-left font-semibold">Product</th>
                <th className="px-3 py-2 text-right font-semibold">Book</th>
                <th className="px-3 py-2 text-right font-semibold">Counted</th>
                <th className="px-3 py-2 text-right font-semibold">Variance</th>
                <th className="px-3 py-2 text-right font-semibold">Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-10 text-center text-sm text-muted-foreground">
                    No lines match this filter.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const varianceLabel = row.variance === 0 ? '0' : row.variance > 0 ? `+${formatQty(row.variance)}` : formatQty(row.variance);
                  return (
                    <tr
                      key={row.itemId}
                      className={cn(
                        'border-b last:border-0',
                        row.variance !== 0 && 'bg-warning/[0.04]',
                        row.system > 0 && Number(row.counted) === 0 && 'bg-destructive/[0.06]',
                      )}
                    >
                      <td className="px-3 py-1.5">
                        <p className="text-sm">{row.productName}</p>
                        <p className="text-2xs text-muted-foreground">
                          {row.sku}
                          {row.variantLabel ? ` · ${row.variantLabel}` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-1.5 text-right tabular text-muted-foreground">{formatQty(row.system)}</td>
                      <td className="w-28 px-3 py-1.5">
                        <Input
                          value={row.counted}
                          onChange={(event) => {
                            setQuantities({ ...quantities, [row.itemId]: event.target.value.replace(/[^\d.]/g, '') });
                            setTouched(new Set(touched).add(row.itemId));
                          }}
                          disabled={readOnly}
                          className="h-8 text-right tabular"
                          inputMode="decimal"
                          aria-label={`Counted quantity for ${row.productName}`}
                          placeholder={formatQty(row.system)}
                        />
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <Badge variant={row.variance === 0 ? 'muted' : row.variance > 0 ? 'success' : 'destructive'}>
                          {varianceLabel}
                        </Badge>
                      </td>
                      <td
                        className={cn(
                          'px-3 py-1.5 text-right tabular text-xs',
                          row.variance < 0 ? 'text-destructive' : row.variance > 0 ? 'text-success' : 'text-muted-foreground',
                        )}
                      >
                        {row.variance === 0 ? '—' : formatMoney(row.varianceValue)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            {items.length} line(s) · {formatQty(stats.units)} units counted
          </span>
          <span>
            Net variance value{' '}
            <span className={cn('font-semibold tabular', stats.netValue < 0 ? 'text-destructive' : stats.netValue > 0 ? 'text-success' : '')}>
              {formatMoney(stats.netValue)}
            </span>
          </span>
        </div>
      </Card>

      <ConfirmDialog
        open={postOpen}
        onOpenChange={setPostOpen}
        title={`Post count ${reference}?`}
        description={`${stats.varianceLines} variance line(s) will be adjusted. Shrinkage of ${formatMoney(stats.shrinkageValue)} is posted to the loss account and cannot be reversed — only corrected with a new adjustment.`}
        confirmLabel="Post and adjust stock"
        variant="warning"
        requireReason
        reasonLabel="Reason for the variance"
        minReasonLength={5}
        reasonPlaceholder="e.g. Cycle count — miscount on inward shipment"
        onConfirm={post}
      />
    </div>
  );
}
