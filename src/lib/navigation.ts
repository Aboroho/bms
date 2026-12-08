import {
  LayoutDashboard,
  Package,
  Boxes,
  Truck,
  Wallet,
  BookOpen,
  Users,
  Building2,
  Settings,
  FileBarChart,
  Receipt,
  ArrowLeftRight,
  ClipboardList,
  Factory,
  History,
  UserCog,
  BadgeDollarSign,
  CalendarClock,
  Layers,
  BookOpenCheck,
  Scale,
  SlidersHorizontal,
  Workflow,
  ShieldCheck,
  Bell,
  Plus,
  List,
  Landmark,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import type { PermissionCode } from '@/lib/permissions/catalogue';

/** A single navigation destination. Permissions hide the link; pages and actions re-check them. */
export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  permission?: PermissionCode;
  /** Included in the compact mobile tab bar (at most six destinations). */
  mobile?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * Serializable navigation data passed from the server layout to client navigation.
 * Icon components stay on the client; sending them as props would cross the React
 * Server Component boundary as functions and fail serialization.
 */
export interface NavItemSummary {
  label: string;
  href: string;
  mobile?: boolean;
}

export interface NavGroupSummary {
  label: string;
  items: NavItemSummary[];
}

export function toNavGroupSummaries(groups: NavGroup[]): NavGroupSummary[] {
  return groups.map((group) => ({
    label: group.label,
    items: group.items.map(({ label, href, mobile }) => ({ label, href, mobile })),
  }));
}

export function navigationIcon(href: string): LucideIcon {
  const item = NAV_GROUPS.flatMap((group) => group.items).find((candidate) => candidate.href === href);
  return item?.icon ?? LayoutDashboard;
}

/**
 * The ROMS primary navigation. Returns, exchanges and refunds intentionally have no primary
 * menu: they are quantity-level operations on an order details page.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, permission: 'dashboard.view', mobile: true },
    ],
  },
  {
    label: 'Orders',
    items: [
      { label: 'Create Order', href: '/orders/new', icon: Plus, permission: 'orders.create', mobile: true },
      { label: 'Order List', href: '/orders', icon: List, permission: 'orders.view', mobile: true },
      { label: 'Courier Tracking', href: '/courier', icon: Truck, permission: 'courier.view' },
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
      { label: 'Add Purchase', href: '/purchases/new', icon: Plus, permission: 'purchases.manage' },
      { label: 'Purchase List', href: '/purchases', icon: Receipt, permission: 'purchases.view' },
      { label: 'Suppliers', href: '/suppliers', icon: Building2, permission: 'suppliers.view' },
    ],
  },
  {
    label: 'People',
    items: [
      { label: 'Customers', href: '/customers', icon: Users, permission: 'customers.view' },
      { label: 'Employees', href: '/payroll', icon: UserCog, permission: 'payroll.manage' },
    ],
  },
  {
    label: 'Payments',
    items: [
      { label: 'Payment List', href: '/settlements', icon: Wallet, permission: 'payments.view', mobile: true },
    ],
  },
  {
    label: 'Accounting',
    items: [
      { label: 'Accounting Dashboard', href: '/accounting', icon: Landmark, permission: 'accounting.view' },
      { label: 'Chart of Accounts', href: '/accounting/accounts', icon: Layers, permission: 'accounting.view' },
      { label: 'Journal Entries', href: '/accounting/journals', icon: BookOpenCheck, permission: 'accounting.view' },
      { label: 'Expenses', href: '/expenses', icon: BadgeDollarSign, permission: 'expenses.view' },
      { label: 'Supplier Payables', href: '/reports/payables', icon: Receipt, permission: 'reports.view' },
      { label: 'General Ledger', href: '/reports/ledger', icon: BookOpen, permission: 'reports.view' },
      { label: 'Financial Statements', href: '/reports/financials', icon: Scale, permission: 'reports.view' },
      { label: 'Accounting Periods', href: '/accounting/periods', icon: CalendarClock, permission: 'accounting.periods' },
      { label: 'Opening Balances', href: '/accounting/opening-balances', icon: Scale, permission: 'accounting.view' },
      { label: "Owner's Capital", href: '/accounting/owner-movements', icon: Wallet, permission: 'accounting.view' },
      { label: 'Cash Sessions', href: '/cash', icon: Wallet, permission: 'cash.view' },
    ],
  },
  {
    label: 'Insights',
    items: [
      { label: 'Reports', href: '/reports', icon: FileBarChart, permission: 'reports.view' },
      { label: 'Sales Reports', href: '/reports/sales', icon: TrendingUp, permission: 'reports.view' },
      { label: 'Inventory Reports', href: '/reports/inventory', icon: Boxes, permission: 'reports.view' },
      { label: 'Courier Reports', href: '/reports/cod', icon: Truck, permission: 'reports.view' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { label: 'Users', href: '/users', icon: UserCog, permission: 'users.view' },
      { label: 'Roles & Permissions', href: '/users/roles', icon: ShieldCheck, permission: 'roles.view' },
      { label: 'Store Management', href: '/stores', icon: Building2, permission: 'stores.view' },
      { label: 'System Settings', href: '/settings', icon: Settings, permission: 'settings.business' },
      { label: 'Audit History', href: '/audit', icon: History, permission: 'audit.view' },
      { label: 'Notifications', href: '/notifications', icon: Bell },
      { label: 'System Health', href: '/jobs', icon: Workflow, permission: 'jobs.view' },
    ],
  },
];

export function navigationBreadcrumbs(pathname: string): Array<{ label: string; href?: string }> {
  const matches = NAV_GROUPS.flatMap((group) => group.items.map((item) => ({ ...item, group: group.label })))
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .sort((a, b) => b.href.length - a.href.length);
  const match = matches[0];
  const crumbs: Array<{ label: string; href?: string }> = [];
  if (match) {
    if (match.group !== match.label) crumbs.push({ label: match.group });
    crumbs.push({ label: match.label, href: pathname === match.href ? undefined : match.href });
  }
  const remainder = match ? pathname.slice(match.href.length).split('/').filter(Boolean) : pathname.split('/').filter(Boolean);
  for (const segment of remainder) {
    if (segment === 'new') crumbs.push({ label: 'New' });
    else if (segment === 'edit') crumbs.push({ label: 'Edit' });
    else crumbs.push({ label: segment.replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()) });
  }
  return crumbs.length ? crumbs : [{ label: 'Dashboard', href: '/dashboard' }];
}
