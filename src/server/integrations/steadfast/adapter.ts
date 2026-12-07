import 'server-only';
import { env } from '@/lib/config/env';
import { logger } from '@/lib/logging/logger';

/**
 * Steadfast courier adapter.
 *
 * VERIFIED FROM PUBLIC PROVIDER DOCUMENTATION (portal.packzy.com API v1):
 *   Base URL ......... https://portal.packzy.com/api/v1
 *   Authentication ... two headers on every request:
 *                        Api-Key:    <STEADFAST_API_KEY>
 *                        Secret-Key: <STEADFAST_SECRET_KEY>
 *                      Content-Type: application/json, Accept: application/json
 *   Endpoints ........ POST /create_order
 *                      GET  /status_by_cid/{consignment_id}
 *                      GET  /status_by_invoice/{invoice}
 *                      GET  /status_by_trackingcode/{tracking_code}
 *                      GET  /get_balance
 *                      GET  /payments            (paginated; page, per_page, date_from, date_to)
 *                      GET  /payments/{payment_id}
 *                      GET  /payment_invoice/{payment_id}
 *   Create payload ... invoice, recipient_name, recipient_phone, recipient_address,
 *                      cod_amount, note, item_description, total_lot, delivery_type (0/1)
 *   Create response .. { consignment_id, tracking_code, status } (+ optional extras)
 *
 * NOT VERIFIABLE WITHOUT AN ACCOUNT (documented as assumptions in
 * docs/STEADFAST_INTEGRATION.md — mapping is configurable in one place, below):
 *   • Whether the create endpoint is idempotent for a repeated invoice reference.
 *     → We therefore never blind-retry: an uncertain outcome is recorded as UNKNOWN and
 *       reconciled with /status_by_invoice before a second submission is attempted.
 *   • Exact rate limits and error codes.
 *   • Exact field names inside payment detail rows (we accept several documented
 *     spellings via `pick()` so a naming difference degrades gracefully instead of
 *     corrupting settlement data).
 *   • Whether status strings are stable. Statuses are stored verbatim and mapped through
 *     a tolerant normaliser.
 *
 * The adapter never throws on HTTP errors; it returns a discriminated result so that
 * callers can implement independent per-order success/failure handling.
 */

export interface SteadfastCredentials {
  baseUrl: string;
  apiKey: string;
  secretKey: string;
  timeoutMs: number;
}

export function getCredentials(): SteadfastCredentials | null {
  const { baseUrl, apiKey, secretKey, timeoutMs } = env.steadfast;
  if (!apiKey || !secretKey) return null;
  return { baseUrl: baseUrl.replace(/\/$/, ''), apiKey, secretKey, timeoutMs };
}

export function isSteadfastConfigured(): boolean {
  return getCredentials() !== null;
}

export type CourierOutcome = 'SUCCESS' | 'REJECTED' | 'TIMEOUT' | 'UNAVAILABLE' | 'NOT_CONFIGURED';

export interface CourierRequestResult<T> {
  outcome: CourierOutcome;
  data?: T;
  httpStatus?: number;
  errorMessage?: string;
  /** Raw body (truncated) for diagnostics; never contains credentials. */
  raw?: string;
  durationMs: number;
}

export interface CreateOrderPayload {
  invoice: string;
  recipient_name: string;
  recipient_phone: string;
  recipient_address: string;
  cod_amount: number;
  note?: string;
  item_description?: string;
  total_lot?: number;
  delivery_type?: 0 | 1;
}

export interface CreateOrderResponse {
  consignment_id?: number | string;
  tracking_code?: string;
  status?: string;
  message?: string;
}

export interface StatusResponse {
  delivery_status?: string;
  status?: string;
  tracking_code?: string;
  consignment_id?: number | string;
  updated_at?: string;
  delivery_charge?: number | string;
  cod_amount?: number | string;
  note?: string;
}

export interface PaymentListRow {
  payment_id?: number | string;
  id?: number | string;
  date?: string;
  provider_date?: string;
  amount?: number | string;
  total_amount?: number | string;
  [key: string]: unknown;
}

export interface PaymentListResponse {
  data?: PaymentListRow[];
  payments?: PaymentListRow[];
  total?: number;
  current_page?: number;
  last_page?: number;
  per_page?: number;
  [key: string]: unknown;
}

export interface PaymentDetailResponse {
  payment_id?: number | string;
  id?: number | string;
  date?: string;
  total_amount?: number | string;
  amount?: number | string;
  total_cod?: number | string;
  cod_charge?: number | string;
  delivery_charge?: number | string;
  other_charge?: number | string;
  data?: unknown;
  [key: string]: unknown;
}

export interface PaymentInvoiceRow {
  invoice?: string;
  consignment_id?: number | string;
  tracking_code?: string;
  cod_amount?: number | string;
  collected_amount?: number | string;
  cod_charge?: number | string;
  delivery_charge?: number | string;
  other_charge?: number | string;
  net_amount?: number | string;
  status?: string;
  [key: string]: unknown;
}

/** Safely read the first present key from a loosely-typed provider object. */
export function pick<T = unknown>(obj: Record<string, unknown> | null | undefined, ...keys: string[]): T | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== '') return value as T;
  }
  return undefined;
}

