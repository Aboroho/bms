import {
  Activity,
  Archive,
  ArrowLeftRight,
  BadgeDollarSign,
  Banknote,
  BookOpen,
  BookOpenCheck,
  Boxes,
  Building2,
  CalendarClock,
  ChartNoAxesCombined,
  ClipboardList,
  CreditCard,
  FileBarChart,
  Factory,
  History,
  LayoutDashboard,
  Package,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Truck,
  Undo2,
  UserCog,
  Users,
  Vault,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { PermissionCode } from '@/lib/permissions/catalogue';

/** Navigation is a view of permissions, not an authorization boundary. */
export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  permission?: PermissionCode;
  mobile?: boolean;
  children?: NavItem[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, permission: 'dashboard.view', mobile: true }],
  },
  {
    label: 'Orders',
    items: [
      { label: 'Create Order', href: '/orders/new', icon: ShoppingCart, permission: 'orders.create' },
      { label: 'Order List', href: '/orders', icon: ClipboardList, permission: 'orders.view', mobile: true },
      { label: 'Bulk Order Entry', href: '/orders/bulk', icon: Archive, permission: 'orders.create' },
      { label: 'Dispatch Queue', href: '/dispatch', icon: Truck, permission: 'orders.view' },
      { label: 'Courier Tracking', href: '/courier/tracking', icon: Activity, permission: 'courier.view' },
    ],
  },
  {
    label: 'Catalog',
    items: [
      { label: 'Products', href: '/products', icon: Package, permission: 'products.view', mobile: true },
      { label: 'Inventory', href: '/inventory', icon: Boxes, permission: 'inventory.view', mobile: true },
      { label: 'Store Transfers', href: '/inventory/transfers', icon: ArrowLeftRight, permission: 'inventory.transfer' },
      { label: 'Inventory Adjustments', href: '/inventory/adjustments', icon: SlidersHorizontal, permission: 'inventory.adjust' },
      { label: 'Stock Counts', href: '/inventory/counts', icon: ClipboardList, permission: 'inventory.count' },
      { label: 'Production', href: '/inventory/production', icon: Factory, permission: 'production.manage' },
    ],
  },
  {
    label: 'Purchasing',
    items: [
      { label: 'Purchase List', href: '/purchases', icon: Receipt, permission: 'purchases.view' },
      { label: 'Add Purchase', href: '/purchases/new', icon: ShoppingCart, permission: 'purchases.manage' },
      { label: 'Suppliers', href: '/suppliers', icon: Building2, permission: 'suppliers.view' },
    ],
  },
  {
    label: 'People',
    items: [
      { label: 'Customers', href: '/customers', icon: Users, permission: 'customers.view', mobile: true },
      { label: 'Employees', href: '/employees', icon: UserCog, permission: 'payroll.manage' },
    ],
  },
  {
    label: 'Payments',
    items: [
      { label: 'Payment List', href: '/settlements', icon: Banknote, permission: 'payments.view' },
      { label: 'Add Payment', href: '/settlements/new', icon: CreditCard, permission: 'payments.sync' },
      { label: 'Payment Reconciliation', href: '/settlements/reconciliation', icon: BadgeDollarSign, permission: 'payments.reconcile' },
    ],
  },
  {
    label: 'Accounting',
    items: [
      { label: 'Accounting Dashboard', href: '/accounting', icon: BookOpen, permission: 'accounting.view' },
      { label: 'Chart of Accounts', href: '/accounting/accounts', icon: Boxes, permission: 'accounting.view' },
      { label: 'Journal Entries', href: '/accounting/journals', icon: BookOpenCheck, permission: 'accounting.view' },
      { label: 'Expenses', href: '/expenses', icon: BadgeDollarSign, permission: 'expenses.view' },
      { label: 'Supplier Payables', href: '/reports/payables', icon: Receipt, permission: 'reports.view' },
      { label: 'General Ledger', href: '/reports/ledger', icon: BookOpen, permission: 'reports.view' },
      { label: 'Trial Balance', href: '/accounting/trial-balance', icon: ChartNoAxesCombined, permission: 'accounting.view' },
      { label: 'Profit & Loss', href: '/accounting/profit-loss', icon: ChartNoAxesCombined, permission: 'accounting.view' },
      { label: 'Balance Sheet', href: '/accounting/balance-sheet', icon: ChartNoAxesCombined, permission: 'accounting.view' },
      { label: 'Accounting Periods', href: '/accounting/periods', icon: CalendarClock, permission: 'accounting.periods' },
      { label: 'Cash Sessions', href: '/cash', icon: Vault, permission: 'cash.view' },
      { label: 'Payroll', href: '/payroll', icon: Users, permission: 'payroll.manage' },
    ],
  },
  {
    label: 'Insights',
    items: [
      { label: 'Reports', href: '/reports', icon: FileBarChart, permission: 'reports.view', mobile: true },
      { label: 'Sales Reports', href: '/reports/sales', icon: ChartNoAxesCombined, permission: 'reports.view' },
      { label: 'Order Reports', href: '/reports/orders', icon: ClipboardList, permission: 'reports.view' },
      { label: 'Inventory Reports', href: '/reports/inventory', icon: Boxes, permission: 'reports.view' },
      { label: 'Purchase Reports', href: '/reports/purchases', icon: Receipt, permission: 'reports.view' },
      { label: 'Courier Reports', href: '/reports/courier', icon: Truck, permission: 'reports.view' },
      { label: 'Payment Reports', href: '/reports/payments', icon: Banknote, permission: 'reports.view' },
      { label: 'Expense Reports', href: '/reports/expenses', icon: BadgeDollarSign, permission: 'reports.view' },
      { label: 'Store-wise Profitability', href: '/reports/profitability', icon: ChartNoAxesCombined, permission: 'reports.view' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { label: 'Users', href: '/users', icon: Users, permission: 'users.view' },
      { label: 'Roles & Permissions', href: '/users/roles', icon: ShieldCheck, permission: 'roles.view' },
      { label: 'Store Management', href: '/stores', icon: Building2, permission: 'stores.view' },
      { label: 'Catalog Settings', href: '/catalog-settings', icon: Settings, permission: 'categories.manage', children: [
        { label: 'Categories', href: '/products/categories', icon: Boxes, permission: 'categories.manage' },
        { label: 'Brands', href: '/products/brands', icon: Building2, permission: 'categories.manage' },
        { label: 'Attributes', href: '/products/attributes', icon: SlidersHorizontal, permission: 'categories.manage' },
      ] },
      { label: 'System Settings', href: '/settings', icon: Settings, permission: 'settings.business' },
      { label: 'Audit History', href: '/audit', icon: History, permission: 'audit.view' },
      { label: 'Notifications', href: '/notifications', icon: Undo2, permission: 'dashboard.view' },
      { label: 'System Health', href: '/system/health', icon: Activity, permission: 'jobs.view' },
      { label: 'Backup Management', href: '/system/backups', icon: Archive, permission: 'settings.business' },
      { label: 'Background Jobs', href: '/jobs', icon: Workflow, permission: 'jobs.view' },
    ],
  },
];

