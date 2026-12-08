# ROMS UI workflow and implementation record

This document records how the ROMS interface maps to the version 3.0 UI workflow specification, what each implementation milestone changes, and which external/runtime checks remain environment-dependent.

The existing business SRS remains the authority for calculations, permissions, accounting and transaction integrity. The UI specification controls navigation, layout and interaction. Where the existing implementation conflicts with the current specification, the current specification takes priority.

## Milestone 1 — Application shell, navigation and global search

Status: implemented; commit created separately for this milestone.

### Navigation

The primary sidebar is now organised into the requested operational groups:

- Overview
- Orders
- Catalog
- Purchasing
- People
- Payments
- Accounting
- Insights
- Administration

Returns, exchanges and refunds do not have a primary sidebar destination. They belong to the original order details workspace.

The desktop sidebar can be collapsed to an icon rail. Its state and the expanded/collapsed state of navigation groups are retained in browser local storage, so navigating does not unexpectedly reset the operator's workspace. The mobile drawer and five-destination bottom navigation remain available.

The header now contains:

- mobile navigation control;
- desktop sidebar collapse/expand control;
- ROMS home link;
- automatic breadcrumbs, using the most specific matching destination;
- global search;
- current-store selector;
- notifications;
- user/profile/logout menu.

Breadcrumbs are derived from the actual route. For example, `/orders/new` is `Orders → Create Order`, while `/orders/<id>` is `Orders → Order List → <record>`.

### Global search

The header search opens a keyboard-accessible dialog and supports `Ctrl+K` / `Command+K`. It queries the real database after two characters are entered and groups results by record type.

Implemented record types:

- orders (order number, customer, phone and variant SKU);
- customers (name, phone and customer code);
- products and variants (title, base SKU, variant SKU, barcode and variant name);
- suppliers;
- purchases;
- Steadfast courier payments;
- courier consignments/tracking references;
- return references.

`GET /api/search` performs authorization independently for each entity. Store-restricted users are scoped in the database query for orders, purchases, courier consignments, payments and returns. Results never disclose records from a module the user cannot read. Opening a result navigates to its real details page.

### Behaviour and quality

- Search has explicit loading, empty, no-results and error states.
- Requests are debounced and superseded requests are aborted.
- Search results respect backend permissions rather than relying on menu visibility.
- Navigation tests now verify the most-specific breadcrumb and the absence of a primary returns/exchanges menu.
- Page-authorisation tests recognise the shared report gate used by report pages and preserve the personal, session-only notification screen.

### Verification

Run for this milestone:

```bash
npm run verify:all
npm run build
```

Live browser/database verification requires `DATABASE_URL` and a seeded database, as described in the README. No fake search results are used when the database is unavailable.

## Milestone 2 — Quantity-aware orders, returns, exchanges and refunds

Status: implemented and committed separately for this milestone. The database migration is included but must be applied to each environment with `prisma migrate deploy`; it was not applied to a live database in the sandbox because no MySQL server was available.

### Order list and order workspace

- The order list now has real expandable rows. Expanding an order shows its actual line items, quantity-status portions, delivery address, reference order, expected versus actual COD and return count without leaving the list.
- The list supports the existing search, status/payment/allocation/type filters plus newest, oldest, highest-total and lowest-total sorting. Filtering, sorting and pagination are database-backed.
- New orders are created in **Pending**. The operator can confirm immediately when required; confirmation reserves stock and places the order On Hold if any line is short. **Save as draft** creates a real Draft order, while historical Draft records remain supported.
- The full order workspace shows quantity portions beside each original line, with Inherited or Manual provenance, return disposition where relevant, and append-only quantity-status history.
- Order-level status changes update inherited portions only. A manual quantity override is never silently overwritten. Authorised operators can split a portion, record a manual status with a reason, or resume inherited behaviour.
- Delivery can be recorded for all remaining quantities or as a true partial delivery. Partial delivery recognises only the handed-over sales, delivery income and COGS, leaves the remainder in courier custody, and makes only those delivered quantities return-eligible. The final delivery true-ups rounding so lifetime recognised amounts equal the original order.

### Product selector and catalogue identifiers

- The order builder now uses an e-commerce-style product selector: a large desktop dialog and a full-screen mobile dialog.
- The selector remains open while products are accumulated. Base products are listed first; expanding a product reveals its real active variants, SKU/barcode, price and store availability.
- Adding an existing variant increments its existing cart line instead of creating a duplicate. The server also merges duplicate variant lines and rejects conflicting manual prices for the same variant.
- New product variants receive generated SKU and barcode values. Both remain editable, and automatic generation stops as soon as the operator edits the field. Existing variant identifiers are not rewritten.
- Catalogue pricing remains inherited from the base product unless an explicit variant override exists. Order-line manual prices and order discounts are resolved and audited by the server.

