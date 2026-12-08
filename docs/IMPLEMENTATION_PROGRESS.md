# Implementation Progress

Last updated: 2026-12-07

This document tracks what is actually implemented, verified, and still outstanding. It is
updated at each meaningful unit of work. Anything not marked **done** should be treated as
not available in production.

Legend: **Done** = written and typechecked/built in the sandbox · **Runtime-verified** = executed
against a real MySQL instance (not possible in the sandbox — see *Verification limits*) ·
**Pending** = not written yet.

---

## 1. Verification limits (read first)

The development sandbox has **no network access to `binaries.prisma.sh`** and **no MySQL
server**. Consequences, all intentional and documented rather than worked around:

| Item | State | How it was verified |
| --- | --- | --- |
| `prisma/schema.prisma` | Done | `prisma validate` passes; DMMF parsed by our own generator |
| `prisma/migrations/0001_init/migration.sql` | Done | Generated from the Prisma DMMF and cross-checked by `scripts/verify-schema-sql.mjs` (74 tables, all columns, 118 FKs, 39 enums) |
| Prisma Client generation | Done (types only) | `scripts/sandbox-prisma-generate.mjs` runs the real generator; query engine binaries are **stubs**, so no runtime DB access exists here |
| TypeScript | Done | `npx tsc --noEmit` → 0 errors |
| Production build | Done | `npx next build` compiles every route; prerender of DB-backed pages fails here because the engine stub throws (expected) |
| Applying migrations to MySQL | **Pending** | Must be run on Hostinger/MySQL 8 before first deploy — see `docs/DEPLOYMENT_HOSTINGER.md` |
| Seed script, real end-to-end CRUD | **Pending (partly)** | Seed script not written yet |
| Test suite | **Pending** | A few focused tests below are specified; none executed yet, so none are claimed as passing |

**Rule followed throughout:** nothing in this table is reported as working when it has not
been executed.

---

## 2. Platform & configuration — Done

- `package.json`: Next 15.5.9, React 19.1, TypeScript 5.7, Prisma 6.19.3, Tailwind 3.4,
  Zod 3.24, React Hook Form 7, Recharts 2, date-fns, bcryptjs, sonner, Radix UI primitives,
  Vitest. No `postinstall` hook (so `npm ci` on shared hosting never tries to download a
  Prisma engine).
- `tsconfig.json` strict, path alias `@/*`.
- `next.config.mjs`: `output: 'standalone'` off (shared hosting runs `next start`),
  image optimisation disabled for remote hosts (images are proxied through
  `/api/media/:id`), security headers, `serverExternalPackages: ['@prisma/client', 'prisma']`.
- `tailwind.config.ts`, `postcss.config.mjs`, `src/app/globals.css` — design tokens,
  `2xs` type scale, `success`/`warning` semantic colours, tabular numerals.
- `.env.example` documents every variable.
- `src/lib/config/env.ts` — validates required variables at startup, exposes typed config
  for session, courier, media, jobs. Fails fast with a list of missing names instead of
  producing a half-working deployment.

## 3. Database schema — Done

75 models, 40 enums, covering: users/roles/permissions/store access/sessions, stores,
products/variants/attributes/categories/brands/media, inventory balances & movements,
reservations, bins, stock adjustments/transfers/counts, production batches, suppliers &
purchases (receipts, charges, payments), customers, orders (items, discounts, status
history), courier consignments & submission attempts, courier payments & payment lines,
payments & allocations, returns/exchanges/refunds, expenses & expense categories,
full chart of accounts, accounting periods & opening balances, journal entries/lines,
notifications, audit logs, document sequences, job runs & job locks, settings.

Key integrity decisions:

- Money `DECIMAL(14,2)`, quantities `DECIMAL(12,3)`, unit costs `DECIMAL(14,4)`.
- `@@unique([source, sourceId])` on journals → idempotent posting.
- `@@unique([provider, providerPaymentId])` on courier payments → idempotent COD sync.
- `@@unique([storeId, variantId])` on inventory balances.
- `@@unique([paymentId, orderId])` on allocations.
- Snapshot columns on order items / consignments so product edits never rewrite history.
- `ON DELETE RESTRICT` on every financially significant relation.

## 4. Core libraries — Done

