'use client';

import { useState } from 'react';
import { Check, Plus, SlidersHorizontal, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState } from '@/components/ui/empty-state';
import { useAction } from '@/lib/utilities/use-action';
import { createAttributeAction, setAttributeActiveAction } from '@/server/actions/product-actions';

export interface AttributeRow {
  id: string;
  name: string;
  isActive: boolean;
  values: string[];
}

export function AttributesManager({ attributes }: { attributes: AttributeRow[] }) {
  const { execute, busyKey } = useAction();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');

  const create = async () => {
    if (name.trim().length === 0) return;
    const result = await execute(() => createAttributeAction(name), { key: 'create' });
    if (result.ok) {
      setName('');
      setCreating(false);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
        <div>
          <p className="text-sm font-medium">{attributes.length} attribute(s)</p>
          <p className="text-2xs text-muted-foreground">Attribute values come from product variant options currently in use.</p>
        </div>
        <Button size="sm" onClick={() => setCreating(true)}>
          <Plus className="size-4" /> New attribute
        </Button>
      </div>

      {creating ? (
        <div className="flex flex-col gap-2 border-b bg-muted/30 p-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1">
            <Label htmlFor="attribute-name" className="text-xs">Attribute name</Label>
            <Input id="attribute-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Color, Size, Material" autoFocus />
          </div>
          <Button size="sm" onClick={create} loading={busyKey === 'create'}><Check className="size-3.5" /> Save</Button>
          <Button size="sm" variant="ghost" onClick={() => { setCreating(false); setName(''); }} aria-label="Cancel"><X className="size-3.5" /></Button>
        </div>
      ) : null}

      {attributes.length === 0 && !creating ? (
        <EmptyState icon={SlidersHorizontal} title="No attributes yet" description="Create reusable attributes such as Color, Size or Material, then assign values while editing product variants." />
      ) : (
        <div className="divide-y">
          {attributes.map((attribute) => (
            <div key={attribute.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium">{attribute.name}</p>
                  <Badge variant={attribute.isActive ? 'success' : 'muted'}>{attribute.isActive ? 'Active' : 'Inactive'}</Badge>
                </div>
                <p className="mt-1 text-2xs text-muted-foreground">
                  Values in use: {attribute.values.length ? attribute.values.join(', ') : 'none yet'}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                loading={busyKey === attribute.id}
                onClick={() => execute(() => setAttributeActiveAction(attribute.id, !attribute.isActive), { key: attribute.id })}
              >
                {attribute.isActive ? 'Deactivate' : 'Activate'}
              </Button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
