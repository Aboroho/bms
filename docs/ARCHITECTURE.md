# Architecture

## 1. What kind of system this is

A single-tenant, server-rendered web application. One deployment serves one business; every
row belongs to a store or the company. There is no multi-tenancy, no background service to
operate, and no cache tier to keep warm — the whole thing is a Next.js app plus one MySQL
database, which is what shared hosting can actually run.

The design pressure that matters: **the books must be right even when the UI, the network or
the courier API is wrong.** So the invariants live in the data layer, and every entry point —
page, form action, cron job — funnels through the same services.

## 2. Layers

```
app/                     React Server Components + client components
  └── server/actions/    "use server" functions: authenticate → validate → call a service
        └── modules/     domain logic + transactions (no React, no HTTP)
              └── lib/   primitives: money, dates, db, auth, errors, audit, documents
```

Rules:

| Rule | Why |
| --- | --- |
| Pages read through Prisma or a module; they **write** only by calling a server action. | One write path means one place where permissions and invariants are enforced. |
| Actions never contain business math; they parse input (zod), authorize, and call a service. | Math in a service can be unit-tested; math in a component cannot. |
| Modules never import from `app/` or React. | Keeps the domain runnable under Vitest and reusable by cron jobs. |
| `lib/formatting/*` must stay client-safe. | Client components format prices and dates. Anything `server-only` there breaks the bundle. |
| Nothing crosses `modules → lib → app` upward. | Prevents cycles and accidental client leakage of DB code. |

## 3. Request lifecycle

**A form submit (order creation)**

1. Client component calls `createOrderAction(payload)`.
2. `requirePermission('orders.create')` — session cookie → SHA-256 hash → `Session` row →
   user, roles, permissions, accessible stores. Cached per request.
3. `zod` parses the payload; unknown fields are dropped, not trusted.
4. The service opens a transaction: resolves prices server-side, reserves stock with a lock,
   allocates the discount by largest remainder, writes the order, items, status history and
   audit row.
5. Returns `ActionResult<T>` — `{ ok: true, data, message }` or `{ ok: false, message, fieldErrors }`.
6. The component shows the message and navigates; `revalidatePath` refreshes server data.

**A page render**

Server component → `requireAuth`/`requirePermission` → query with a store filter derived from
the session (`storeScope`) → render. Deeper routes re-check store access on the fetched row,
not just the list (an ID in a URL is user input).

**A cron tick**

Hostinger cron → `POST /api/jobs/courier-status-sync` with `Authorization: Bearer $CRON_SECRET`
→ constant-time compare → `runJob` takes a `JobLock` row (10-min TTL) → executes with a time
budget → writes a `JobRun` row (processed/succeeded/failed) → releases the lock. A second
concurrent call finds the lock held and records a `SKIPPED` run rather than doing work twice.

## 4. Transactions and concurrency

- Every state change that touches more than one row runs in `prisma.$transaction`.
- Stock is adjusted by `adjustStock(tx, …)`, which writes the movement, updates the
  `InventoryBalance` (quantity + weighted-average cost + value) and posts the journal, all in
  the caller's transaction. Partial failure is impossible: either the stock and the books both
  move, or neither does.
- Deadlocks between concurrent stock operations are retried by `withDeadlockRetry`
  (in `modules/inventory/inventory-service.ts`, not in `lib/db`).
- Document numbers come from an atomic `document_sequences` upsert **inside** the transaction,
  so two orders created in the same second cannot share a number.
- Jobs are guarded by a database mutex, not an in-process flag — shared hosting may run several
  PHP-FPM-style workers, and an in-memory lock would be a lie.

## 5. Accounting integration

There is exactly one way to write a journal: `postJournal(tx, input)`. It:

1. returns the existing entry if `(source, sourceId)` already posted (idempotency);
2. validates balance and single-sidedness;
3. rejects dates inside a `LOCKED` or `CLOSED` accounting period;
4. resolves account codes and fails loudly if the chart of accounts is incomplete;
5. writes the entry and lines with a store attribution where the event is store-specific.