| Area | Path | Notes |
| --- | --- | --- |
| DB client & transactions | `src/lib/db/prisma.ts` | singleton, `withTransaction` helper |
| Errors | `src/lib/errors/app-error.ts` | typed codes → HTTP status mapping |
| Money/qty | `src/lib/formatting/money.ts` | all arithmetic via `Prisma.Decimal`; largest-remainder allocation |
| Dates | `src/lib/formatting/date.ts` | business-timezone day boundaries, date-input parsing, no `server-only` (used by client components) |
| Permissions | `src/lib/permissions/{catalogue,roles}.ts` | ~70 permission codes; 6 default roles |
| Auth | `src/lib/auth/{password,session,context,login}.ts` | bcrypt cost 12, SHA-256-hashed session tokens, HttpOnly cookies, login throttling, per-request role/permission resolution, store scoping helpers |
| Logging | `src/lib/logging/logger.ts` | structured JSON, redacts secrets |
| Utilities | `documents.ts`, `audit.ts`, `notifications.ts`, `slug.ts`, `pagination.ts`, `cn.ts`, `use-action.ts` | document numbering via `DocumentSequence`, audit trail, in-app notifications |
| HTTP | `src/lib/http/{api,action-result,params}.ts` | uniform API envelope, safe server-action results, URL param parsing |

## 5. Domain services — Done (typechecked), runtime Pending

| Module | File | What it does |
| --- | --- | --- |
| Inventory | `modules/inventory/{calculations,inventory-service}.ts` | weighted-average costing per store+variant, receive/issue/damage/reserve/release, movement ledger, transfer in-transit |
| Accounting | `modules/accounting/{chart-of-accounts,journal-service,postings}.ts` | balanced journals, period locking, idempotent posting, reversal, account mappings per business event |
| Orders | `modules/orders/{status-machine,order-pricing,order-service}.ts` | server-side pricing, discount allocation, reservation on confirm, ON_HOLD + backfill, dispatch, delivery recognition, cancellation |
| Courier | `server/integrations/steadfast/adapter.ts`, `modules/courier/courier-service.ts` | sandbox-aware HTTP client, per-attempt logging, ambiguity-safe state machine, status sync, returns from provider, manual override |
| COD settlement | `modules/payments/settlement-service.ts` | payment sync, line matching, reconciliation, unallocated handling |
| Returns | `modules/returns/return-service.ts` | return lifecycle, inspection as the only stock step, refunds with caps, exchanges |
| Purchasing | `modules/purchasing/purchasing-service.ts` | landed-cost allocation, partial receipts, supplier payments, adjustments, transfers, expenses |
| Reports | `modules/reports/report-service.ts` | trial balance, GL, P&L, balance sheet, sales, purchases, inventory valuation (with ledger cross-check), store profitability, expenses, payables, courier performance/receivables, courier payment batches, COD settlements, stock integrity, dashboard metrics |
| Products | `modules/products/product-service.ts` | products + variants (always ≥1 variant), SKU uniqueness, safe variant deletion (deactivate when history exists), categories, brands, attributes |
| Media | `modules/media/storage.ts` | driver abstraction, magic-number validation, generated keys outside the repo, authenticated serving |
| Jobs | `server/jobs/{job-runner,jobs}.ts` | DB mutex (10-min TTL), run history, time budget, per-job error isolation, timing-safe cron secret |

## 6. HTTP API & server actions — Done

**Routes**

- `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/active-store`
- `GET /api/products/search` (order builder typeahead with live availability)
- `GET /api/customers/search`
- `GET /api/media/:id` (authenticated image streaming, `nosniff`)
- `POST /api/notifications/read-all`
- `GET /api/orders/:id/returnable` (delivered-minus-returned quantities for the return form)
- `POST|GET /api/jobs/:job` (cron entry point, constant-time `CRON_SECRET` check, per-job DB lock)

**Server actions** (all return `ActionResult<T>`; permission checked inside the action, never by the UI alone)

