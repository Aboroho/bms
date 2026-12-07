/**
 * Application error taxonomy.
 *
 * Business services throw `AppError`. The API layer converts it into a JSON envelope and
 * an HTTP status. Internal details (stack traces, provider payloads, credentials) are
 * never returned to the client — they go to the server log instead.
 */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INSUFFICIENT_STOCK'
  | 'INVALID_TRANSITION'
  | 'PERIOD_LOCKED'
  | 'UNBALANCED_JOURNAL'
  | 'PROVIDER_ERROR'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INSUFFICIENT_STOCK: 409,
  INVALID_TRANSITION: 409,
  PERIOD_LOCKED: 423,
  UNBALANCED_JOURNAL: 500,
  PROVIDER_ERROR: 502,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;
  readonly expose: boolean;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
    this.expose = code !== 'INTERNAL_ERROR';
  }

  static validation(message: string, details?: unknown) {
    return new AppError('VALIDATION_ERROR', message, details);
  }
  static unauthenticated(message = 'You must sign in to continue.') {
    return new AppError('UNAUTHENTICATED', message);
  }
  static forbidden(message = 'You do not have permission to perform this action.') {
    return new AppError('FORBIDDEN', message);
  }
  static notFound(message = 'The requested record was not found.') {
    return new AppError('NOT_FOUND', message);
  }
  static conflict(message: string, details?: unknown) {
    return new AppError('CONFLICT', message, details);
  }
  static insufficientStock(message: string, details?: unknown) {
    return new AppError('INSUFFICIENT_STOCK', message, details);
  }
  static invalidTransition(message: string, details?: unknown) {
    return new AppError('INVALID_TRANSITION', message, details);
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/** Normalise any thrown value into a serialisable API error envelope. */
export function toErrorResponse(error: unknown): { status: number; body: Record<string, unknown> } {
  if (isAppError(error)) {
    return {
      status: error.status,
      body: {
        error: {
          code: error.code,
          message: error.expose ? error.message : 'An internal error occurred.',
          ...(error.expose && error.details !== undefined ? { details: error.details } : {}),
        },
      },
    };
  }
  return {
    status: 500,
    body: { error: { code: 'INTERNAL_ERROR', message: 'An internal error occurred.' } },
  };
}
