'use client';

import { Fragment, useState } from 'react';
import { Pencil, Plus, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState } from '@/components/ui/empty-state';
import { useAction } from '@/lib/utilities/use-action';
import { saveCategoryAction } from '@/server/actions/product-actions';
import { FolderTree } from 'lucide-react';

interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  parentName: string | null;
  description: string | null;
  isActive: boolean;
  productCount: number;
  childCount: number;
}

export function CategoriesManager({ categories, totalProducts }: { categories: CategoryItem[]; totalProducts: number }) {
  const { execute, busyKey } = useAction();
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', parentId: '', description: '' });

  const startCreate = () => {
    setCreating(true);
    setEditing(null);
    setForm({ name: '', parentId: '', description: '' });
  };

  const startEdit = (category: CategoryItem) => {
    setCreating(false);
    setEditing(category.id);
    setForm({ name: category.name, parentId: category.parentId ?? '', description: category.description ?? '' });
  };

  const save = async (id?: string) => {
    if (form.name.trim().length < 2) return;
    const result = await execute(
      () => saveCategoryAction({ id, name: form.name.trim(), parentId: form.parentId || null, description: form.description || null }),
      { key: id ?? 'new' },
    );
    if (result.ok) {
      setEditing(null);
      setCreating(false);
      setForm({ name: '', parentId: '', description: '' });
    }
  };

  const renderForm = (id?: string) => (
    <div className="space-y-2 border-b bg-muted/30 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label className="text-xs">Name</Label>
          <Input
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            placeholder="e.g. Panjabi"
            autoFocus
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Parent category</Label>
          <Select value={form.parentId} onChange={(event) => setForm({ ...form, parentId: event.target.value })}>
            <option value="">Top level</option>
            {categories
              .filter((category) => category.id !== id && !category.parentId)
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
          </Select>
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label className="text-xs">Description</Label>
          <Textarea
            value={form.description}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
            rows={2}
            placeholder="Optional"
          />
        </div>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => save(id)} loading={busyKey === (id ?? 'new')}>
          <Check className="size-3.5" /> Save
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setEditing(null);
            setCreating(false);
          }}
        >
          <X className="size-3.5" /> Cancel
        </Button>
      </div>
    </div>
  );

  return (
    <Card>
      <div className="flex items-center justify-between border-b p-3">
        <div className="text-sm">
          <span className="font-medium">{categories.length}</span> categories ·{' '}
          <span className="font-medium">{totalProducts}</span> products
        </div>
        <Button size="sm" onClick={startCreate}>
          <Plus className="size-4" /> New category
        </Button>
      </div>

      {creating ? renderForm() : null}

      {categories.length === 0 && !creating ? (
        <EmptyState
          icon={FolderTree}
          title="No categories yet"
          description="Categories keep the catalogue browsable and let reports group sales by product family."
          action={
            <Button size="sm" onClick={startCreate}>
              Create the first category
            </Button>
          }
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Parent</TableHead>
              <TableHead>Products</TableHead>
              <TableHead>Sub-categories</TableHead>
              <TableHead>State</TableHead>
              <TableHead className="w-16" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {categories.map((category) => (
              <Fragment key={category.id}>
                <TableRow>
                  <TableCell>
                    <p className={category.parentId ? 'pl-4 text-sm' : 'text-sm font-medium'}>
                      {category.parentId ? '↳ ' : ''}
                      {category.name}
                    </p>
                    <p className="text-2xs text-muted-foreground">/{category.slug}</p>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{category.parentName ?? '—'}</TableCell>
                  <TableCell>
                    <Badge variant={category.productCount > 0 ? 'default' : 'muted'}>{category.productCount}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={category.childCount > 0 ? 'secondary' : 'muted'}>{category.childCount}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={category.isActive ? 'success' : 'muted'}>{category.isActive ? 'Active' : 'Inactive'}</Badge>
                  </TableCell>
                  <TableCell>
                    <Button variant="ghost" size="icon-sm" onClick={() => startEdit(category)} aria-label={`Edit ${category.name}`}>
                      <Pencil className="size-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
                {editing === category.id ? (
                  <TableRow>
                    <TableCell colSpan={6} className="p-0">
                      {renderForm(category.id)}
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
