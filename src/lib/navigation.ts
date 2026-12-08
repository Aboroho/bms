import {
  LayoutDashboard,
  Package,
  Boxes,
  ShoppingCart,
  Truck,
  Wallet,
  Undo2,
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
  Vault,
  BookOpenCheck,
  Scale,
  SlidersHorizontal,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { PermissionCode } from '@/lib/permissions/catalogue';

/**
 * Navigation model. Items declare the permission(s) that reveal them; the sidebar filters
 * on the server before rendering, and every route re-checks on the server as well.
 */
export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  permission?: PermissionCode;
  /** Hidden on small screens to keep the primary mobile nav short. */
  mobile?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * Serializable projection of the nav model that may cross the server → client
 * boundary. Lucide icons are plain functions, and React refuses to serialize
 * function values in client-component props ("Functions cannot be passed
 * directly to Client Components"). The server passes the permission-filtered
 * skeleton (`NavItemView`/`NavGroupView`, no `icon`) and client components
 * re-attach the icon with `NAV_ICONS`.
 */
export type NavItemView = Omit<NavItem, 'icon'>;
export type NavGroupView = { label: string; items: NavItemView[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, permission: 'dashboard.view', mobile: true },
      { label: 'Reports', href: '/reports', icon: FileBarChart, permission: 'reports.view', mobile: true },
    ],
  },
  {
    label: 'Selling',
    items: [
      { label: 'Orders', href: '/orders', icon: ShoppingCart, permission: 'orders.view', mobile: true },
      { label: 'Customers', href: '/customers', icon: Users, permission: 'customers.view' },
      { label: 'Returns & Exchanges', href: '/returns', icon: Undo2, permission: 'returns.view', mobile: true },
      { label: 'Exchanges', href: '/returns/exchanges', icon: ArrowLeftRight, permission: 'returns.view' },
    ],
  },
  {
    label: 'Fulfilment',
    items: [
      { label: 'Courier', href: '/courier', icon: Truck, permission: 'courier.view', mobile: true },
      { label: 'Settlements', href: '/settlements', icon: Wallet, permission: 'payments.view' },
    ],
  },
  {
    label: 'Stock',
    items: [
      { label: 'Products', href: '/products', icon: Package, permission: 'products.view', mobile: true },
      { label: 'Inventory', href: '/inventory', icon: Boxes, permission: 'inventory.view' },
      { label: 'Adjustments', href: '/inventory/adjustments', icon: SlidersHorizontal, permission: 'inventory.adjust' },
      { label: 'Transfers', href: '/inventory/transfers', icon: ArrowLeftRight, permission: 'inventory.transfer' },
      { label: 'Stock Counts', href: '/inventory/counts', icon: ClipboardList, permission: 'inventory.count' },
      { label: 'Production', href: '/inventory/production', icon: Factory, permission: 'production.manage' },
    ],
  },
  {
    label: 'Buying',
    items: [
      { label: 'Purchases', href: '/purchases', icon: Receipt, permission: 'purchases.view' },
      { label: 'Suppliers', href: '/suppliers', icon: Building2, permission: 'suppliers.view' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { label: 'Accounting', href: '/accounting', icon: BookOpen, permission: 'accounting.view' },
      { label: 'Chart of Accounts', href: '/accounting/accounts', icon: Layers, permission: 'accounting.view' },
      { label: 'Journals', href: '/accounting/journals', icon: BookOpenCheck, permission: 'accounting.view' },
      { label: 'Expenses', href: '/expenses', icon: BadgeDollarSign, permission: 'expenses.view' },
      { label: 'Opening Balances', href: '/accounting/opening-balances', icon: Scale, permission: 'accounting.view' },
      { label: "Owner's Capital", href: '/accounting/owner-movements', icon: Wallet, permission: 'accounting.view' },
      { label: 'Payroll', href: '/payroll', icon: Users, permission: 'payroll.manage' },
      { label: 'Cash Sessions', href: '/cash', icon: Vault, permission: 'cash.view' },
      { label: 'Periods', href: '/accounting/periods', icon: CalendarClock, permission: 'accounting.periods' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { label: 'Stores', href: '/stores', icon: Building2, permission: 'stores.view' },
      { label: 'Staff & Roles', href: '/users', icon: UserCog, permission: 'users.view' },
      { label: 'Audit Trail', href: '/audit', icon: History, permission: 'audit.view' },
      { label: 'Background Jobs', href: '/jobs', icon: Workflow, permission: 'jobs.view' },
      { label: 'Settings', href: '/settings', icon: Settings, permission: 'settings.business' },
    ],
  },
];

/** href → icon lookup for use inside client components. */
export const NAV_ICONS: ReadonlyMap<string, LucideIcon> = new Map(
  NAV_GROUPS.flatMap((group) => group.items).map((item) => [item.href, item.icon]),
);

/**
 * Permission-filtered, serialization-safe projection of `NAV_GROUPS` for the
 * client nav components: items without a matching permission are dropped,
 * empty groups are removed, and `icon` (a function) is stripped so the value
 * can cross the server → client boundary without React throwing
 * "Functions cannot be passed directly to Client Components".
 */
export function toNavGroupsView(isAllowed: (permission?: PermissionCode) => boolean): NavGroupView[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items
      .filter((item) => isAllowed(item.permission))
      .map(({ icon: _icon, ...item }) => item),
  })).filter((group) => group.items.length > 0);
}
