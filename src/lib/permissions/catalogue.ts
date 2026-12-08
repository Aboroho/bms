/**
 * Permission catalogue — the single source of truth for authorization.
 *
 * Naming convention: `<module>.<action>` with optional scope suffix:
 *   `.all`  → applies across every store (bypasses StoreAccess)
 *   `.own`  → limited to the user's own records
 * Roles are bundles of these codes, assigned in the seed and editable in the UI.
 */
export const PERMISSIONS = {
  // Dashboard & reports
  'dashboard.view': { module: 'Dashboard', description: 'View the operational dashboard' },
  'reports.view': { module: 'Reports', description: 'View financial and operational reports' },
  'reports.export': { module: 'Reports', description: 'Export report data (CSV)' },

  // Users, roles, security
  'users.view': { module: 'Users', description: 'View staff accounts' },
  'users.manage': { module: 'Users', description: 'Create and edit staff accounts' },
  'users.reset_password': { module: 'Users', description: "Reset another user's password" },
  'roles.view': { module: 'Roles', description: 'View roles and permissions' },
  'roles.manage': { module: 'Roles', description: 'Create roles and change permissions' },
  'audit.view': { module: 'Audit', description: 'View the audit trail' },

  // Stores
  'stores.view': { module: 'Stores', description: 'View stores' },
  'stores.manage': { module: 'Stores', description: 'Create and edit stores' },
  'stores.access.all': { module: 'Stores', description: 'Access data for every store' },

  // Catalogue
  'products.view': { module: 'Catalogue', description: 'View products and variants' },
  'products.manage': { module: 'Catalogue', description: 'Create and edit products and variants' },
  'products.media': { module: 'Catalogue', description: 'Upload and remove product images' },
  'categories.manage': { module: 'Catalogue', description: 'Manage categories, brands and attributes' },
  'pricing.manage': { module: 'Catalogue', description: 'Change prices and discount prices' },

  // Inventory
  'inventory.view': { module: 'Inventory', description: 'View stock levels and movements' },
  'inventory.adjust': { module: 'Inventory', description: 'Post stock adjustments' },
  'inventory.transfer': { module: 'Inventory', description: 'Create and receive store transfers' },
  'inventory.count': { module: 'Inventory', description: 'Perform and post stock counts' },
  'inventory.cost': { module: 'Inventory', description: 'View unit costs and inventory valuation' },
  'production.manage': { module: 'Inventory', description: 'Post production / repacking batches' },

  // Purchasing
  'suppliers.view': { module: 'Purchasing', description: 'View suppliers' },
  'suppliers.manage': { module: 'Purchasing', description: 'Create and edit suppliers' },
  'purchases.view': { module: 'Purchasing', description: 'View purchase orders and receipts' },
  'purchases.manage': { module: 'Purchasing', description: 'Create and edit purchase orders' },
  'purchases.receive': { module: 'Purchasing', description: 'Receive purchased stock' },
  'supplier_payments.manage': { module: 'Purchasing', description: 'Record supplier payments' },

  // Customers
  'customers.view': { module: 'Customers', description: 'View customers' },
  'customers.manage': { module: 'Customers', description: 'Create and edit customers' },

  // Orders
  'orders.view': { module: 'Orders', description: 'View orders' },
  'orders.create': { module: 'Orders', description: 'Create draft orders' },
  'orders.edit': { module: 'Orders', description: 'Edit draft orders' },
  'orders.confirm': { module: 'Orders', description: 'Confirm orders (reserve stock)' },
  'orders.cancel': { module: 'Orders', description: 'Cancel orders' },
  'orders.discount': { module: 'Orders', description: 'Apply order discounts' },
  'orders.update_status': { module: 'Orders', description: 'Advance order status through the workflow' },
  'orders.override_status': { module: 'Orders', description: 'Override status outside the normal workflow (audited)' },
  'orders.line_item_status_override': { module: 'Orders', description: 'Override or resume quantity-level line-item statuses' },
  'orders.update_payment': { module: 'Orders', description: 'Record manual payments against orders' },

  // Courier
  'courier.view': { module: 'Courier', description: 'View consignments' },
  'courier.submit': { module: 'Courier', description: 'Submit orders to the courier' },
  'courier.sync': { module: 'Courier', description: 'Synchronise courier statuses' },
  'courier.override': { module: 'Courier', description: 'Override courier status (audited)' },
  'courier.cancel': { module: 'Courier', description: 'Cancel a courier consignment' },

  // COD settlement
  'payments.view': { module: 'Settlements', description: 'View courier payments and settlements' },
  'payments.sync': { module: 'Settlements', description: 'Synchronise courier payments' },
  'payments.reconcile': { module: 'Settlements', description: 'Manually match payments to orders' },
  'payments.manage': { module: 'Settlements', description: 'Record manual receipts' },

  // Returns / exchanges / refunds
  'returns.view': { module: 'Returns', description: 'View returns, exchanges and refunds' },
  'returns.manage': { module: 'Returns', description: 'Create and process returns' },
  'returns.initiate': { module: 'Returns', description: 'Initiate Return Processing for eligible delivered quantities' },
  'returns.receive': { module: 'Returns', description: 'Receive physical returns and record stock disposition' },
  'returns.inspect': { module: 'Returns', description: 'Inspect returned items' },
  'returns.refund': { module: 'Returns', description: 'Approve and pay refunds' },
  'refunds.record': { module: 'Returns', description: 'Record manual refunds within the refundable balance' },
  'returns.refund_exception': { module: 'Returns', description: 'Refund above the eligible amount (audited)' },
  'exchanges.manage': { module: 'Returns', description: 'Process exchanges' },
  'exchanges.create': { module: 'Returns', description: 'Create an exchange order from an original order' },

  // Accounting
  'accounting.view': { module: 'Accounting', description: 'View the chart of accounts and journals' },
  'accounting.manage': { module: 'Accounting', description: 'Manage the chart of accounts' },
  'accounting.post': { module: 'Accounting', description: 'Post manual journal entries' },
  'accounting.reverse': { module: 'Accounting', description: 'Reverse posted journals' },
  'accounting.periods': { module: 'Accounting', description: 'Lock and reopen accounting periods' },
  'cash.view': { module: 'Cash', description: 'View cash sessions and till variances' },
  'cash.manage': { module: 'Cash', description: 'Open and close cash sessions, record cash movements' },
  'expenses.view': { module: 'Accounting', description: 'View expenses' },
  'expenses.manage': { module: 'Accounting', description: 'Record expenses' },
  'payroll.manage': { module: 'Accounting', description: 'Manage payroll and salaries' },

  // Settings
  'settings.business': { module: 'Settings', description: 'Manage business settings' },
  'settings.channels': { module: 'Settings', description: 'Manage sales channels and payment methods' },
  'settings.expense_categories': { module: 'Settings', description: 'Manage expense categories' },

  // Jobs / integrations
  'jobs.view': { module: 'Jobs', description: 'View background job history' },
  'jobs.run': { module: 'Jobs', description: 'Trigger background jobs manually' },
  'integrations.manage': { module: 'Jobs', description: 'Configure external integrations' },
} as const;

export type PermissionCode = keyof typeof PERMISSIONS;
export const ALL_PERMISSION_CODES = Object.keys(PERMISSIONS) as PermissionCode[];
