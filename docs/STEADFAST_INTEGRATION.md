# Steadfast courier integration

Steadfast is the courier that delivers COD parcels in Bangladesh. This document covers what we
call, how we handle its failures, and which assumptions are **not yet verified against a live
account**.

Code: `src/server/integrations/steadfast/adapter.ts` (HTTP only) and
`src/modules/courier/courier-service.ts` (business rules).

---

## 1. Configuration

```
STEADFAST_BASE_URL=https://portal.packzy.com/api/v1
STEADFAST_API_KEY=...
STEADFAST_SECRET_KEY=...
STEADFAST_TIMEOUT_MS=20000
STEADFAST_ENABLED=true
```

Both keys are required. `isSteadfastConfigured()` returns false when either is missing, and the
UI then disables *Submit* / *Sync* with an explicit warning instead of failing at click time.
The courier screens still work for reading past consignments.

## 2. Endpoints used

| Method | Path | Used for |
| --- | --- | --- |
| POST | `/create_order` | submitting a parcel |
| GET | `/status_by_cid/{consignment_id}` | status polling (primary) |
| GET | `/status_by_invoice/{invoice}` | reconciliation when a create timed out |
| GET | `/status_by_trackingcode/{code}` | manual lookup from the courier screen |
| GET | `/get_balance` | account balance (informational) |
| GET | `/payments` | listing COD settlement statements |
| GET | `/payments/{payment_id}` | statement detail |
| GET | `/payment_invoice/{payment_id}` | per-invoice lines of a statement |

Authentication is the two headers `Api-Key` and `Secret-Key` on every request.

Create payload we send: `invoice` (our order number), `recipient_name`, `recipient_phone`,
`recipient_address`, `cod_amount`, `note`, `item_description`, `total_lot`, `delivery_type`.
Create response we read: `consignment_id`, `tracking_code`, `status`.

## 3. Our states vs theirs

We keep three separate columns and never conflate them:

| Column | Owner | Meaning |
| --- | --- | --- |
| `state` | us | `PENDING_SUBMIT → SUBMITTING → SUBMITTED`, or `NEEDS_REVIEW` / `FAILED` / `CANCELLED` |
| `providerStatus` | Steadfast | raw string, stored verbatim, never rewritten |
| `manualStatusOverride` + `manualOverrideReason` | a human | audited, does **not** touch `providerStatus` |

`normalizeCourierStatus()` maps their free text tolerantly (it matches on substrings such as
"delivered", "partial", "cancel", "return", "review", "pending", "in transit") because status
strings are not a documented closed set. An unrecognised status becomes `UNKNOWN` and the
business workflow is **not** advanced — a human decides.

Mapping to our order lifecycle:

| Provider status | Order effect |
| --- | --- |
| any in-transit / pending | `courierStatus` updated only |
| `DELIVERED` | `markDelivered` → stock issued, revenue and COGS recognised |
| `PARTIAL_DELIVERED` | flagged for manual handling; no automatic partial delivery |
| `RETURNED` | consignment return applied: stock back to *awaiting inspection*, never straight to saleable |
| `CANCELLED` / `HOLD` | status only |

## 4. Failure handling (the important part)

The dangerous case is a create request that times out: the parcel may or may not exist. Blind
retries create duplicate parcels that the customer is then charged for twice.

```
submit
  ├─ SUCCESS           → SUBMITTED, save ids, notify
  ├─ REJECTED (4xx)    → FAILED, reason stored, safe to fix and resubmit
  ├─ TIMEOUT / 5xx     → NEEDS_REVIEW  ← never auto-retried
  └─ NOT_CONFIGURED    → refused before any network call
```

For `NEEDS_REVIEW`, the operator uses **Reconcile**: we call `/status_by_invoice/{orderNumber}`
and, if the parcel exists, adopt its identifiers instead of creating a second one. If it does
not exist, the operator may resubmit. Every attempt is written to `CourierSubmissionAttempt`
(request/response payloads) and every sync to `CourierSyncLog`, so the history is complete even
when the network is not.

Batch submission (`submitOrdersAction`) submits up to 50 orders and returns a per-order result.
One failure never rolls back the successes — partial batches are normal and are surfaced as such.

## 5. Status synchronisation

`courier-status-sync` runs every 30 minutes via cron:

1. take up to 25 consignments in `SUBMITTED` whose order is not yet delivered/cancelled/returned,
   oldest sync first;
2. fetch status, store raw JSON, update `providerStatus`/`lastSyncedAt`;
3. on change, append an `OrderStatusHistory` row (dimension `courier`);
4. apply the business workflow if the mapped status is `DELIVERED` or `RETURNED`;
5. log success/failure per consignment.

Delivery application is wrapped so that a *delivery posting failure* (e.g. a locked accounting
period) does not lose the status update — the status is stored, the failure is logged, and the
run is marked `PARTIAL`.

## 6. COD settlements

`courier-payment-sync` (every 2 hours) lists `/payments` for a date window and imports each
statement once, keyed by `(provider, providerPaymentId)`.

Then a human works the statement on `/settlements/[id]`:

1. Each provider line arrives unmatched (we store `tracking_code`, `invoice`, amounts).
2. The accountant searches by tracking code / order number / phone and **explicitly** matches a
   line to an order. The system never guesses — a wrong match charges the wrong customer.
3. When every line is matched, **Reconcile** posts:
   - a cash `Payment` for the net amount,
   - allocation of the gross COD to each matched order (`paymentStatus → COD_SETTLED`),
   - a journal moving `1110 Courier Receivable` to cash, with courier fees as expense,
   - any remainder to an unallocated account, recorded on the statement.
4. The statement becomes immutable; corrections are done by reversing the journal, not by
   editing.

Reconciling twice is harmless: the journal is idempotent on `(source, sourceId)` and the
payment upsert is keyed by the provider payment id.

## 7. Assumptions — verify with a live account before go-live

Recorded here rather than sprinkled through the code, because they are the things a new
integration always gets wrong:

1. **Create idempotency is unverified.** We assume a repeated `invoice` *may* create a duplicate
   parcel, and behave accordingly (no auto-retry).
2. **Rate limits are unknown.** The sync job processes 25 consignments per run and spaces
   calls; if Steadfast throttles, the failure is logged and retried next tick.
3. **Payment detail field names vary in the documented examples.** The adapter reads several
   spellings via `pick()` (`collected_amount` / `amount` / `cash_amount`, etc.). A new spelling
   is a one-line addition in the adapter, not a service change.
4. **Status strings are not a closed enum.** The normaliser is substring-based and defaults to
   `UNKNOWN` (which is inert) rather than guessing.
5. **`delivery_type` 0/1 meaning** (home vs. point delivery) is passed through as configured per
   order; confirm the customer's expectation on the first live parcel.

## 8. Testing without the provider

- The adapter is a thin HTTP layer with a discriminated result type (`SUCCESS`, `REJECTED`,
  `TIMEOUT`, `UNAVAILABLE`, `NOT_CONFIGURED`), so the *service* can be exercised by stubbing the
  client.
- `needs-review` can be produced on demand by pointing `STEADFAST_BASE_URL` at a black-hole
  address with a short timeout — the parcel is then reconciled through the UI.
- The settlement reconciliation path can be tested end-to-end by inserting a
  `CourierPayment` + `CourierPaymentOrder` rows and matching them in the UI without ever
  contacting Steadfast.
