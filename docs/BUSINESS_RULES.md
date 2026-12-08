# Business rules

Plain-language policy, written so an owner can check it and a tester can script it. Each rule
names where it is enforced, because a rule that only lives in a document is a rumour.

---

## 1. Orders

| # | Rule | Enforced in |
| --- | --- | --- |
| O1 | An order needs at least one line and a customer name + phone. | `createOrderAction` / `order-service` |
| O2 | Prices are resolved **server-side** from the variant; the client may only ask for a manual price if it holds `pricing.manage`, and that is audited. | `order-service`, `resolveLinePrice` |
| O3 | A discount needs a reason and the `orders.discount` permission. The discount is allocated across lines by largest remainder, so line values always sum to the order total. | `order-service`, `allocateProportionally` |
| O4 | Confirming reserves stock. If stock is short, the order goes **ON_HOLD** with whatever could be reserved; the remainder is backfilled oldest-first by the `held-order-allocation` job when stock arrives. | `reserveForOrder`, `heldOrderJob` |
| O5 | Negative stock is refused unless the setting `selling.allow_negative_stock` is on. | `inventory-service` |
| O6 | A cancelled order releases its reservations and returns any reserved stock; it never touches revenue. | `cancelOrder` |
| O7 | Delivered quantity is recorded per line; an order can be **partially delivered**. | `markDelivered` |
| O8 | Once delivered, an order cannot be cancelled — it must come back as a return. | `cancelOrder` guard |

## 2. Revenue, cost and cash

| # | Rule | Enforced in |
| --- | --- | --- |
| F1 | Revenue and COGS are recognised **only at delivery**. Confirming or dispatching posts nothing financial. | `postDeliveryRecognition` |
| F2 | COGS uses the weighted-average cost at the moment of delivery, captured on the order (`cogsTotal`) so history does not move when costs change. | `markDelivered` |
| F3 | COD is a receivable (`1110`) from delivery until the courier settles. A settlement converts it to cash and books the courier fees as expense. | `postDeliveryRecognition`, `postCourierSettlement` |
| F4 | A payment received before delivery is a liability to the customer (advance), not revenue. | `postOrderReceipt` |
| F5 | Delivery charge collected from the customer is income; the courier's charge is expense. They are never netted silently. | `postings.ts` |

## 3. Returns, refunds, exchanges

| # | Rule | Enforced in |
| --- | --- | --- |
| R1 | Only delivered quantity is returnable; the cap is **delivered minus already returned** (excluding rejected returns). | `createReturn`, `GET /api/orders/:id/returnable` |
| R2 | A return moves through `REQUESTED → APPROVED → (IN_TRANSIT) → RECEIVED → INSPECTED → COMPLETED`. Inspection is accepted only from `RECEIVED`; stock does **not** move before inspection or on a repeated inspection. | `return-service` |
| R3 | Inspection decides stock: `GOOD` returns to saleable, `DAMAGED`/`UNSALEABLE` go to the damaged bin and are written off at cost, `MISSING` moves nothing (the parcel lacked it). | `inspectReturn` |
| R4 | The refundable amount is the original line value including its share of the order discount — not the current price. | `postSalesReturn` |
| R5 | A refund can never exceed what the customer actually paid on that order. | `createRefund` |
| R6 | Above that cap, the refund requires the `returns.refund_exception` permission **and** a written reason of 10+ characters. It is recorded as an exception in the audit log. | `createRefundAction` |
| R7 | Refunds are capped per order, not per return, so three small returns cannot refund the same money three times. | `createRefund` |
| R8 | A refund marked "not paid immediately" is `APPROVED` (a liability) and only becomes cash when `payRefund` runs. | `payRefund` |
| R9 | An exchange is **not** a refund and **not** a plain sale. The returned units are reversed at the price the customer paid (`4100`), the replacement is a counter sale on the order's own revenue account, the handling fee is income (`4030`), and only the price difference moves cash (`1010`). | `postExchange` |
| R10 | Exchange stock is posted as its own entry: returned units back into `1200` at the cost the order recorded, replacement out at today's weighted average. A stock failure must not leave the ledger claiming cash that never moved. | `postExchangeStock` |
| R11 | Return, exchange and refund creation use a user-scoped UUID key and request hash reserved in the same transaction as the business write. Replaying the same request returns the original result; reusing a key for changed details conflicts. Keys expire after 30 days, and return/exchange/refund creation locks the original order against concurrent after-sales creation. | `idempotency.ts`, `return-service.ts` |
| R12 | Creating a return, completing an exchange, receiving/inspecting a return, recording a refund and marking a refund paid require audit writes; a failed required audit aborts the transaction. | `return-service.ts`, `recordAudit` |

