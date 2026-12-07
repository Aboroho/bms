/**
 * Business settings catalogue.
 *
 * Settings live in the database (BusinessSetting) so an owner can change operational policy
 * without a deploy, but the *keys* are declared here: the settings screen cannot invent new
 * keys, and the defaults below are the policy the system ships with.
 */
export interface SettingDefinition {
  key: string;
  label: string;
  description: string;
  group: 'General' | 'Selling' | 'Fulfilment' | 'Stock' | 'Accounting';
  dataType: 'string' | 'number' | 'boolean';
  defaultValue: string;
  /** Rendered as a select for closed value sets. */
  options?: Array<{ value: string; label: string }>;
}

export const SETTING_GROUPS = ['General', 'Selling', 'Fulfilment', 'Stock', 'Accounting'] as const;

export const SETTING_DEFINITIONS: SettingDefinition[] = [
  {
    key: 'business.name',
    label: 'Business name',
    description: 'Shown on invoices, packing slips and the login screen.',
    group: 'General',
    dataType: 'string',
    defaultValue: 'ROMS',
  },
  {
    key: 'business.phone',
    label: 'Business phone',
    description: 'Printed on customer documents.',
    group: 'General',
    dataType: 'string',
    defaultValue: '',
  },
  {
    key: 'business.address',
    label: 'Business address',
    description: 'Printed on customer documents.',
    group: 'General',
    dataType: 'string',
    defaultValue: '',
  },
  {
    key: 'business.currency',
    label: 'Currency',
    description: 'ISO code used for all amounts. Changing this does not convert historic figures.',
    group: 'General',
    dataType: 'string',
    defaultValue: 'BDT',
  },
  {
    key: 'business.timezone',
    label: 'Timezone',
    description: 'Dates are displayed in this timezone; the database stores UTC.',
    group: 'General',
    dataType: 'string',
    defaultValue: 'Asia/Dhaka',
  },

  {
    key: 'selling.allow_negative_stock',
    label: 'Allow selling without stock',
    description: 'When off, an order cannot be confirmed for a variant the store does not hold.',
    group: 'Selling',
    dataType: 'boolean',
    defaultValue: 'false',
  },
  {
    key: 'selling.low_stock_threshold',
    label: 'Low stock threshold',
    description: 'Default alert level when a product has no explicit reorder point.',
    group: 'Selling',
    dataType: 'number',
    defaultValue: '5',
  },
  {
    key: 'selling.return_window_days',
    label: 'Return window (days)',
    description: 'Returns are refused after this many days from delivery.',
    group: 'Selling',
    dataType: 'number',
    defaultValue: '7',
  },

  {
    key: 'fulfilment.default_courier',
    label: 'Default courier',
    description: 'Provider used when an order is submitted without an explicit choice.',
    group: 'Fulfilment',
    dataType: 'string',
    defaultValue: 'steadfast',
  },
  {
    key: 'fulfilment.require_override_reason',
    label: 'Require a reason for courier overrides',
    description: 'Overrides are always audited; this also forces a written justification.',
    group: 'Fulfilment',
    dataType: 'boolean',
    defaultValue: 'true',
  },

  {
    key: 'stock.count_tolerance',
    label: 'Stock count tolerance',
    description: 'Differences at or below this quantity are ignored when posting a count.',
    group: 'Stock',
    dataType: 'number',
    defaultValue: '0',
  },
  {
    key: 'stock.allow_transfer_shortfall',
    label: 'Allow transfer shortfalls',
    description: 'When off, a transfer must be received in full; when on, shortfalls are written off.',
    group: 'Stock',
    dataType: 'boolean',
    defaultValue: 'true',
  },

  {
    key: 'accounting.inventory_method',
    label: 'Inventory costing',
    description: 'Weighted average is the only supported method; kept explicit for the audit.',
    group: 'Accounting',
    dataType: 'string',
    defaultValue: 'WEIGHTED_AVERAGE',
  },
  {
    key: 'accounting.require_period_for_postings',
    label: 'Require an open period',
    description: 'When on, postings without a matching accounting period are rejected.',
    group: 'Accounting',
    dataType: 'boolean',
    defaultValue: 'false',
  },
];

export const SETTING_BY_KEY = new Map(SETTING_DEFINITIONS.map((definition) => [definition.key, definition]));
