# ROMS — Retail Operations Management System

A single-tenant retail back office built for a Bangladeshi shop that sells both over the counter
and through Facebook/WhatsApp with Steadfast cash-on-delivery. Orders, stock, purchasing,
courier COD and **real double-entry accounting** live in one system so the numbers on the
reports are the numbers in the books.

- **Stack**: Next.js 15 (App Router, RSC), React 19, TypeScript, Prisma 6, MySQL/MariaDB, Tailwind CSS 3.
- **Hosting target**: ordinary PHP-style shared hosting (Hostinger) — no containers, no Redis,
  no queue worker required. Background work runs from cron against an authenticated endpoint.
- **Language**: UI copy is English; currency BDT, timezone Asia/Dhaka, dates displayed per user locale.

---

## Why it is built this way

Three rules shape the entire codebase:

1. **Delivery is the only revenue recognition point.** A confirmed order reserves stock; nothing
   hits the P&L until the parcel is actually delivered. A returned parcel reverses the sale.
2. **Stock value and the ledger always agree.** Every stock movement writes a movement row *and*
   a balanced journal entry in the same transaction. Weighted-average cost is recomputed on
   receipt, and stock is issued at the current average — never at a "last price".
3. **Money is decimal, never float.** All arithmetic goes through `Prisma.Decimal` with explicit
   rounding policy (`roundMoney` 2dp, `roundCost` 4dp, `roundQty` 3dp) and a largest-remainder
   allocator for splitting discounts and landed costs so the parts add up exactly.

The consequence is a system you can audit: every figure on a report can be traced to a journal
entry, and every journal entry to a document a human created.

---

## Quick start (development)

```bash
# 1. Requirements: Node 20.9+, a MySQL 8 / MariaDB 10.6 database you already own
cp .env.example .env
#    edit DATABASE_URL, AUTH_SECRET, CRON_SECRET, SEED_ADMIN_*

npm install

# 2. Schema and reference data
npm run db:generate          # prisma generate
npm run db:migrate:deploy    # applies prisma/migrations/0001_init
npm run db:seed              # roles, permissions, COA, payment methods, settings, admin, 2 stores

# 3. Run
npm run dev                  # http://localhost:3000
```

The seed prints nothing sensitive, but note:

- `SEED_ADMIN_PASSWORD` must be **10+ characters** and is rejected if it is a known default.
  The script refuses to create a weak administrator.
- The seeded admin is flagged `mustChangePass`; the UI walks them to `/account/password`.
- Re-running the seed is safe: it upserts reference data and **never** overwrites a password.

Default seeded data: 6 roles (ADMIN, MANAGER, ACCOUNTANT, STORE_STAFF, INVENTORY, VIEWER),
~70 permissions, the standard chart of accounts (1xxx–5xxx), 8 payment methods, 5 sales
channels, 9 expense categories, 16 business settings, 2 stores.

## Production build

```bash
npm run build       # next build — must finish with 0 errors
npm start           # next start on the configured port
```

See `docs/DEPLOYMENT_HOSTINGER.md` for the full host setup, cron entries and rollback plan.

---

## Repository map

```
prisma/
  schema.prisma            75 models — the domain in one file, grouped by area
  migrations/0001_init/    the entire schema as SQL (generated from the DMMF, verified)
  seed.ts                  idempotent reference data + first admin
src/
  app/
    (auth)/login/          login screen
    (dashboard)/           82 pages behind the app shell
    api/                   auth, search endpoints, media streaming, cron jobs
  components/
    ui/                    primitives (button, dialog, table, badge…) — no business logic
    shared/                page header, pagination, money/qty, filters, confirm dialog
    forms/                 product picker, customer picker, stock line editor
    layout/                sidebar, mobile nav, store switcher, notification bell
    reports/               report range picker and shell
  lib/
    auth/                  session, password policy, authorization helpers
    permissions/           permission catalogue + default roles (single source of truth)
    formatting/            money & date helpers (client-safe)
    utilities/             documents, audit, notifications, slugs, pagination
    settings/              settings catalogue + server-side resolver
    db/, errors/, http/, logging/, config/
  modules/                 the domain — one folder per area, no React
    orders/ inventory/ production/ purchasing/ returns/ courier/ payments/
    accounting/ reports/ products/ media/
  server/
    actions/               "use server" entry points, one file per area
    jobs/                  job registry + runner (lock, history, timing)
    integrations/steadfast/ courier adapter
  tests under tests/unit/  64 tests over the pure logic
docs/                      implementation ledger and operating documents
```