| File | Actions |
| --- | --- |
| `order-actions.ts` | create, confirm, cancel, deliver, dispatch in-house, status update/override, submit to Steadfast, cancel consignment |
| `product-actions.ts` | save product, archive, categories, brands, image upload/link/delete |
| `inventory-actions.ts` | create adjustment, create/dispatch/receive transfer (partial receipts + shortfall write-off), reorder point |
| `count-actions.ts` | start / save / post stock count (variance posting) |
| `production-actions.ts` | create production batch (inputs → outputs, value-conserving) |
| `purchasing-actions.ts` | create purchase (landed cost), receive purchase, supplier payment, expense, save supplier |
| `return-actions.ts` | create, approve, receive, inspect (per-line GOOD/DAMAGED/UNSALEABLE/MISSING), refund (+ audited exception), pay refund, order search |
| `courier-actions.ts` | submit batch, sync statuses, reconcile consignment, override status, cancel consignment, sync/pull/reconcile COD payments, match payment line, order search for matching |
| `accounting-actions.ts` | sync COA, save/deactivate account, post manual journal, reverse journal, create period, lock/close/reopen period |
| `admin-actions.ts` | save/activate store, grant/revoke store access, save user, set user status, reset password, save role, save settings, sync permissions |
| `account-actions.ts` | change own password, update profile, revoke other sessions |
| `notification-actions.ts` | mark one/all read |
| `job-actions.ts` | run a job now (same path and lock as cron) |

## 7. UI — Done, every route in the sidebar exists

App shell: sticky header, store switcher (persists to the session), notification bell,
user menu, grouped collapsible sidebar, mobile bottom tab bar.

| Page | Route | State |
| --- | --- | --- |
| Login | `/login` | Done |
| Dashboard | `/dashboard` | Done — KPI cards, revenue trend, order status donut, recent orders, low stock, held orders |
| Orders list | `/orders` | Done — status tabs with counts, search, filters, pagination |
| New order | `/orders/new` | Done — product typeahead with live availability, customer lookup, discount + reason, live totals |
| Order detail | `/orders/[id]` | Done — items, status history, journals, courier panel, payments, return/exchange/refund entry points, refund history, notes and actions; after-sales work remains linked to this source order |
| Products list / new / edit | `/products`, `/products/new`, `/products/[id]` | Done — variants, attributes, per-store stock, images |
| Categories / Brands | `/products/categories`, `/products/brands` | Done |
| Inventory | `/inventory` | Done — stock on hand, reserved/awaiting inspection/damaged, value, movement ledger, reorder points |
| Adjustments | `/inventory/adjustments`, `/inventory/adjustments/new` | Done — reason required, value posted to the ledger, history |
| Transfers | `/inventory/transfers`, `/new`, `/[id]` | Done — dispatch, receive with shortfall (written off at source WAC), audited |
| Stock counts | `/inventory/counts`, `/new`, `/[id]` | Done — snapshot at start, worksheet, post variance through adjustments |
| Production | `/inventory/production`, `/new` | Done — cost-reconciliation preview (inputs consumed vs outputs produced must agree) |
| Suppliers | `/suppliers`, `/suppliers/[id]` | Done — ledger with opening balance, purchases, payments, outstanding |
| Purchases | `/purchases`, `/new`, `/[id]` | Done — landed cost allocation, partial receiving (GRN), supplier payments |
| Expenses | `/expenses` | Done — category → account mapping, posted to the ledger |
| Customers | `/customers`, `/customers/[id]` | Done — lifetime value, order history, returns, contact block. New customer is created inline on the order screen |
| Returns | `/returns`, `/new`, `/[id]` | Done — started from original order details; approval → receipt → one-time inspection → refund; return-linked refunds remain on the return, direct order-level refunds start from order detail, and all refunds share the per-order paid-amount cap; above-cap refunds need `returns.refund_exception` and a written reason |
| Courier | `/courier` | Done — consignment list with provider status vs our state, status sync, override display |
| Settlements | `/settlements`, `/[id]` | Done — COD statements, line-by-line matching (never guessed), reconcile with allocation + unallocated remainder |
| Accounting | `/accounting` | Done — month P&L, ledger integrity check, recent postings, periods |
| Chart of accounts | `/accounting/accounts` | Done — grouped by type, system accounts locked, install/sync standard COA |
| Journals | `/accounting/journals`, `/[id]`, `/new` | Done — source filters, balanced manual entry, reversal with reason |
| Opening balances | `/accounting/opening-balances` | Done — balanced opening journal, live equity preview, refuses late or duplicate openings |
| Owner's capital | `/accounting/owner-movements` | Done — investments and withdrawals, never expense accounts, refuses an overdrawing withdrawal |
| Payroll | `/payroll` | Done — employees and monthly runs; accrual and payment are separate postings |
| Cash sessions | `/cash` | Done — one open drawer per store, derived expected cash, variance inside tolerance posts nothing, material variance requires an explanation and posts to 5320 |
| Periods | `/accounting/periods` | Done — lock / close (one-way) / reopen with reason |
| Reports | `/reports` | Done — management summary with range + store filter |
| Sales report | `/reports/sales` | Done — by day/store/channel, revenue, COGS, refunds, margin |
| Financials | `/reports/financials` | Done — P&L, balance sheet, trial balance from journal lines |
| General ledger | `/reports/ledger` | Done — per account, opening balance, running balance |
| Inventory valuation | `/reports/inventory` | Done — WAC value vs `1200 Inventory`, difference flagged |
| Order reports | `/reports/orders` | Done — order volume, lifecycle status and linked details |
| Purchase reports | `/reports/purchases` | Done — status breakdown; committed totals exclude draft and cancelled purchases |
| Courier reports | `/reports/courier` | Done — submission lifecycle by record creation date, with order links permission-gated |
| Courier payment reports | `/reports/payments` | Done — batch totals and matched order lines; store view includes only lines matched to that store, unallocated cash is not assigned |
| Expense reports | `/reports/expenses` | Done — category/month grouping plus transaction detail |
| Store profitability | `/reports/profitability` | Done — revenue, COGS, expenses and margin derived from posted journal lines |
| Payables | `/reports/payables` | Done — store-filtered purchase balances; unassigned supplier opening balances are omitted in a store-only view |
| COD receivables | `/reports/cod` | Done — all unsettled courier COD with age and store scope |
| Stores | `/stores` | Done — create/edit, deactivate guard (stock/open orders), per-store user access |
| Users | `/users` | Done — roles, store access, status, password reset, temporary password shown once |
| Roles | `/users/roles` | Done — permission matrix by module, system roles read-only, catalogue sync |
| Audit trail | `/audit` | Done — filter by action, search summaries, who/when/entity |
| Background jobs | `/jobs` | Done — registered jobs + schedules, run now, full run history |
| Settings | `/settings` | Done — declared settings only, previous value audited, environment read-out |
| Notifications | `/notifications` | Done — personal + role-addressed, mark all read |
| Account | `/account`, `/account/password` | Done — profile, roles, sessions, password change (revokes other devices) |