`modules/accounting/postings.ts` holds one function per business event
(`postDeliveryRecognition`, `postPurchaseReceipt`, `postCourierSettlement`, `postSalesReturn`,
`postRefund`, `postExpense`, `postStockAdjustment`, `postTransferLoss`, `postProduction`, …).
They are the mapping table from operations to accounts, kept in one file so the chart can be
reviewed by an accountant in a single sitting.

Reports never sum operational tables for financial figures. They aggregate `journal_lines`.
That is why the P&L and the trial balance cannot disagree, and why the inventory valuation
page can show a difference against account `1200` (a genuine alarm) instead of silently
computing two different truths.

## 6. Costing

Weighted average, per store, per variant:

- **Receipt**: `newCost = (qty·oldCost + qtyIn·unitCostIn) / (qty + qtyIn)`, kept at 4dp.
- **Issue**: at the current average; the average does not change.
- **Transfer**: valued at the **source** average; the destination re-averages with that cost, so
  total value is conserved. A shortfall is written off at source cost with a journal.
- **Production**: inputs consumed at their average, outputs received at an allocated cost such
  that output value equals input value exactly (the reconciliation card in the UI shows the
  residual and refuses to post if it is non-zero beyond rounding).

## 7. Courier (COD) model

The courier is not a black box that we trust. We model it explicitly:

- `CourierConsignment.state` is **our** lifecycle (`PENDING_SUBMIT → SUBMITTED → …`), kept
  separate from `providerStatus` (raw text from Steadfast) and `manualStatusOverride`.
- A timeout on submission marks `NEEDS_REVIEW` — the app never retries something that might have
  succeeded. A human reconciles by consignment id before anything is resubmitted.
- COD cash is an asset (`1110 Courier Receivable`) from delivery until settlement.
- A settlement is only posted when **every** provider line is matched to an order; unmatched
  remainder goes to an unallocated account instead of being forced onto a customer's order.
  One `CourierPayment` per provider payment id, enforced by a unique key.

## 8. Failure philosophy

- **Fail loudly in the domain, quietly at the edge.** A service throws `AppError` with a code
  and a human sentence; the action converts it to `ActionResult`; the UI shows the sentence.
  No stack traces reach a user.
- **Never invent data to make a screen work.** Unmatched settlement lines, missing accounts and
  unbalanced journals are surfaced as problems to a human, not smoothed over with defaults.
- **Idempotency everywhere money moves.** Journal `(source, sourceId)`, courier payment
  `(provider, providerPaymentId)`, payment allocation `(paymentId, orderId)`, notification read
  state. Replaying a request must not create money.
- **Reads are cheap and honest.** No cached totals that can drift from the ledger.

## 9. Client/server boundary

- Server Components do the fetching and authorization; client components own interaction only.
- `'use client'` is pushed as deep as possible: a page is a server component, and only the form
  or dialog inside it is interactive. This keeps kilobytes and secrets out of the browser.
- No secrets are ever imported into a client module. `lib/config/env.ts` is server-side; the
  only values that reach the browser are `NEXT_PUBLIC_*`.
- Media is served through an authenticated route handler, not from a public directory, so a
  product photo URL cannot be guessed and scraped.

## 10. Extending the system

Adding a feature safely:

1. Model it in `prisma/schema.prisma`, regenerate the migration, run `verify:schema-sql`.
2. Put the rules in `modules/<area>/<name>-service.ts`, inside a transaction.
3. If it moves money or stock, add a `postings.ts` function and call it **inside** the same
   transaction. Never post afterwards.
4. Expose it through `server/actions/<area>-actions.ts` with an explicit permission.
5. Add the page under `app/(dashboard)/…`, add the nav entry, and let
   `tests/unit/navigation.test.ts` prove the route exists.
6. Write the unit test for the rule you just encoded — especially if it involves rounding.
