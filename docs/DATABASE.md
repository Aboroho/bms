# Database

MySQL 8 / MariaDB 10.6, one schema, 74 models in `prisma/schema.prisma`, one migration
(`prisma/migrations/0001_init`, generated from the DMMF and verified against the schema by
`scripts/verify-schema-sql.mjs`).

**No per-store schemas.** Every stock, accounting and operational row carries `storeId`.
Reporting is an aggregation with a store filter, not a union of databases.

---

## 1. Model groups

| # | Group | Representative models | Purpose |
| --- | --- | --- | --- |
| 1 | Identity & access | `User`, `Role`, `Permission`, `RolePermission`, `UserRole`, `Session`, `StoreAccess`, `LoginAttempt` | who may do what, where, and with which session |
| 2 | Business configuration | `BusinessSetting`, `Store`, `SalesChannel`, `PaymentMethod`, `ExpenseCategory`, `DocumentSequence` | policy and reference data |
| 3 | Catalogue | `Product`, `ProductVariant`, `Category`, `Brand`, `Attribute`, `AttributeValue`, `ProductImage` | what we sell, at what base price |
| 4 | Inventory | `InventoryBalance`, `InventoryMovement`, `InventoryReservation`, `StockAdjustment`, `StoreTransfer(+Item)`, `StockCount(+Item)`, `ProductionBatch(+Input/Output)` | quantity and value of stock, per store |
| 5 | Customers & orders | `Customer`, `Order`, `OrderItem`, `OrderStatusHistory`, `CourierHeldStock` | the sale and its lifecycle |
| 6 | Purchasing | `Supplier`, `Purchase`, `PurchaseItem`, `PurchaseReceipt(Item)`, `SupplierPayment`, `Expense` | what we bought and what we owe |
| 7 | Courier & settlement | `CourierConsignment`, `CourierSubmissionAttempt`, `CourierSyncLog`, `CourierPayment`, `CourierPaymentOrder` | parcels, COD cash, provider statements |
| 8 | Payments | `Payment`, `PaymentAllocation`, `Refund` | money received and paid out |
| 9 | Returns | `Return`, `ReturnItem`, `Exchange(+Item)` | goods coming back, refunds and swaps |
| 10 | Accounting | `Account`, `AccountOpeningBalance`, `JournalEntry`, `JournalLine`, `AccountingPeriod` | the books |
| 11 | Labour (schema only) | `Employee`, `EmployeePayroll`, `CashSession`, `CashMovement` | payroll and till sessions |
| 12 | Operations | `AuditLog`, `Notification`, `JobRun`, `JobLock` | observability and control |

## 2. Columns that carry policy

These are the fields a future change is most likely to break. Read the comment before using them.

### `InventoryBalance`
`quantityOnHand`, `quantityReserved`, `quantityAwaitingInspection`, `quantityDamaged`,
`weightedAvgCost` (4dp), `inventoryValue` (2dp), `reorderPoint`.
Available = on hand − reserved. Damaged and awaiting-inspection stock are *not* saleable and are
excluded from availability everywhere.

### `InventoryMovement`
Append-only. `type` (enum), `quantity` (signed), `unitCost`, `value`, `balanceAfter`,
`referenceType`/`referenceId` (which document caused it), `performedById`.
The balance row is a cache of these movements; `stockIntegrityReport` replays them to check.

### `Order`
`status` and `paymentStatus` are separate dimensions, and so are `inventoryStatus` and
`courierStatus`. `deliveredAt` is the recognition point. `recognisedSales`, `cogsTotal`,
`refundedTotal`, `paidTotal` are snapshots taken at the moment the event happened so historic
margins do not move when costs change.

### `OrderItem`
`quantity`, `deliveredQuantity`, `returnedQuantity`, `unitPrice`, `effectiveUnitPrice`
(after discount allocation), `lineTotal`, `unitCostAtSale`, `cogsTotal`.
Return caps are computed from `deliveredQuantity − returnedQuantity`.

### `ReturnItem`
`inspectionResult` (`PENDING|GOOD|DAMAGED|UNSALEABLE|MISSING`), `restockedQuantity`,
`damagedQuantity`, `unitRefund`, `refundAmount`. Nothing is restocked until the result is set.

### `CourierConsignment`
`state` (ours), `providerStatus` (raw text, preserved verbatim), `providerStatusRaw` (JSON),
`manualStatusOverride` + `manualOverrideReason` (separate columns — an override never rewrites
what the provider said), `codAmount`, `lastSyncedAt`, unique `(provider, consignmentId)` and
`(provider, trackingCode)`.