## 8. Build health

- `npm run typecheck` → **0 errors**.
- `npm run build` → **succeeds**; 82 dashboard pages and 17 API handlers compile. Static
  generation emits expected `PrismaClientInitializationError` messages because this sandbox
  ships stub query-engine files; the build exits zero, but no route has been exercised against
  a live database.
- `npm test` → **168 tests, 19 files, all green** (pure/unit logic; no database).
- `npm run lint` → **0 problems**, including the client-boundary rules.
- `npm run verify:all` → schema-SQL check, lint, typecheck and tests all pass.
- `node scripts/verify-schema-sql.mjs` → passes (`0001_init`, 78,003 bytes; 824 columns, 121
  foreign keys, 40 enum columns checked against the data model).

Counts at this milestone: 82 dashboard pages, 17 API route handlers, 15 server-action
files, 13 domain modules, 75 Prisma models.

## 9. Pending work (ordered)

1. **End-to-end verification against a real MySQL instance.** Everything here is typechecked
   and built; nothing has executed against a database (stub engines, and this sandbox has no
   MySQL server). What exists instead of a claim:
   - `npm run doctor` (`scripts/doctor.mjs`) checks env, secret strength, the Prisma engine
     binary, migration/model agreement, database reachability, applied-migration state and
     whether the database is seeded. Exit codes 0 / 1 / 2, `--json` for automation. It was run
     in this sandbox and correctly reported the stub engine and the missing database.
   - The first deploy must run `prisma migrate deploy`, `npm run db:seed`, `npm run doctor`,
     then walk one order → delivery → COD settlement → return → refund
     (`docs/BUSINESS_RULES.md` §9).
   - The service-level integration tier (real database, transaction rollback per test) is still
     unwritten; `docs/TESTING.md` §4 lists the exact scenarios it must cover.