### Every screen is gated on the permission it advertises

Hiding a sidebar link is a convenience, not access control — the URL is still typeable. Dashboard pages call `requirePermission(...)` with the same code their navigation entry declares, or use the shared `prepareReport()` gate for report pages; `tests/unit/page-authorization.test.ts` reads the source to prove it. `requireAuth()` alone proves only that the visitor is signed in. The exceptions are personal screens (`/account`, `/notifications`), which every signed-in user must reach whatever their role.

The same principle covers actions: `createExchangeAction` needs `returns.manage` **and**
`exchanges.manage`, because an exchange writes off cost and hands out new stock. Returns,
exchanges and order-level refunds can be started from the original order detail. A refund created
from a return detail stays linked to that return and is capped by both its remaining entitlement
and the order-level paid amount; every refund is also visible in the source order's history. These
are not primary sidebar workflows.

## 4. Stock

| # | Rule | Enforced in |
| --- | --- | --- |
| S1 | Every stock change is a movement row. The balance is a cache derived from movements, never edited directly. | `adjustStock` |
| S2 | Movement types are distinct: `PURCHASE_IN`, `SALE_ISSUE`, `TRANSFER_OUT/IN`, `TRANSFER_LOSS`, `ADJUSTMENT_IN/OUT`, `COUNT_VARIANCE`, `PRODUCTION_CONSUMED/IN`, `RETURN_IN`, `DAMAGED`. | `schema.prisma` |
| S3 | A transfer dispatches from the source (stock leaves the source's availability) and stays "in transit" until received. | `dispatchTransfer` |
| S4 | A transfer may be received short. The shortfall is written off as `TRANSFER_LOSS` at the **source** cost — not the destination's. | `receiveTransfer` |
| S5 | A stock count snapshots `systemQty` when it **starts**, so what was counted can be compared to what the system believed at that moment. | `startStockCount` |
| S6 | Posting a count creates adjustments for every line whose counted quantity differs by more than `stock.count_tolerance`. | `postStockCount` |
| S7 | A count or adjustment requires a reason. "Correction" is not a reason. | zod schema, min length |
| S8 | Damaged stock is tracked separately from saleable stock and never included in availability. | `InventoryBalance.quantityDamaged` |

## 5. Purchasing and suppliers

| # | Rule | Enforced in |
| --- | --- | --- |
| P1 | A purchase records landed cost: freight and other charges are allocated across lines (by value or quantity), so unit cost on receipt includes what it cost to get it there. | `createPurchase` |
| P2 | Receiving is partial and repeatable; each receipt (GRN) increases stock and the supplier balance, and re-averages the cost. | `receivePurchase` |
| P3 | You cannot receive more than was ordered (minus what was already received). | `receivePurchase` |
| P4 | A supplier payment reduces the outstanding balance; it never changes stock or cost. | `postSupplierPayment` |
| P5 | Supplier opening balances are honoured — the ledger shows `opening + billed − paid = outstanding`. | `supplierLedger` |
| P6 | An expense is posted to the account mapped on its category; a category with no account cannot be used. | `postExpense` |

## 6. Accounting

| # | Rule | Enforced in |
| --- | --- | --- |
| A1 | Every entry balances to the paisa. | `validateJournalLines` |
| A2 | One posting per `(source, sourceId)`. | `postJournal` |
| A3 | Posted entries are never edited or deleted; corrections are reversals. | `reverseJournal` |
| A4 | A reversal cannot itself be reversed. | `reverseJournal` |
| A5 | No posting lands in a `LOCKED` or `CLOSED` period. | `findPeriodForDate` |
| A6 | A `CLOSED` period can never be reopened; a `LOCKED` one can, with a reason. | `setPeriodStatusAction` |
| A7 | System accounts cannot be deactivated or retyped — posting rules depend on them. | `saveAccountAction` |
| A8 | Accounting periods cannot overlap. | `createPeriodAction` |
| A9 | Manual journals need `accounting.post`; reversals need `accounting.reverse` and a written reason. | actions |

## 7. Courier

| # | Rule | Enforced in |
| --- | --- | --- |
| C1 | Only confirmed, stock-reserved orders can be submitted. | `submitOrder` |
| C2 | The provider's status text is stored verbatim and never overwritten. Our state and manual overrides are separate columns. | `CourierConsignment` |
| C3 | A submission timeout is `NEEDS_REVIEW`, never an automatic retry — the parcel may exist. | `submitOrder` |
| C4 | A courier status override requires the `courier.override` permission and a 10+ character reason, and does not change stock or money. | `overrideCourierStatus` |
| C5 | A courier return brings stock back to *awaiting inspection*; it is not saleable until someone inspects it. | `applyCourierReturn` |
| C6 | A COD settlement posts only when every line is matched. Unmatched remainders are held, not allocated by guesswork. | `reconcileCourierPayment` |
| C7 | One payment row per provider payment id; re-syncing the same statement creates nothing. | unique key + upsert |

## 8. Access and audit

| # | Rule | Enforced in |
| --- | --- | --- |
| X1 | Every server action and page re-checks permissions; hiding a button is not security. | `requirePermission` |
| X2 | ADMIN implicitly holds all permissions; the last active administrator cannot be suspended or disabled. | `hasPermission`, `setUserStatusAction` |
| X3 | A user with no store access sees no stock, orders or reports. Restricted report pages and CSV exports resolve the active assigned store (or first assigned store) by default; an explicitly requested unassigned store is denied, never interpreted as all stores. Store-filtered courier settlement totals include only lines matched to in-scope orders; unallocated batch money is not attributed to a store. | `storeScope`, `assertStoreAccess`, `resolveReportStoreId`, `prepareReport`, `paymentReport`, `codSettlementReport` |
| X4 | Deactivating a store requires it to hold no stock and no open orders. | `setStoreActiveAction` |
| X5 | Password changes revoke all other sessions; a reset forces a change at next login. | `changePasswordAction`, `resetPasswordAction` |
| X6 | Discounts, overrides, refunds above the cap, period changes, setting changes and stock write-offs are all audited with actor, reason and previous value. | `recordAudit` |
| X7 | The audit trail cannot be edited or deleted from the application. | no write path exists |

---

## 8a. Settings that change behaviour

Settings are policy, not decoration. Each one below is read by the module that enforces it, and
`tests/unit/settings-wiring.test.ts` fails the build if a declared key loses its reader.

| Setting | Default | What changes |
| --- | --- | --- |
| `selling.allow_negative_stock` | off | Off: a shortfall puts the order `ON_HOLD`. On: the order confirms as a **backorder** — see the lifecycle below. Either way the stock ledger never goes negative. |
| `selling.low_stock_threshold` | 5 | Reorder level for products that have no explicit `lowStockAlert`; drives the dashboard list. |
| `selling.return_window_days` | 7 | Returns are refused once this many days have passed since delivery. `0` disables the window. |
| `fulfilment.default_courier` | `steadfast` | Only the Steadfast adapter ships today; any other value makes submission fail loudly instead of sending to the wrong provider. |
| `fulfilment.require_override_reason` | on | Requires ≥10 characters of justification for a manual courier-status override (always audited regardless). |
| `stock.count_tolerance` | 0 | Count variances at or below this quantity are ignored when posting a count. |
| `stock.allow_transfer_shortfall` | on | Off: a short transfer receipt is rejected outright; on: the difference is written off as transfer loss at the destination. |
| `accounting.require_period_for_postings` | off | On: any posting with no accounting period covering its date is refused (`PERIOD_LOCKED`). A period that exists must be open either way. |

### Backorder lifecycle (`selling.allow_negative_stock` = on)

1. **Confirm with a shortfall.** The order becomes `CONFIRMED` with `inventoryStatus`
   `PARTIALLY_RESERVED` or `NOT_ALLOCATED` — never `RESERVED`, because not all of it is set
   aside. The shortfall is written into the order's internal notes and its status history, so
   the fact is recorded rather than implied.
2. **Stock arrives.** `allocateHeldOrders` serves *one* queue ordered by order age, covering both
   `ON_HOLD` orders and backordered `CONFIRMED` orders. A backorder therefore cannot be stranded.
3. **Fully allocated.** `inventoryStatus` becomes `RESERVED` and fulfilment is notified.
4. **Dispatch is the hard gate.** `dispatchOrder` refuses while any line has
   `reservedQuantity < quantity`, naming the SKU and the missing units. Goods never leave the
   shelf without a reservation, so COGS can never be recognised for units the ledger did not hold.

### Owner capital is not profit

| Movement | Journal | Why |
| --- | --- | --- |
| Owner puts money in (`INVESTMENT`) | Dr 1010 Cash / Cr 3010 Owner's Capital | It is a liability to the owner, not revenue. |
| Owner takes money out (`WITHDRAWAL`) | Dr 3020 Owner's Drawings / Cr 1010 Cash | A return of capital, not a cost. Booking it as an expense would understate profit. |

A withdrawal is refused if it would overdraw the chosen cash/bank account. Recorded at
`/accounting/owner-movements`; each row keeps its own reason and links to its journal.

### The chart of accounts has one meaning per code

The seed upserts accounts by `code`, so two entries sharing a code do not create two accounts —
the second silently overwrites the first's name and parent while keeping its type. Every report
grouped by type is then quietly wrong. `tests/unit/chart-of-accounts.test.ts` enforces:

- no duplicate codes anywhere in `CHART_OF_ACCOUNTS`;
- each account lives in its conventional numeric block (1xxx assets, 2xxx liabilities, 3xxx
  equity, 4xxx income, 5xxx expenses — `5030 Inventory Adjustment Gain` is an **expense** with a
  credit balance, not income, because it reverses a stock loss);
- every account the posting engine maps to via `ACC` exists **and** is flagged `isSystem`, so it
  cannot be deleted or deactivated from `/accounting/accounts`;
- `5000` is the expense *group*; the COGS account the engine debits is `5001`.

### The till is counted, not assumed

A cash session (`/cash`) is one shift at one store's drawer. The rules that matter:

| Situation | What happens | Why |
| --- | --- | --- |
| A store already has an open session | A second one is refused | Two open drawers means two people counting the same notes and no way to attribute a shortage. |
| Expected cash | `opening float + cash in − cash out`, computed from the session's movements | Typing an expected figure would let the person who took the money write the answer. |
| Difference ≤ 1.00 | Recorded on the session, nothing posted | That is rounding, not a finding. |
| Difference > 1.00, shortage | Explanation required (≥10 chars); `Dr 5320 Cash Over/Short / Cr 1010 Cash` | The loss belongs in the ledger where the owner reads it, not only on a screen. |
| Difference > 1.00, overage | Same explanation rule; `Dr 1010 / Cr 5320` | An overage is an error, not income — it must not inflate profit. |
| Difference > 1.00, no explanation | The session cannot be closed | An unexplained variance is the one an owner needs to read. |

The variance is never adjusted away. Writing a balancing entry to make the drawer agree destroys
the only evidence that something went missing. The opening float is recorded as a movement for
traceability but is excluded from the arithmetic (it is already the session's starting balance), so
a float is never counted twice.

---

## 9. Acceptance walkthrough (use this after deploying)

1. **Set up**: seed, log in as admin, change the password (forced). Install nothing else — the
   seed already built the chart of accounts and settings.
2. **Buy**: create a supplier, raise a purchase with freight, receive it partially. Check
   `/inventory` shows the stock and `/accounting/journals` shows a purchase receipt entry that
   balances. Check `/suppliers/[id]` shows the outstanding balance.
3. **Sell**: create an order with a discount reason, confirm it. Stock should be reserved, not
   issued. No revenue should appear in `/reports/sales` yet — this is the point of the design.
4. **Deliver**: mark delivered. `/reports/sales` now shows revenue and COGS; `/reports/cod`
   shows the COD receivable; the ledger has a delivery entry with `1110` debited.
5. **Settle**: sync settlements (or pull one by id). Match every line, then reconcile.
   `/reports/cod` empties, the cash receipt exists, and courier fees are an expense.
6. **Return**: create a return for one unit, approve, receive, inspect it as `DAMAGED`. The unit
   must **not** become saleable; a write-off entry appears. Then refund a smaller amount and
   check the order's refunded total.
7. **Try to break it**: refund more than was paid — the form demands an exception reason and the
   server refuses without the permission. Post a journal that is one paisa out — refused. Lock
   the current period — postings dated inside it are refused.
8. **Count the till**: open a session at `/cash` with a float, record one cash-in and one cash-out,
   close it with the counted amount equal to the expected figure — nothing should be posted. Open
   another, close it deliberately short by 100 — the screen must refuse without an explanation, and
   accept one with it, posting `Dr 5320 / Cr 1010`.
9. **Audit**: `/audit` should contain every override, discount, refund exception, till variance and
   setting change with your name on it.
