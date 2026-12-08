# Testing

```bash
npm test            # vitest run — 170 tests, 19 files, no database
npm run typecheck   # tsc --noEmit
npm run verify:all  # schema SQL + typecheck + tests
npm run test:watch  # during development
```

## 1. Why these tests and not others

This environment cannot run the Prisma native engines, so the suite is deliberately built from
**pure logic**: the parts where a mistake is silent and expensive. A UI test would tell you a
button is clickable; these tests tell you the books balance.

Every test asserts a business rule, not an implementation detail. If a test needs a database to
make its point, it belongs in the integration tier (§4) which is not yet built.

## 2. What is covered

| File | Tests | What it protects |
| --- | --- | --- |
| `tests/unit/money.test.ts` | 12 | rounding policy (2dp money, 4dp cost, 3dp qty), null handling, float-trap immunity, largest-remainder allocation always summing exactly |
| `tests/unit/journal-validation.test.ts` | 9 | a journal cannot be unbalanced, one-sided, double-sided on a line, or empty; sub-paisa rounding tolerated, one paisa rejected |
| `tests/unit/valuation.test.ts` | 8 | weighted-average recomputation on receipt, issue at current average, average reset at zero stock, transfer value conservation, no drift over 50 receipts |
| `tests/unit/returns-eligibility.test.ts` | 7 | refund cap by returned value *and* by amount actually paid, per-order cap across multiple returns, no money created by rounding |
| `tests/unit/permissions.test.ts` | 14 | ADMIN bypass, "all of" vs "any of" semantics, role matrices, report-store default/denial rules, every role permission exists, and every catalogue permission is checked somewhere in `src` — three are listed as not-yet-enforced rather than silently ignored |
| `tests/unit/documents.test.ts` | 5 | number format, zero padding past 6 digits, per-scope sequences, yearly reset |
| `tests/unit/settings.test.ts` | 8 | unique/namespaced keys, valid groups, boolean and numeric defaults parse, safe shipped defaults, every setting is described |
| `tests/unit/navigation.test.ts` | 8 | every sidebar link resolves to a real `page.tsx`, every declared permission exists, no duplicate routes, mobile bar stays small, href-based client filtering retains permitted parent links, and every `revalidatePath` target is a route that exists — it caught a stale `/refunds` target |
| `tests/unit/settings-wiring.test.ts` | 2 | **every declared policy setting is actually read** by the module that enforces it — a setting nobody reads is a lie in the UI. Reads the source tree; fails if a key loses its reader or moves module |
| `tests/unit/opening-balances.test.ts` | 5 | opening-boundary equity is derived exactly at paisa precision; a self-balancing set is refused, an insolvent opening debits the owner |
| `tests/unit/backorder-queue.test.ts` | 6 | the allocation queue serves `ON_HOLD` **and** backordered `CONFIRMED` orders in true age order; tie-break is deterministic; dispatched/reserved orders excluded |
| `tests/unit/csv-export.test.ts` | 10 | CSV escaping, CRLF, UTF-8 BOM, decimal precision preserved, and formula-injection neutralisation (`=`, `+`, `-`, `@`) without mangling genuine negative amounts |
| `tests/unit/owner-movements.test.ts` | 8 | runs the **real** `postOwnerMovement`: an investment is `Dr cash / Cr 3010`, a withdrawal is `Dr 3020 / Cr cash`, neither touches a 5xxx account, and both balance to the paisa |
| `tests/unit/postings.test.ts` | 26 | the real posting engine with `postJournal` mocked: delivery recognition (revenue, delivery income, COGS, COD receivable), purchase receipt with freight capitalised, courier settlement clearing the receivable **and refusing a non-reconciling statement**, stock adjustments (damage vs shrinkage vs found stock), sales returns keeping damaged goods out of saleable stock, refunds crediting the method actually used, and exchanges (even swap, cash collected, cash refunded, fee as income, stock legs as a separate entry); every entry is independently re-checked for balance and non-negative lines |
| `tests/unit/payroll.test.ts` | 7 | runs the **real** `postPayroll` with the journal mocked: accrual is `Dr 5230 / Cr 2100`, payment is `Dr 2100 / Cr 1010` — it caught the original implementation double-debiting salaries on payment |
| `tests/unit/cash-sessions.test.ts` | 13 | the real `openCashSession` / `closeCashSession` over an in-memory Prisma double: the opening float is not counted twice, a second open drawer is refused, the drawer agreeing posts nothing, a 0.75 difference is tolerance, a shortage is `Dr 5320 / Cr 1010`, an overage is `Dr 1010 / Cr 5320`, and an unexplained material variance is refused without closing the session |
| `tests/unit/chart-of-accounts.test.ts` | 6 | the seed array itself: no duplicate code (the seed upserts by code, so a duplicate silently overwrites an account's type), every account sits in its conventional numeric block, every account the posting engine maps to exists **and is a system account**, and every group account is undeletable — it caught 5030 being classed as income inside the expense block and six unmapped system accounts |
| `tests/unit/page-authorization.test.ts` | 9 | reads page, report, export and layout sources: sidebar routes match their advertised permission (or use the shared report gate), dynamic `[id]` routes and CSV exports are gated, report pages use `prepareReport`, restricted settlement queries scope matched lines, order-detail refunds use the returns permission gate, and only serializable hrefs cross into the client shell |
| `tests/unit/error-mapping.test.ts` | 7 | user-facing messages survive; database-down becomes "nothing was saved" not an opaque crash; raw SQL/constraint text and PII never reach the client |

## 3. How to add a test

1. Put it next to its peers in `tests/unit/` and name it after the **rule**, not the function.
2. Import from `@/…` (aliased to `src/` in `vitest.config.ts`).
3. If the module starts with `import 'server-only'`, nothing to do — `tests/setup.ts` stubs it.
4. If it touches `@/lib/db/prisma`, it will throw `Unit tests must not hit the database` — that
   is intentional. Extract the pure rule and test that instead; see how
   `returns-eligibility.test.ts` re-states the service arithmetic.
5. **If you add a setting, the wiring test already covers you.** It scans `src/` for the key
   string and for the module named in its anchor table. Add the key to the catalogue, read it
   where it is enforced, and extend the anchors in `settings-wiring.test.ts`.
6. Prefer a table of cases over repeated `it()` blocks when testing arithmetic.
7. Assert on **money strings** (`toFixed(2)`), not on `Decimal` objects, so a formatting regression
   is caught too.
8. **Test the real function, not a copy of it.** For posting logic, mock
   `@/modules/accounting/journal-service` (returning `postJournal`) and assert the lines the
   service actually produces — see `postings.test.ts` and `payroll.test.ts`. A test that
   re-implements the function only proves the test agrees with itself; the payroll test found a
   genuine double-debit that a mirrored test had passed.

```ts
import { describe, expect, it } from 'vitest';
import { roundMoney } from '@/lib/formatting/money';

describe('my rule', () => {
  it('refuses to create money out of a rounding step', () => {
    expect(roundMoney('0.005').toFixed(2)).toBe('0.01');
  });
});
```

## 4. Not yet automated (do these by hand, or build the tier)

These need a real MySQL instance and are the highest-value next tests:

| Area | Scenario | Expected |
| --- | --- | --- |
| Reservation | confirm an order with insufficient stock | order `ON_HOLD`, partial reservation kept, no negative stock |
| Hold backfill | receive stock for a held order, run the job | reservation completed, order leaves `ON_HOLD` |
| Backorder | confirm with `selling.allow_negative_stock` on, then dispatch before stock arrives | order is `CONFIRMED`/`PARTIALLY_RESERVED`, dispatch refused with the short SKUs named; after stock arrives the same job allocates it and dispatch succeeds |
| Opening balances | post an opening set, then post one dated later | second opening refused (`CONFLICT`); only one `OPENING_BALANCE` journal per date |
| Export | download sales CSV with a customer name starting `=` | cell written as `'=...`, opens as text in Excel |
| Delivery | mark delivered twice | second call is refused or idempotent; revenue posted once |
| Settlement | reconcile with an unmatched line | refused; nothing posted |
| Settlement | reconcile the same statement twice | second call returns "already reconciled", no duplicate journal |
| Period lock | post a journal dated inside a locked period | `PERIOD_LOCKED`, transaction rolled back |
| Transfer | receive short by 2 units | source writes off 2 units at source cost; destination gets the rest |
| Production | outputs valued differently from inputs | preview shows the residual; posting refuses non-zero residual |
| Refund | refund above paid amount without permission | refused |
| Refund | refund above paid amount with permission and reason | posted as an exception, audited |

Suggested shape for that tier: a `docker compose` MySQL + `prisma migrate deploy` + vitest with a
per-test transaction rollback. That is deliberately out of scope here because the sandbox cannot
run the engine — but the schema, the services and the invariants are ready for it.

## 5. Manual acceptance walkthrough

`docs/BUSINESS_RULES.md` §9 is the script: buy → sell → deliver → settle → return → try to break
it → audit. Run it after every deploy. It exercises the exact paths that fail silently if a
transaction boundary is wrong.

## 6. Build gates

A change is not done until all five pass (`npm run verify:all` chains the first four):

```bash
node scripts/verify-schema-sql.mjs   # migration SQL still matches schema.prisma
npm run lint                         # eslint flat config, --max-warnings=0, boundary rules
npm run typecheck                    # zero errors, no `any` shortcuts that hide a bug
npm test                             # all green
npm run build                        # all routes compile as pages
```

If you add a page, `navigation.test.ts` fails unless you add the nav entry **and** the page
exists — that is on purpose. A sidebar link to a 404 is the most common regression in a
growing app.