2. **Broader automated tests.** 168 unit tests cover money/rounding, proportional allocation,
   journal balance, weighted-average costing, refund caps, permissions, document numbering,
   settings declaration + wiring, opening-balance arithmetic, backorder queue selection, owner
   capital direction, payroll accrual/payment direction and net-pay arithmetic, the real posting
   engine (delivery, purchase receipt, courier settlement including its non-reconciling guard,
   stock adjustments, sales returns with damaged-goods split, refunds per payment method — every
   entry asserted balanced), cash sessions (float not double-counted, shortage and overage
   direction, unexplained variance refused), chart-of-accounts integrity (no duplicate codes, every
   mapped account protected from deletion, conventional numeric blocks), exchanges (even swap,
   balance collected, refund handed back, fee as income, stock legs posted separately), CSV
   export escaping and formula injection, error mapping, navigation, page authorization (every
   sidebar route gates on its advertised permission; every `revalidatePath` target exists) and
   permission coverage (every catalogue code is checked somewhere). Still missing: service-level tests with a real (or containerised)
   database — reservations on confirm, hold backfill, settlement idempotency, period lock,
   transfer shortfall posting, production value conservation.
3. ~~Docs~~ **Done**: README, ARCHITECTURE, DATABASE, BUSINESS_RULES, API,
   STEADFAST_INTEGRATION, DEPLOYMENT_HOSTINGER, BACKUP_AND_RECOVERY, TESTING — all in `docs/`.
   Keep them updated when policy changes; each names the file that enforces the rule it
   documents.
4. ~~Opening balances~~ **Done**: `/accounting/opening-balances` posts a balanced
   `OPENING_BALANCE` journal against `3200 Opening Balance Equity`
   (`postOpeningBalances`, `postOpeningBalancesAction`). Guarded by: balance-sheet accounts
   only, one side per account, refuses a self-balancing set, refuses a second opening for the
   same date, and refuses an opening dated after journal activity already exists. Covered by
   `tests/unit/opening-balances.test.ts`.
5. Owner movements — ~~done~~: `/accounting/owner-movements` records investments
   (`Dr cash / Cr 3010`) and withdrawals (`Dr 3020 / Cr cash`), refuses a withdrawal that would
   overdraw the account, links each to its journal, and is covered by
   `tests/unit/owner-movements.test.ts`.
   **Payroll — done**: `/payroll` manages employees (code, designation, employment type,
   monthly salary, store) and payroll runs. Accrual (`Dr 5230 Salaries / Cr 2100 Payroll
   Payable`) and payment (`Dr 2100 / Cr cash`) are two separate postings, keyed separately for
   idempotency so a retry cannot pay twice. A duplicate period is refused by a database unique
   index; a deduction above gross is refused; an employee with unpaid payroll cannot be marked
   as left. Covered by `tests/unit/payroll.test.ts`.
   **Cash sessions — done**: `/cash` opens one drawer per store, records cash in/out with a
   required note, derives expected cash from the movements (never typed in), and closes against a
   physical count. A difference inside `TILL_TOLERANCE` posts nothing; anything larger needs an
   explanation of at least ten characters and posts to `5320 Cash Over / Short`. Covered by
   `tests/unit/cash-sessions.test.ts`.
   **Exchanges — done**: `/returns/exchanges` lists every swap and `/returns/exchanges/new`
   records one. The returned units are reversed at the price the customer paid, the replacement is
   a counter sale on the order's own revenue account, the handling fee is income (4030), and only
   the difference moves cash. Stock moves in the same transaction — back in at the original cost,
   out at today's weighted average — and the two postings are separate entries so a stock failure
   cannot leave the ledger claiming cash that never changed hands. Covered by the exchange cases in
   `tests/unit/postings.test.ts`.
