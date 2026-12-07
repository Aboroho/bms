'use client';

import { Fragment, useState } from 'react';
import { Check, Pencil, Plus, Tags, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState } from '@/components/ui/empty-state';
import { useAction } from '@/lib/utilities/use-action';
import { saveBrandAction } from '@/server/actions/product-actions';

export function BrandsManager({
  brands,
}: {
  brands: Array<{ id: string; name: string; isActive: boolean; productCount: number }>;
}) {
  const { execute, busyKey } = useAction();
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');

  const save = async (id?: string) => {
    if (name.trim().length < 2) return;
    const result = await execute(() => saveBrandAction({ id, name: name.trim() }), { key: id ?? 'new' });
    if (result.ok) {
      setEditing(null);
      setCreating(false);
      setName('');
    }
  };

  return (
    <Card>
      <div className="flex items-center justify-between border-b p-3">
        <span className="text-sm">
          <span className="font-medium">{brands.length}</span> brands
        </span>
        <Button size="sm" onClick={() => { setCreating(true); setEditing(null); setName(''); }}>
          <Plus className="size-4" /> New brand
        </Button>
      </div>

      {creating ? (
        <div className="flex items-end gap-2 border-b bg-muted/30 p-3">
          <div className="flex-1 space-y-1">
            <Label className="text-xs">Brand name</Label>
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Aarong" autoFocus />
          </div>
          <Button size="sm" onClick={() => save()} loading={busyKey === 'new'}>
            <Check className="size-3.5" /> Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
            <X className="size-3.5" />
          </Button>
        </div>
      ) : null}

      {brands.length === 0 && !creating ? (
        <EmptyState icon={Tags} title="No brands yet" description="Brands are optional but make supplier reporting easier." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Brand</TableHead>
              <TableHead>Products</TableHead>
              <TableHead>State</TableHead>
              <TableHead className="w-16" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {brands.map((brand) => (
              <Fragment key={brand.id}>
                <TableRow>
                  <TableCell className="text-sm font-medium">{brand.name}</TableCell>
                  <TableCell>
                    <Badge variant={brand.productCount > 0 ? 'default' : 'muted'}>{brand.productCount}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={brand.isActive ? 'success' : 'muted'}>{brand.isActive ? 'Active' : 'Inactive'}</Badge>
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => {
                        setEditing(brand.id);
                        setCreating(false);
                        setName(brand.name);
                      }}
                      aria-label={`Edit ${brand.name}`}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
                {editing === brand.id ? (
                  <TableRow>
                    <TableCell colSpan={4} className="p-0">
                      <div className="flex items-end gap-2 bg-muted/30 p-3">
                        <div className="flex-1 space-y-1">
                          <Label className="text-xs">Brand name</Label>
                          <Input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
                        </div>
                        <Button size="sm" onClick={() => save(brand.id)} loading={busyKey === brand.id}>
                          <Check className="size-3.5" /> Save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                          <X className="size-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}
