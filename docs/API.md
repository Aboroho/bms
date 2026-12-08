# API & server actions

There are two ways into the system: **HTTP route handlers** (used by the browser for a few
endpoints and by cron) and **server actions** (`'use server'`, called from client components).
Both authorize on the server. No endpoint trusts a client-supplied price, permission or store.

`ActionResult<T>` is the uniform envelope for actions:

```ts
type ActionResult<T> =
  | { ok: true;  data: T;  message?: string }
  | { ok: false; message: string; fieldErrors?: Record<string, string[]> };
```

---

## 1. HTTP routes

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/auth/login` | — (rate limited) | email + password → session cookie. Returns `redirectTo` (`/account/password` when a change is forced) |
| POST | `/api/auth/logout` | session | destroys the session row and clears the cookie |
| POST | `/api/auth/active-store` | session | sets the active store context; refuses a store the user cannot access |
| GET | `/api/products/search` | `orders.create` | order-builder typeahead: `?q=&storeId=` → variants with live availability, base cost when `inventory.cost` is held |
| GET | `/api/customers/search` | `orders.create` | `?q=` → customers by name/phone |
| GET | `/api/media/:id` | session | streams a product image with `Content-Type` from the stored magic-number sniff and `X-Content-Type-Options: nosniff` |
| POST | `/api/notifications/read-all` | session | marks the caller's notifications read |
| GET | `/api/orders/:id/returnable` | `returns.manage` | order lines with `deliveredQuantity`, `alreadyReturned`, `returnableQuantity`, `unitPrice` |
| GET | `/api/orders/:id/exchangeable` | `returns.manage` | the same order as an *exchange* sees it: the order's store (for availability), channel, and per-line `unitPrice` net of the line's share of the order discount — the value the customer actually paid |
| GET | `/api/export/sales` | `reports.export` | sales CSV: `?from=&to=&storeId=`; order-level rows with recognised sales, COGS, gross profit, delivery and refunds. 20,000-row cap, assigned-store default/validation, audited on every download |
| GET | `/api/export/inventory` | `reports.export` | `?storeId=` — stock valuation CSV: WAC, on-hand/reserved/damaged, plus the 1200 ledger cross-check printed as a footer (including the difference when it does not reconcile); assigned-store default/validation |
| GET | `/api/export/financials` | `reports.export` | `?from=&to=&storeId=` — trial balance, then the P&L, then a control block stating whether debits equal credits and the difference when they do not; assigned-store default/validation |
| GET | `/api/export/cod` | `reports.export` | `?from=&to=&storeId=` — unsettled COD orders, one row each: gross collected, COD fee, net expected (mirrors the courier's payout advice); store access is resolved server-side and the download is audited |
| GET | `/api/export/expenses` | `reports.export` | `?from=&to=&storeId=` — one row per expense plus a total footer; assigned-store default/validation |
| GET | `/api/export/payables` | `reports.export` | `?storeId=` — supplier payables CSV: billed, paid, purchase outstanding, opening balance and total; opening balances are omitted for store-filtered exports because they are not assigned to a store |
| POST | `/api/jobs/:job` | `CRON_SECRET` | runs a registered job. `Authorization: Bearer <secret>`, `x-cron-secret`, or `?secret=` |
| GET | `/api/jobs/:job` | `CRON_SECRET` | returns the job's label and schedule without running it |

Job names: `courier-status-sync`, `courier-payment-sync`, `held-order-allocation`,
`maintenance`. An unknown name is a 404; a bad secret is a flat 403 that reveals nothing.

```bash
curl -X POST https://example.com/api/jobs/courier-status-sync \
     -H "Authorization: Bearer $CRON_SECRET"