export function flattenNavigation(groups: NavGroup[]) {
  const flatten = (item: NavItem): NavItem[] => [item, ...(item.children ?? []).flatMap(flatten)];
  return groups.flatMap((group) => group.items.flatMap(flatten));
}

/**
 * Rebuild the visible navigation in the client from serializable hrefs. Navigation items carry
 * Lucide component references, which must stay in the client bundle rather than cross the
 * Server Component → Client Component boundary as props.
 */
export function filterNavigationByHrefs(groups: NavGroup[], visibleHrefs: readonly string[]): NavGroup[] {
  const visible = new Set(visibleHrefs);
  const filterItem = (item: NavItem): NavItem | null => {
    const children = item.children?.map(filterItem).filter((child): child is NavItem => child !== null) ?? [];
    return visible.has(item.href) || children.length > 0 ? { ...item, children } : null;
  };

  return groups
    .map((group) => ({
      ...group,
      items: group.items.map(filterItem).filter((item): item is NavItem => item !== null),
    }))
    .filter((group) => group.items.length > 0);
}

export function labelForPath(pathname: string) {
  const matching = flattenNavigation(NAV_GROUPS)
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
  if (matching) return matching.label;
  if (pathname.startsWith('/orders/')) return 'Order details';
  if (pathname.startsWith('/products/')) return 'Product details';
  if (pathname.startsWith('/customers/')) return 'Customer details';
  if (pathname.startsWith('/purchases/')) return 'Purchase details';
  if (pathname.startsWith('/suppliers/')) return 'Supplier details';
  if (pathname.startsWith('/settlements/')) return 'Payment details';
  if (pathname.startsWith('/returns/')) return 'Return details';
  return 'Workspace';
}