### `CourierPayment` / `CourierPaymentOrder`
Unique `(provider, providerPaymentId)` makes synchronisation idempotent. `unallocatedAmount`
holds whatever could not be attributed to an order — it is *not* distributed by guesswork.
`CourierPaymentOrder.matchedOrderId` is nullable precisely so an unmatched line is a visible
state rather than a wrong match.

### `JournalEntry` / `JournalLine`
`entryNumber`, `entryDate`, `periodId`, `source` + `sourceId` (unique together — the idempotency
key), `totalDebit`, `totalCredit`, `status` (`POSTED|REVERSED`), `reversalOfId` (unique),
`postedById`. Lines carry `accountId`, `debit`, `credit`, `storeId`, `lineNo`, and optional
attribution to order/purchase/return/refund/expense/courier payment.

### `Account`
`code` (unique, 1xxx–5xxx convention), `type`, `normalBalance`, `parentId` (tree), `isSystem`
(posting rules depend on it — cannot be deactivated or retyped), `isGroup` (a heading, not
postable).

### `AccountingPeriod`
`startDate`/`endDate` must not overlap. `status`: `OPEN`, `LOCKED` (reversible with a reason),
`CLOSED` (permanent). `reopenReason` records why a locked period was reopened.

### `DocumentSequence`
Composite primary key `(scope, period)`. The number is produced by an atomic upsert inside the
caller's transaction; scope is `TYPE:YEAR` so counters reset yearly per document type.

## 3. Indexes that exist for a reason

| Index | Supports |
| --- | --- |
| `inventory_balances @@unique([storeId, variantId])` | one balance per variant per store — the core correctness constraint |
| `inventory_movements ([storeId, createdAt])`, `([variantId, createdAt])` | the ledger screen and stock replay |
| `orders ([status, createdAt])`, `([customerId])`, `([storeId, createdAt])` | order lists, customer history, store reports |
| `journal_lines ([accountId])`, `journal_entries ([entryDate])`, `([periodId])` | general ledger and trial balance |
| `courier_payments ([status])`, `([providerDate])` | open settlements and the COD ageing report |
| `courier_payment_orders ([matchedOrderId])`, `([matchStatus])` | finding unmatched lines |
| `audit_logs ([action, createdAt])`, `([entityType, entityId])` | audit filtering and document history |
| `job_runs ([jobName, startedAt])`, `job_locks` unique name | job history and the mutex |

## 4. Deleting things

Almost nothing is deleted. The rule is *deactivate, don't delete*:

- Products, variants, brands, categories, accounts, suppliers, stores, users → `isActive` flags.
- Orders, journals, movements, payments, returns → never deleted; cancelled or reversed.
- A variant with history is deactivated rather than removed, so old movements still resolve.
- `onDelete: Cascade` is used only for genuinely dependent rows (order items, journal lines,
  consignment attempts) and `SetNull` where a document should survive the loss of a reference.

Deleting a row that a journal line points at would break the audit trail; the schema prevents
it with `Restrict` on accounting references.

## 5. Migrations

```bash
npm run db:generate         # regenerate the client
npm run verify:schema-sql   # prove migration SQL matches schema.prisma
npm run db:migrate:deploy   # apply on the server (never `migrate dev` in production)
```

The migration was generated from the Prisma DMMF by `scripts/generate-sql-from-dmmf.mjs` because
this environment cannot run the native migration engine. Treat `0001_init` as a hand-reviewed
artifact: if you change the schema, regenerate and **read the diff**.

`DocumentSequence` has a composite primary key only; an earlier draft with both `@id` and
`@@id` produced P1012, and MariaDB 10.6 rejects `DEFAULT (current_timestamp(3))` — both are
recorded here so they are not rediscovered the hard way.

## 6. Checking the books from SQL

```sql
-- Is any journal unbalanced? (must return no rows)
SELECT je.id, je.entryNumber,
       SUM(jl.debit) AS debit, SUM(jl.credit) AS credit
  FROM journal_entries je JOIN journal_lines jl ON jl.journalEntryId = je.id
 GROUP BY je.id, je.entryNumber
HAVING ABS(SUM(jl.debit) - SUM(jl.credit)) > 0.005;

-- Does stock value equal the inventory control account?
SELECT SUM(inventoryValue) FROM inventory_balances;
SELECT SUM(debit) - SUM(credit) FROM journal_lines
 WHERE accountId = (SELECT id FROM accounts WHERE code = '1200');
```

The same two checks are on `/accounting` (ledger integrity) and `/reports/inventory`
(valuation vs `1200`), so a user sees them without SQL access.
