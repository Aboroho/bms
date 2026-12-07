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

74 models, 39 enums, covering: users/roles/permissions/store access/sessions, stores,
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
| Reports | `modules/reports/report-service.ts` | trial balance, GL, P&L, balance sheet, sales, inventory valuation (with ledger cross-check), store profitability, expenses, payables, courier receivables, COD settlements, stock integrity, dashboard metrics |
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

**Server actions**

- `server/actions/order-actions.ts` — create, confirm, cancel, deliver, dispatch in-house,
  status update/override, submit to Steadfast, cancel consignment
- `server/actions/product-actions.ts` — save product, archive, categories, brands,
  image upload/link/delete

## 7. UI — Done for the pages below

App shell: sticky header, store switcher (persists to the session), notification bell,
user menu, grouped collapsible sidebar, mobile bottom tab bar.

| Page | Route | State |
| --- | --- | --- |
| Login | `/login` | Done |
| Dashboard | `/dashboard` | Done — KPI cards, 14-day revenue trend, order status donut, recent orders, low stock, held orders |
| Orders list | `/orders` | Done — status tabs with counts, search, status/payment/allocation/type filters, pagination |
| New order | `/orders/new` | Done — product typeahead with live availability, customer lookup, discount + reason, live totals, confirm-or-draft |
| Order detail | `/orders/[id]` | Done — items with returned qty, status history, journals, courier panel incl. attempts, payments, returns, notes, all actions |
| Products list | `/products` | Done — expandable variant rows, stock/value per product, filters, archive |
| New product | `/products/new` | Done — variants, per-variant overrides, attributes, image upload/URL |
| Edit product | `/products/[id]` | Done — full form + stock by store + recent movements |
| Categories / Brands | `/products/categories`, `/products/brands` | Done |

Pages not built yet: inventory, transfers, stock counts, production, purchasing,
suppliers, customers, returns, courier, settlements, accounting (journals, periods, COA),
expenses, reports (all report screens), stores, users/roles, audit log, settings,
notifications, account/password. Their navigation entries exist and currently 404 — they
are the next unit of work.

## 8. Build health

- `npx tsc --noEmit` → **0 errors**
- `npx next build` → compiles and typechecks all routes; the only failure is prerendering
  pages that query the DB, which is expected with stub engines.
- `node scripts/verify-schema-sql.mjs` → passes.

## 9. Pending work (ordered)

1. Inventory UI: stock list, movement ledger, adjustments, transfers, counts, production.
2. Purchasing UI: suppliers, purchase orders, receiving, supplier payments.
3. Customers UI and customer profile.
4. Returns & exchanges UI.
5. Courier & settlement UI (sync, review, manual match).
6. Accounting UI: chart of accounts, journal list/detail, periods, opening balances.
7. Reports UI (all report-service functions).
8. Stores, users/roles, audit log, settings, notifications, account/password.
9. Cron trigger route wiring `executeJob` + `assertJobSecret`.
10. Seed script (roles, permissions, stores, COA, accounting period, payment methods,
    sales channels, expense categories, default settings, admin user from env).
11. Focused tests: pricing/allocation, reservation on confirm + hold, delivery posting,
    settlement matching + idempotency, journal balance & period lock, return caps.
12. Docs: README, ARCHITECTURE, DATABASE, BUSINESS_RULES, API, STEADFAST_INTEGRATION,
    DEPLOYMENT_HOSTINGER, BACKUP_AND_RECOVERY, TESTING.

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
