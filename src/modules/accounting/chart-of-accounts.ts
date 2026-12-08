/**
 * Default chart of accounts.
 *
 * Codes follow a simple, conventional block numbering so that reports and journal
 * mappings stay readable:
 *   1xxx assets   2xxx liabilities   3xxx equity   4xxx income   5xxx expenses
 *
 * Sri Lankan/Bangladeshi retail practice is followed loosely; the structure is what
 * matters, and the seed keeps it editable except for system accounts used by the
 * automatic journal mappings below (marked isSystem).
 */
export interface AccountSeed {
  code: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE' | 'CONTRA_ASSET' | 'CONTRA_INCOME';
  normalBalance: 'DEBIT' | 'CREDIT';
  parentCode?: string;
  isSystem?: boolean;
  isGroup?: boolean;
  description?: string;
}

export const CHART_OF_ACCOUNTS: AccountSeed[] = [
  // ---------------- Assets
  { code: '1000', name: 'Assets', type: 'ASSET', normalBalance: 'DEBIT', isGroup: true, isSystem: true },
  { code: '1010', name: 'Cash in Hand', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1015', name: 'Cash in Transit', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true, description: 'Cash collected by store, not yet banked' },
  { code: '1020', name: 'bKash', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1021', name: 'Nagad', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1022', name: 'Rocket', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1030', name: 'Bank — Current Account', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1040', name: 'Card / POS Receivable', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1100', name: 'Accounts Receivable', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1110', name: 'Courier Receivable — Steadfast', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true, description: 'COD cash with the courier, not yet settled' },
  { code: '1150', name: 'Employee Advances', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1200', name: 'Inventory', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true, description: 'Stock at weighted average cost' },
  { code: '1210', name: 'Inventory in Transit', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', description: 'Stock dispatched between stores', isSystem: true },
  { code: '1220', name: 'Damaged / Obsolete Stock', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1300', name: 'Prepaid Expenses', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000', isSystem: true },
  { code: '1400', name: 'Furniture & Fixtures', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000' },
  { code: '1410', name: 'Computer & Equipment', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000' },
  { code: '1420', name: 'Leasehold Improvements', type: 'ASSET', normalBalance: 'DEBIT', parentCode: '1000' },
  { code: '1450', name: 'Accumulated Depreciation', type: 'CONTRA_ASSET', normalBalance: 'CREDIT', parentCode: '1000' },

  // ---------------- Liabilities
  { code: '2000', name: 'Liabilities', type: 'LIABILITY', normalBalance: 'CREDIT', isGroup: true, isSystem: true },
  { code: '2010', name: 'Accounts Payable — Suppliers', type: 'LIABILITY', normalBalance: 'CREDIT', parentCode: '2000', isSystem: true },
  { code: '2020', name: 'Goods Received Not Invoiced', type: 'LIABILITY', normalBalance: 'CREDIT', parentCode: '2000' },
  { code: '2100', name: 'Payroll Payable', type: 'LIABILITY', normalBalance: 'CREDIT', parentCode: '2000', isSystem: true },
  { code: '2150', name: 'Customer Refunds Payable', type: 'LIABILITY', normalBalance: 'CREDIT', parentCode: '2000', isSystem: true },
  { code: '2160', name: 'Courier Payments Held for Review', type: 'LIABILITY', normalBalance: 'CREDIT', parentCode: '2000', isSystem: true, description: 'Received from courier but not yet matched to orders' },
  { code: '2200', name: 'VAT / Tax Payable', type: 'LIABILITY', normalBalance: 'CREDIT', parentCode: '2000', isSystem: true },
  { code: '2300', name: 'Loans Payable', type: 'LIABILITY', normalBalance: 'CREDIT', parentCode: '2000', isSystem: true },

  // ---------------- Equity
  { code: '3000', name: 'Equity', type: 'EQUITY', normalBalance: 'CREDIT', isGroup: true, isSystem: true },
  { code: '3010', name: "Owner's Capital", type: 'EQUITY', normalBalance: 'CREDIT', parentCode: '3000', isSystem: true },
  { code: '3020', name: "Owner's Drawings", type: 'EQUITY', normalBalance: 'DEBIT', parentCode: '3000', isSystem: true },
  { code: '3100', name: 'Retained Earnings', type: 'EQUITY', normalBalance: 'CREDIT', parentCode: '3000', isSystem: true },
  { code: '3200', name: 'Opening Balance Equity', type: 'EQUITY', normalBalance: 'CREDIT', parentCode: '3000', isSystem: true },

  // ---------------- Income
  { code: '4000', name: 'Revenue', type: 'INCOME', normalBalance: 'CREDIT', isGroup: true, isSystem: true },
  { code: '4010', name: 'Sales Revenue — Online', type: 'INCOME', normalBalance: 'CREDIT', parentCode: '4000', isSystem: true },
  { code: '4011', name: 'Sales Revenue — In Store', type: 'INCOME', normalBalance: 'CREDIT', parentCode: '4000', isSystem: true },
  { code: '4012', name: 'Sales Revenue — Preorder', type: 'INCOME', normalBalance: 'CREDIT', parentCode: '4000', isSystem: true },
  { code: '4020', name: 'Delivery Income', type: 'INCOME', normalBalance: 'CREDIT', parentCode: '4000', isSystem: true },
  { code: '4030', name: 'Exchange / Restocking Fees', type: 'INCOME', normalBalance: 'CREDIT', parentCode: '4000', isSystem: true },
  { code: '4040', name: 'Scrap / Damaged Stock Sales', type: 'INCOME', normalBalance: 'CREDIT', parentCode: '4000' },
  { code: '4100', name: 'Sales Returns', type: 'CONTRA_INCOME', normalBalance: 'DEBIT', parentCode: '4000', isSystem: true },
  { code: '4110', name: 'Sales Discounts', type: 'CONTRA_INCOME', normalBalance: 'DEBIT', parentCode: '4000', isSystem: true },

  // ---------------- Expenses
  { code: '5000', name: 'Expenses', type: 'EXPENSE', normalBalance: 'DEBIT', isGroup: true, isSystem: true },
  { code: '5001', name: 'Cost of Goods Sold', type: 'EXPENSE', normalBalance: 'DEBIT', parentCode: '5000', isSystem: true },
  { code: '5010', name: 'Cost of Goods Sold — Damaged Write-off', type: 'EXPENSE', normalBalance: 'DEBIT', parentCode: '5000', isSystem: true },
  { code: '5020', name: 'Inventory Adjustment Loss', type: 'EXPENSE', normalBalance: 'DEBIT', parentCode: '5000', isSystem: true },
  { code: '5030', name: 'Inventory Adjustment Gain', type: 'EXPENSE', normalBalance: 'CREDIT', parentCode: '5000', isSystem: true },
  { code: '5100', name: 'Courier Charges', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true, description: 'Delivery charges billed by the courier' },
  { code: '5110', name: 'COD Collection Fees', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true, description: 'Cash-on-delivery handling fee charged by the courier' },
  { code: '5120', name: 'Courier Other Deductions', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5130', name: 'Courier Discrepancy / Shortfall', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5200', name: 'Rent', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5210', name: 'Utilities — Electricity, Water, Gas', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5220', name: 'Internet & Telephone', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5230', name: 'Salaries & Wages', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5240', name: 'Freight & Transport Inbound', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true, description: 'Inbound charges allocated to inventory (cleared at receipt)' },
  { code: '5250', name: 'Marketing & Advertising', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5260', name: 'Packaging Materials', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5270', name: 'Office Supplies', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5280', name: 'Repairs & Maintenance', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5290', name: 'Professional & Legal Fees', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5300', name: 'Bank Charges', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5310', name: 'Mobile Banking Charges', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  {
    code: '5320',
    name: 'Cash Over / Short',
    type: 'EXPENSE',
    normalBalance: 'DEBIT',
    isSystem: true,
    description: 'Till variances: a debit balance is a shortage, a credit balance is an overage',
  },
  { code: '5325', name: 'Software & Subscriptions', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5330', name: 'Depreciation', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
  { code: '5390', name: 'Miscellaneous Expense', type: 'EXPENSE', normalBalance: 'DEBIT', isSystem: true },
];

/** System account codes used by automatic journal mappings (never delete these). */
export const ACC = {
  CASH: '1010',
  PAYROLL_PAYABLE: '2100',
  CASH_IN_TRANSIT: '1015',
  BKASH: '1020',
  NAGAD: '1021',
  ROCKET: '1022',
  BANK: '1030',
  RECEIVABLE: '1100',
  COURIER_RECEIVABLE: '1110',
  INVENTORY: '1200',
  INVENTORY_IN_TRANSIT: '1210',
  DAMAGED_STOCK: '1220',
  ACCOUNTS_PAYABLE: '2010',
  REFUNDS_PAYABLE: '2150',
  COURIER_HELD: '2160',
  OWNER_CAPITAL: '3010',
  OWNER_DRAWINGS: '3020',
  RETAINED_EARNINGS: '3100',
  OPENING_BALANCE_EQUITY: '3200',
  SALES_ONLINE: '4010',
  SALES_IN_STORE: '4011',
  SALES_PREORDER: '4012',
  DELIVERY_INCOME: '4020',
  EXCHANGE_INCOME: '4030',
  SALES_RETURNS: '4100',
  SALES_DISCOUNTS: '4110',
  COGS: '5001',
  COGS_DAMAGED: '5010',
  ADJUSTMENT_LOSS: '5020',
  ADJUSTMENT_GAIN: '5030',
  COURIER_CHARGES: '5100',
  COD_FEES: '5110',
  COURIER_OTHER: '5120',
  COURIER_DISCREPANCY: '5130',
  FREIGHT_INBOUND: '5240',
  SALARIES: '5230',
  CASH_OVER_SHORT: '5320',
  MISCELLANEOUS: '5390',
} as const;

export type AccountCode = (typeof ACC)[keyof typeof ACC] | string;

/** Revenue account by order type. */
export function salesAccountForOrderType(orderType: 'ONLINE' | 'IN_STORE' | 'PREORDER' | 'EXCHANGE'): string {
  switch (orderType) {
    case 'IN_STORE':
      return ACC.SALES_IN_STORE;
    case 'PREORDER':
      return ACC.SALES_PREORDER;
    default:
      return ACC.SALES_ONLINE;
  }
}

/** Cash/bank account by payment method kind. */
export function cashAccountForMethod(kind: string | null | undefined): string {
  switch ((kind ?? '').toUpperCase()) {
    case 'BKASH':
      return ACC.BKASH;
    case 'NAGAD':
      return ACC.NAGAD;
    case 'ROCKET':
      return ACC.ROCKET;
    case 'CARD':
    case 'BANK_TRANSFER':
      return ACC.BANK;
    case 'COURIER_COD':
      return ACC.COURIER_RECEIVABLE;
    default:
      return ACC.CASH;
  }
}