class SteadfastClient {
  constructor(private readonly creds: SteadfastCredentials) {}

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    query?: Record<string, string | number | undefined>,
  ): Promise<CourierRequestResult<T>> {
    const started = Date.now();
    const url = new URL(`${this.creds.baseUrl}${path}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.creds.timeoutMs);

    try {
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Api-Key': this.creds.apiKey,
          'Secret-Key': this.creds.secretKey,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        cache: 'no-store',
      });
      const text = await response.text();
      const durationMs = Date.now() - started;
      let parsed: unknown = undefined;
      try {
        parsed = text ? JSON.parse(text) : undefined;
      } catch {
        parsed = undefined;
      }
      if (!response.ok) {
        logger.warn('steadfast.http_error', { path, status: response.status, durationMs });
        return {
          outcome: response.status === 401 || response.status === 403 ? 'REJECTED' : 'REJECTED',
          httpStatus: response.status,
          errorMessage: extractMessage(parsed) ?? `Provider responded ${response.status}`,
          raw: text.slice(0, 1500),
          durationMs,
        };
      }
      return { outcome: 'SUCCESS', data: parsed as T, httpStatus: response.status, raw: text.slice(0, 1500), durationMs };
    } catch (error) {
      const durationMs = Date.now() - started;
      const aborted = error instanceof Error && (error.name === 'AbortError' || /aborted/i.test(error.message));
      logger.warn('steadfast.network_error', { path, aborted, durationMs, error: error instanceof Error ? error.message : String(error) });
      return {
        outcome: aborted ? 'TIMEOUT' : 'UNAVAILABLE',
        errorMessage: aborted
          ? `Request timed out after ${this.creds.timeoutMs}ms — the outcome is UNKNOWN and must be reconciled.`
          : 'Could not reach the courier service.',
        durationMs,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  createOrder(payload: CreateOrderPayload) {
    return this.request<CreateOrderResponse>('POST', '/create_order', payload);
  }

  statusByConsignmentId(consignmentId: string | number) {
    return this.request<StatusResponse>('GET', `/status_by_cid/${encodeURIComponent(String(consignmentId))}`);
  }

  statusByInvoice(invoice: string) {
    return this.request<StatusResponse>('GET', `/status_by_invoice/${encodeURIComponent(invoice)}`);
  }

  statusByTrackingCode(trackingCode: string) {
    return this.request<StatusResponse>('GET', `/status_by_trackingcode/${encodeURIComponent(trackingCode)}`);
  }

  balance() {
    return this.request<{ current_balance?: number }>('GET', '/get_balance');
  }

  listPayments(params: { page?: number; perPage?: number; dateFrom?: string; dateTo?: string } = {}) {
    return this.request<PaymentListResponse>('GET', '/payments', undefined, {
      page: params.page,
      per_page: params.perPage,
      date_from: params.dateFrom,
      date_to: params.dateTo,
    });
  }

  paymentDetail(paymentId: string | number) {
    return this.request<PaymentDetailResponse>('GET', `/payments/${encodeURIComponent(String(paymentId))}`);
  }

  paymentInvoices(paymentId: string | number) {
    return this.request<unknown>('GET', `/payment_invoice/${encodeURIComponent(String(paymentId))}`);
  }
}

function extractMessage(parsed: unknown): string | undefined {
  if (!parsed || typeof parsed !== 'object') return undefined;
  const obj = parsed as Record<string, unknown>;
  const msg = pick<string>(obj, 'message', 'error', 'detail', 'errors');
  if (typeof msg === 'string') return msg;
  if (msg && typeof msg === 'object') {
    const first = Object.values(msg as Record<string, unknown>)[0];
    if (Array.isArray(first)) return String(first[0]);
    if (first) return String(first);
  }
  return undefined;
}

/** Get a configured client, or null when credentials are absent. */
export function getSteadfastClient(): SteadfastClient | null {
  const creds = getCredentials();
  if (!creds) return null;
  return new SteadfastClient(creds);
}

/**
 * Normalise provider status strings to our own courier status vocabulary.
 * Unknown strings map to UNKNOWN rather than guessing, and the raw value is preserved.
 */
export function normalizeCourierStatus(raw: string | null | undefined):
  | 'SUBMITTED'
  | 'IN_REVIEW'
  | 'PENDING'
  | 'DELIVERED'
  | 'PARTIAL_DELIVERED'
  | 'CANCELLED'
  | 'HOLD'
  | 'RETURNED'
  | 'UNKNOWN' {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return 'UNKNOWN';
  if (s.includes('partial')) return 'PARTIAL_DELIVERED';
  if (s.includes('delivered') || s === 'delivered_approval_pending') return 'DELIVERED';
  if (s.includes('cancel') || s.includes('cancelled')) return 'CANCELLED';
  if (s.includes('hold')) return 'HOLD';
  if (s.includes('return')) return 'RETURNED';
  if (s.includes('review') || s.includes('approval')) return 'IN_REVIEW';
  if (s.includes('pending') || s.includes('in_transit') || s.includes('transit') || s.includes('out_for_delivery')) return 'PENDING';
  if (s.includes('success') || s.includes('created') || s.includes('submitted')) return 'SUBMITTED';
  return 'UNKNOWN';
}

/** Numeric coercion that tolerates provider strings like "100.00" or "৳100". */
export function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^0-9.\-]/g, '');
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export type SteadfastClientType = SteadfastClient;