### Returns from the original order

Returns, exchanges and refunds remain absent from the primary sidebar. Their entry point is the original Delivered or Partially Delivered order.

1. The operator chooses **Process Return**, selects only eligible delivered quantities, and records a reason.
2. The selected quantity portions move to **Return Processing**. Ordered quantities and original order lines are unchanged, and no inventory movement occurs.
3. The return appears on the original order with requested, physically received and outstanding quantities.
4. **Receive Returned Item** records physical receipt and an immediate disposition for the received quantity: Sellable, Damaged or Non-Sellable.
5. Only Sellable quantities increase available inventory. Damaged and Non-Sellable quantities are recorded in their own bins and are never offered for sale.
6. Partial receipts are supported. Each receipt has its own idempotency key, stock movements and sales-return accounting source, so retrying cannot restock twice.

The legacy “mark received, then inspect/restock” endpoint is intentionally disabled. Inspection without physical receipt can no longer move stock or post a second sales-return journal.

### Exchanges as normal orders

- **Create exchange order** starts from the original order and pre-fills the customer and delivery snapshot.
- The operator selects eligible original quantities and adds normal-priced replacement products in the same order builder. No original-price offset is applied to the new order.
- The new order has `Order Type = Exchange` and a `Reference Order ID`. It follows the normal Pending, confirmation/reservation, On Hold, dispatch, courier, COD and delivery workflows.
- The selected original quantities enter Return Processing and are physically received through the same disposition workflow as an ordinary return.
- The exchange order's editable courier note includes the original returning SKU(s).
- Cancelling an eligible exchange restores each unresolved original quantity to its saved prior status and source. Quantities already physically received are not silently restored, and an exchange return completes after all original quantities are physically received.

The legacy immediate exchange transaction is disabled; the old exchange screens now lead to the original-order selector instead of performing an off-ledger stock swap.

### Refunds and accounting

- Refund controls are available on the original order's received return records and on the return detail page.
- Partial refunds are allowed. The server locks the order and calculates the cumulative balance from physically received return value, less all approved, pending and paid refunds, capped by the customer's paid balance.
- Refund creation is idempotent. Approved-but-unpaid refunds reserve the balance so another operator cannot refund it again; they can be marked paid later from the return detail page.
- Each physical return receipt posts its own sales-return journal. A refund disbursement debits the received-return liability; an authorised above-balance exception debits Sales Returns for the unbacked portion and is audited.
- Return completion is recorded only when the refundable amount has actually been refunded; approving or partially paying a refund does not falsely complete the return. Refund payment locks and re-reads the order/refund so concurrent operators cannot double-pay.

### Courier COD reconciliation

- Expected COD and actual COD collected are separate order facts and are displayed separately in the order workspace and expanded order row.
- Delivery records COD as pending; it does not claim that cash was collected.
- Steadfast payment sync stores provider payment details idempotently, matches by tracking code, consignment id or invoice, and flags ambiguous/unmatched lines for review instead of guessing.
- A matched provider line records the actual collected amount without changing expected COD. Reconciliation then creates the receipt, allocations and balanced courier-settlement journal.
- Reconciliation locks the provider payment and derives paid totals from allocations, preventing concurrent or repeated reconciliation from double-counting cash.

### Data migration and compatibility

`prisma/migrations/0002_quantity_status_and_return_receipts/migration.sql` adds:

- quantity-status portions and append-only portion history;
- Pending order/line statuses and exchange/reference-order fields;
- expected/actual COD fields;
- physical return receipts and receipt items;
- non-sellable inventory and movement bins;
- refund idempotency and payable-amount fields;
- legacy-order portion backfill.

Existing orders receive one inherited portion per line. Existing order lines, financial postings and courier records are not rewritten.

### Verification and environment limits

Verified for this milestone:

```bash
npm run verify:schema-sql
npm run typecheck
npm run lint
npm test
npm run build
```

The suite contains 173 passing tests. The production build completes; the sandbox still prints the known non-fatal Prisma query-engine “file too short” warning while collecting page data.

Not verified in this sandbox:

- applying the migration to a real MySQL database;
- live Steadfast authentication, payment detail retrieval or settlement;
- browser end-to-end interaction against a seeded production-like database.

No fake provider success or hardcoded business records were introduced. Steadfast actions continue to fail explicitly when credentials are absent.
