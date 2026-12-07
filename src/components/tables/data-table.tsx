'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utilities/cn';

/**
 * Reusable data-table primitives.
 *
 * The table is presentational: pagination, sorting and filtering are performed on the
 * server and arrive via props/URL. What lives here is purely interaction state
 * (row selection, expanded rows, bulk actions).
 */

interface SelectionContextValue {
  selected: Set<string>;
  toggle: (id: string) => void;
  toggleAll: (ids: string[]) => void;
  clear: () => void;
  isSelected: (id: string) => boolean;
}

const SelectionContext = createContext<SelectionContextValue | null>(null);

export function DataTable({
  children,
  className,
  selectable = false,
  ids = [],
  onSelectionChange,
}: {
  children: ReactNode;
  className?: string;
  selectable?: boolean;
  ids?: string[];
  onSelectionChange?: (ids: string[]) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const value = useMemo<SelectionContextValue>(
    () => ({
      selected,
      toggle: (id) => {
        const next = new Set(selected);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setSelected(next);
        onSelectionChange?.(Array.from(next));
      },
      toggleAll: (allIds) => {
        const next = selected.size === allIds.length ? new Set<string>() : new Set(allIds);
        setSelected(next);
        onSelectionChange?.(Array.from(next));
      },
      clear: () => {
        setSelected(new Set());
        onSelectionChange?.([]);
      },
      isSelected: (id) => selected.has(id),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected],
  );

  return (
    <SelectionContext.Provider value={selectable ? value : null}>
      <Table className={className} data-ids={ids.join(',')}>
        {children}
      </Table>
    </SelectionContext.Provider>
  );
}

export function useTableSelection() {
  return useContext(SelectionContext);
}

export function SelectAllCheckbox({ ids }: { ids: string[] }) {
  const context = useTableSelection();
  if (!context) return null;
  const allSelected = ids.length > 0 && ids.every((id) => context.selected.has(id));
  const someSelected = ids.some((id) => context.selected.has(id));
  return (
    <Checkbox
      checked={allSelected ? true : someSelected ? 'indeterminate' : false}
      onCheckedChange={() => context.toggleAll(ids)}
      aria-label="Select all rows"
    />
  );
}

export function RowCheckbox({ id }: { id: string }) {
  const context = useTableSelection();
  if (!context) return null;
  return (
    <Checkbox
      checked={context.selected.has(id)}
      onCheckedChange={() => context.toggle(id)}
      aria-label={`Select row ${id}`}
      onClick={(event) => event.stopPropagation()}
    />
  );
}

/** Bulk action bar; renders only while rows are selected. */
export function BulkActionBar({ children, label = 'selected' }: { children: ReactNode; label?: string }) {
  const context = useTableSelection();
  if (!context || context.selected.size === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-primary/5 px-3 py-2 text-sm">
      <span className="font-medium text-primary">
        {context.selected.size} {label}
      </span>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      <button type="button" onClick={context.clear} className="ml-auto text-xs text-muted-foreground hover:text-foreground">
        Clear selection
      </button>
    </div>
  );
}

/**
 * Expandable row: the detail row renders inline (variants, movements, history) rather
 * than in a modal, as required for the product/inventory tables.
 */
export function ExpandableRow({
  id,
  summary,
  detail,
  colSpan,
  leading,
  isExpanded: controlledExpanded,
  onToggle,
}: {
  id: string;
  summary: ReactNode[];
  detail: ReactNode;
  colSpan: number;
  leading?: ReactNode;
  isExpanded?: boolean;
  onToggle?: (id: string, expanded: boolean) => void;
}) {
  const [internal, setInternal] = useState(false);
  const expanded = controlledExpanded ?? internal;
  const toggle = () => {
    const next = !expanded;
    if (controlledExpanded === undefined) setInternal(next);
    onToggle?.(id, next);
  };

  return (
    <>
      <TableRow className={cn(expanded && 'bg-muted/40')} onClick={toggle}>
        <TableCell className="w-8 cursor-pointer">
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse row' : 'Expand row'}
            className="text-muted-foreground hover:text-foreground"
          >
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
        </TableCell>
        {leading ? <TableCell className="w-8">{leading}</TableCell> : null}
        {summary.map((cell, index) => (
          <TableCell key={index}>{cell}</TableCell>
        ))}
      </TableRow>
      {expanded ? (
        <TableRow className="bg-muted/20 hover:bg-muted/20">
          <TableCell colSpan={colSpan + (leading ? 2 : 1)} className="p-0">
            <div className="border-l-2 border-primary/30 px-4 py-3">{detail}</div>
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}

export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow };
export { Checkbox };