**Layering rule**: `app/` → `server/actions` → `modules/` → `lib/`. A page never talks to Prisma
for a write, and a module never imports React. This keeps the business rules testable without a
browser and prevents a UI refactor from touching accounting.

---

## What is implemented

Every route in the sidebar exists and is functional:

| Area | Pages |
| --- | --- |
| Selling | dashboard, orders (list/new/detail), customers (+profile), returns (lifecycle incl. inspection & refunds) |
| Returns | return lifecycle, inspection, refunds, and exchanges (swap both halves in one transaction) |
| Fulfilment | courier consignments, COD settlements with line-by-line matching |
| Stock | products, inventory, adjustments, transfers, stock counts, production |
| Buying | purchases (landed cost, partial receiving), suppliers (ledger), expenses |
| Finance | accounting (COA, journals, periods), reports (P&L, balance sheet, ledger, orders, purchases, courier, payments, expenses, profitability, valuation, payables, COD ageing) |
| Administration | stores, users, roles & permissions, audit trail, background jobs, settings, notifications, account |

Numbers, not adjectives: **82 dashboard pages, 17 API handlers, 15 server-action files, 75 models,
170 passing unit tests, `tsc` clean, and a successful sandbox build.** The production build exits zero but logs expected Prisma stub-engine warnings during static generation; real database execution remains unverified.

Deliberately **not** built yet (see `docs/IMPLEMENTATION_PROGRESS.md` §9): PDF documents, and the
service-level integration tier that needs a real MySQL instance. Every screen named in the
sidebar is built, including exchanges, payroll, owner capital, cash sessions and opening
balances.

---

## The five invariants

If you change this system, keep these true:

1. **Balanced journals only.** `validateJournalLines` rejects any entry where debits ≠ credits,
   or where a single line carries both a debit and a credit.
2. **One posting per business event.** `postJournal` is idempotent on `(source, sourceId)` — a
   retried request returns the existing entry instead of double-posting.
3. **Posted entries are immutable.** Corrections are reversals (`reverseJournal`), never edits.
4. **Stock never moves without value.** `adjustStock` writes the movement, the weighted-average
   balance change and the journal together, inside the caller's transaction.
5. **A refund can never exceed what the customer paid** without the `returns.refund_exception`
   permission and a written reason that lands in the audit log.

## Security model

- Session cookie is opaque, hashed in the database, `HttpOnly`, `SameSite=Lax`, expiring.
- Authorization is checked **server-side in every action and page** (`requirePermission`), not by
  hiding buttons. The sidebar filter is convenience only.
- ADMIN implicitly holds every permission so the owner cannot lock themselves out; the last
  active administrator cannot be suspended.
- Login is rate-limited per email and per IP, with lockout after repeated failures.
- Cron is a constant-time secret comparison; jobs take a database lock so overlapping runs skip.
- The audit trail records who/what/when/why for admin actions, overrides and refunds.

## Testing

```bash
npm test            # vitest, 170 tests, no database required
npm run doctor      # preflight: env, Prisma engine, migrations, seed state
npm run typecheck   # tsc --noEmit
npm run verify:all  # schema SQL + typecheck + tests
```

Unit tests cover the parts where a mistake is expensive and silent: rounding and allocation,
journal balance, weighted-average costing, refund caps, permission semantics, document
numbering, settings declarations and their enforcement points, error mapping, and navigation integrity.

## Documentation

- `docs/IMPLEMENTATION_PROGRESS.md` — authoritative status, pending work, design decisions
- `docs/ARCHITECTURE.md` — layering, request lifecycle, why the folder boundaries exist
- `docs/DATABASE.md` — model groups, key columns, indexes and the invariants behind them
- `docs/BUSINESS_RULES.md` — operational policy in plain language (also the UAT script)
- `docs/API.md` — every route and server action with inputs and permissions
- `docs/STEADFAST_INTEGRATION.md` — courier adapter, states, failure handling
- `docs/DEPLOYMENT_HOSTINGER.md` — host setup, cron, backups, rollback
- `docs/BACKUP_AND_RECOVERY.md` — what to back up, restore drill, disaster scenarios
- `docs/TESTING.md` — what is tested, how to add tests, manual acceptance walkthrough