6. ~~Exchanges UI~~ **Done** (see §5).
7. Report exports — **six CSV routes implemented**; each endpoint requires `reports.export`,
   resolves a safe store scope, and records a best-effort export audit. Format:
   - `GET /api/export/sales` (`reports.export`): order-level rows, 20,000-row cap, every
     download audited (`report.export.sales`), UTF-8 BOM for Excel, CRLF line endings, formula
     injection neutralised (`src/lib/export/csv.ts`, `tests/unit/csv-export.test.ts`).
   - `GET /api/export/inventory` (`reports.export`): valuation rows plus the ledger cross-check
     as footer rows — the difference is printed even when it is non-zero.
   - `GET /api/export/payables` (`reports.export`): per-supplier outstanding; opening balances
     are included only in an all-store view because they are not assigned to a store.
   - `GET /api/export/financials` (`reports.export`): trial balance, then the P&L in the same
     file, then a control block that states whether debits equal credits and by how much when
     they do not. The imbalance is printed rather than hidden.
   - `GET /api/export/cod` (`reports.export`): `?from=&to=&storeId=`, one row per unsettled COD
     order, mirroring the courier's payout advice (gross, COD fee, net expected).
   - `GET /api/export/expenses` (`reports.export`): one row per expense plus a total footer, so
     an accountant can re-group it themselves rather than inheriting our grouping.
   - Still not written: a per-account general-ledger export (the ledger screen pages through
     lines; an export needs a row cap and a decision about which range). No PDF output at all — a
     PDF would need a headless browser, which shared hosting cannot run; CSV plus the browser's
     print-to-PDF is the honest answer on this platform.
8. ~~Settings wiring~~ **Done** — every policy setting is read by the module that enforces it,
   and `tests/unit/settings-wiring.test.ts` fails the build if a declared key loses its reader:

   | Setting | Enforced in | Effect |
   |---|---|---|
   | `selling.allow_negative_stock` | `orders/order-service.ts` (`confirmOrder`) | off → shortfall puts the order `ON_HOLD`; on → order confirms as a recorded backorder and dispatch later refuses the missing units |
   | `selling.low_stock_threshold` | `reports/report-service.ts` (`dashboardMetrics`) | fallback reorder point for products with no explicit reorder level |
   | `selling.return_window_days` | `returns/return-service.ts` (`createReturn`) | returns refused once the window from delivery has closed |
   | `fulfilment.default_courier` | `courier/courier-service.ts` (`submitOrder`) | refuses to send through Steadfast when a different provider is configured |
   | `fulfilment.require_override_reason` | `courier/courier-service.ts` (`overrideCourierStatus`) | raises the justification bar for a manual status override |
   | `stock.count_tolerance` | `server/actions/count-actions.ts` (`postStockCountAction`) | variances within tolerance are not written off |
   | `stock.allow_transfer_shortfall` | `purchasing/purchasing-service.ts` (`receiveTransfer`) | off → a short receipt is rejected instead of written off as transfer loss |
   | `accounting.require_period_for_postings` | `accounting/journal-service.ts` (`postJournal`) | on → a posting with no covering period is rejected (`PERIOD_LOCKED`) |

   Descriptive-only keys (`accounting.inventory_method`, `business.*`, `invoice.*`,
   `notification.*`) are recorded for the audit and rendered in the UI; they are listed
   explicitly in the test's allow-list rather than silently skipped.

## 10. Decisions worth remembering

- **Single database, no per-store schemas.** Every stock/accounting row carries `storeId`.
- **Discounts require a reason**, and only roles with `orders.discount` may apply them.
- **On hold is a first-class state**, not an error: partial reservations are kept and
  outstanding quantities are backfilled oldest-first by a job.
- **Delivery is the only recognition point** for revenue, COGS and courier receivable.
- **Courier state machine is ambiguity-safe**: a timeout marks `NEEDS_REVIEW`; the app never
  retries a submission that might have succeeded.
- **`ConsignmentState.NEEDS_REVIEW` was added to the enum** because the service already
  produced that state — the migration was regenerated rather than the domain model bent to
  fit the original enum.
- **`CreateOrderLine` is a narrow input type** (variant + qty + optional manual price);
  prices are always resolved server-side so the client cannot inject a price.
- **`formatting/date.ts` must not import `server-only`** — client components render relative
  timestamps and date inputs.
- **No Google Fonts at build time** (the shared host may not reach fonts.googleapis.com and a
  failed font fetch must not break the deploy); a local font stack is used.
