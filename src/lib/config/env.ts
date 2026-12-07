/**
 * Central, validated environment access.
 *
 * Rules:
 *  - Secrets are only ever read on the server (this module is imported exclusively by
 *    server code; nothing here is exposed to the client bundle).
 *  - Missing optional configuration degrades gracefully with a documented warning.
 *  - Missing required configuration in production fails fast with a clear message
 *    rather than producing a half-working system.
 */
import 'server-only';

function readString(name: string, fallback?: string): string | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw;
}

function required(name: string): string {
  const value = readString(name);
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. See .env.example and docs/DEPLOYMENT_HOSTINGER.md.`,
    );
  }
  return value;
}

const isProduction = process.env.NODE_ENV === 'production';

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProduction,
  appName: readString('NEXT_PUBLIC_APP_NAME', 'ROMS')!,
  appUrl: readString('APP_URL', 'http://localhost:3000')!,

  databaseUrl: () => required('DATABASE_URL'),

  authSecret: () => {
    const secret = required('AUTH_SECRET');
    if (secret.length < 32) {
      throw new Error('AUTH_SECRET must be at least 32 characters long.');
    }
    return secret;
  },
  sessionCookieName: readString('SESSION_COOKIE_NAME', 'roms_session')!,
  sessionTtlHours: Number(readString('SESSION_TTL_HOURS', '12')),

  cronSecret: () => required('CRON_SECRET'),

  steadfast: {
    baseUrl: readString('STEADFAST_BASE_URL', 'https://portal.packzy.com/api/v1')!,
    apiKey: readString('STEADFAST_API_KEY', ''),
    secretKey: readString('STEADFAST_SECRET_KEY', ''),
    timeoutMs: Number(readString('STEADFAST_TIMEOUT_MS', '20000')),
    enabled: readString('STEADFAST_ENABLED', 'false') === 'true',
  },

  media: {
    driver: (readString('MEDIA_STORAGE_DRIVER', 'local') as 'local' | 'external') ?? 'local',
    localDir: readString('MEDIA_LOCAL_DIR', './uploads')!,
    publicPrefix: readString('MEDIA_PUBLIC_PREFIX', '/uploads')!,
    maxBytes: Number(readString('MEDIA_MAX_BYTES', String(5 * 1024 * 1024))),
    allowedMime: (readString('MEDIA_ALLOWED_MIME', 'image/jpeg,image/png,image/webp,image/gif') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  },

  currency: readString('DEFAULT_CURRENCY', 'BDT')!,
  timezone: readString('DEFAULT_TIMEZONE', 'Asia/Dhaka')!,
  jobBatchSize: Number(readString('JOB_BATCH_SIZE', '25')),

  seed: {
    adminEmail: readString('SEED_ADMIN_EMAIL', '') ?? '',
    adminPassword: readString('SEED_ADMIN_PASSWORD', '') ?? '',
    adminName: readString('SEED_ADMIN_NAME', 'System Administrator')!,
    store1Name: readString('SEED_STORE_1_NAME', 'Main Store')!,
    store2Name: readString('SEED_STORE_2_NAME', 'Outlet Store')!,
  },
} as const;

/** Startup sanity check used by instrumentation and the health endpoint. */
export function checkRequiredEnv(): { ok: boolean; missing: string[] } {
  const requiredNames = ['DATABASE_URL'];
  if (isProduction) requiredNames.push('AUTH_SECRET', 'CRON_SECRET');
  const missing = requiredNames.filter((n) => !process.env[n]);
  return { ok: missing.length === 0, missing };
}