```

Response: `{ job, label, status, runId, message, outcome, durationMs }` where `status` is
`SUCCESS | PARTIAL | FAILED | SKIPPED`. `SKIPPED` means the job's database lock was held — it is
not an error.

---

## 2. Server actions

Every action below first calls `requirePermission(...)`; the permission listed is what a role
must hold (ADMIN holds everything implicitly).

### Orders — `order-actions.ts`
| Action | Permission | Input → result |
| --- | --- | --- |
| `createOrderAction` | `orders.create` | `{customer, items[], discount?, reason?, storeId?}` → `{orderId, orderNumber, onHold}` |
| `confirmOrderAction` | `orders.confirm` | `orderId` → reserves stock, may set `ON_HOLD` |
| `cancelOrderAction` | `orders.cancel` | `(orderId, reason)` → releases reservations |
| `markDeliveredAction` | `orders.update_status` | `(orderId, {receivedBy?, reason?})` → recognises revenue |
| `updateOrderStatusAction` | `orders.update_status` | `(orderId, status, reason)` |
| `dispatchInHouseAction` | `orders.update_status` | `(orderId)` → issues stock without a courier |
| `submitToCourierAction` | `courier.submit` | `orderId` → consignment |
| `cancelConsignmentAction` | `courier.cancel` | `(orderId, reason)` |

### Products — `product-actions.ts`
`saveProductAction` (`products.manage`), `archiveProductAction`, `saveCategoryAction`
(`categories.manage`), `saveBrandAction`, `uploadProductImageAction` / `registerExternalImageAction`
/ `deleteProductImageAction` (`products.media`).

### Inventory — `inventory-actions.ts`
| Action | Permission | Notes |
| --- | --- | --- |
| `createAdjustmentAction` | `inventory.adjust` | `{storeId, reason, items[]}` → posts value to the ledger |
| `createTransferAction` | `inventory.transfer` | → `{reference, transferId}` |
| `dispatchTransferAction` | `inventory.transfer` | stock leaves the source |
| `receiveTransferAction` | `inventory.transfer` | optional per-line quantities; shortfall written off at source cost |
| `setReorderPointAction` | `inventory.manage` | per variant/store alert level |

### Stock counts — `count-actions.ts`
`startStockCountAction` → `{countId, reference, itemCount}`; `saveStockCountAction({countId, items})`;
`postStockCountAction(countId, reason)` (reason ≥ 5 chars) — posts variance adjustments.

### Production — `production-actions.ts`
`createProductionAction({storeId, notes?, inputs[], outputs[]})` → `{reference, batchId}`
(`production.manage`). Output value is allocated so it equals input value exactly.

### Purchasing — `purchasing-actions.ts`
| Action | Permission | Result |
| --- | --- | --- |
| `createPurchaseAction` | `purchases.manage` | `{purchaseId, reference}` — landed cost allocated |
| `receivePurchaseAction` | `purchases.receive` | `{reference}` — partial, repeatable |
| `createSupplierPaymentAction` | `supplier_payments.manage` | `{reference}` |
| `createExpenseAction` | `expenses.manage` | `{reference}` |
| `saveSupplierAction` | `suppliers.manage` | `{supplierId}` |

### Returns — `return-actions.ts`
| Action | Permission | Notes |
| --- | --- | --- |
| `createReturnAction` | `returns.manage` | `{orderId, idempotencyKey: UUID, reason≥5, items[{orderItemId, quantity}]}` → `{returnId, reference}`; key is user-scoped and request-hashed |
| `approveReturnAction` / `receiveReturnAction` | `returns.manage` | state transitions |
| `inspectReturnAction` | `returns.inspect` | per line: `GOOD` / `DAMAGED` / `UNSALEABLE` / `MISSING` |
| `createRefundAction` | `returns.refund` (+ `returns.refund_exception` above cap) | `{orderId, returnId?, idempotencyKey: UUID, amount, method, payImmediately?, exceptionReason?}` → `{reference, isException}`; retry key is user-scoped/request-hashed |
| `payRefundAction` | `returns.refund` | marks an approved refund paid |
| `createExchangeAction` | `returns.manage` **and** `exchanges.manage` | `{orderId, idempotencyKey: UUID, reason≥5, returnedItems[{orderItemId, quantity}], newItems[{variantId, quantity}], exchangeCharge?, chargeReason?}` → `{exchangeId, reference, priceDifference}`; key is user-scoped/request-hashed, stock and both journal entries post inside one transaction |
| `searchOrderForReturn` | `returns.manage` | query → delivered orders |

### Courier & settlements — `courier-actions.ts`
`submitOrdersAction(orderIds[])` (`courier.submit`, max 50, per-order isolation),
`syncCourierStatusesAction` (`courier.sync`), `reconcileConsignmentAction(orderId)`,
`overrideCourierStatusAction({orderId,status,reason≥10})` (`courier.override`),
`cancelCourierConsignmentAction`, `syncCourierPaymentsAction` (`payments.sync`),
`fetchCourierPaymentAction(providerPaymentId)`, `reconcileCourierPaymentAction(id)`
(`payments.reconcile` — refuses while any line is unmatched), `matchPaymentLineAction`,
`findOrdersForMatching(term)`.

### Accounting — `accounting-actions.ts`
`syncChartOfAccountsAction`, `saveAccountAction`, `setAccountActiveAction` (`accounting.manage`);
`postManualJournalAction` (`accounting.post` — validated server-side, not just in the UI);
`reverseJournalAction` (`accounting.reverse`, reason ≥ 10);
`createOwnerMovementAction` (`accounting.post` — investment or withdrawal, always audited, never
an expense account, refuses an overdrawn withdrawal);
`postOpeningBalancesAction` (`accounting.post` — one balanced journal against `3200`, refuses
a set that balances by itself, a duplicate opening date, or an opening dated after existing
journal activity);
`createPeriodAction`, `setPeriodStatusAction` (`accounting.periods`).

### Payroll — `payroll-actions.ts`
`saveEmployeeAction`, `setEmployeeActiveAction` (refuses to mark someone left while payroll is
unpaid, requires a reason), `createPayrollRunAction` (accrual; one run per employee per period),
`payPayrollAction` (settlement; cannot pay twice) — all `payroll.manage`.

### Administration — `admin-actions.ts`
`saveStoreAction`, `setStoreActiveAction` (refuses while stock or open orders exist),
`saveStoreAccessAction`, `saveUserAction` (returns a one-time temporary password when none
supplied), `setUserStatusAction` (refuses to disable the last active administrator),
`resetPasswordAction`, `saveRoleAction` (system roles are read-only), `saveSettingsAction`
(unknown keys rejected), `syncPermissionsAction`.

### Account — `account-actions.ts`
`changePasswordAction` (verifies the current password, revokes other sessions),
`updateProfileAction`, `revokeOtherSessionsAction`.

### Notifications & jobs
`markNotificationReadAction`, `markAllNotificationsReadAction`,
`runJobNowAction(jobName)` (`jobs.run` — same code path and lock as cron).

---

## 3. Error contract

| Code | HTTP | Meaning |
| --- | --- | --- |
| `VALIDATION` | 422 | input rejected; `fieldErrors` names the fields |
| `UNAUTHENTICATED` | 401 | no or expired session |
| `FORBIDDEN` | 403 | session valid, permission or store access missing |
| `NOT_FOUND` | 404 | row absent, or present but outside the user's stores |
| `CONFLICT` | 409 | illegal state transition (already reversed, already reconciled, last admin…) |
| `PERIOD_LOCKED` | 409 | posting date falls inside a locked/closed period |
| `PROVIDER_ERROR` | 502 | Steadfast failed or timed out |

A route handler returns `{ error: { code, message } }`. A server action returns
`{ ok: false, message, fieldErrors }`. Messages are written for the person reading them; they
never contain a stack trace or SQL.

## 4. Idempotency

| Operation | Key |
| --- | --- |
| Journal posting | `(source, sourceId)` |
| Courier payment import | `(provider, providerPaymentId)` |
| Payment allocation | `(paymentId, orderId)` |
| Consignment | `orderId` (unique — one parcel per order) |
| Job run | `JobLock` row per job name |
| Document numbers | `(scope, period)` upsert inside the transaction |
| Return creation | user-scoped UUID + request hash; 30-day transaction-backed key |
| Exchange creation | user-scoped UUID + request hash; order lock + 30-day transaction-backed key |
| Refund creation | user-scoped UUID + request hash; order lock + 30-day transaction-backed key |

Replaying any of these returns the existing result instead of creating a second one. Reusing a
return/exchange/refund key for changed request details is a conflict; a simultaneous insert race
resolves to the committed winner rather than repeating the stock or accounting mutation.
