import 'server-only';
import { prisma } from '@/lib/db/prisma';
import { verifyPassword } from './password';
import { env } from '@/lib/config/env';
import { logger } from '@/lib/logging/logger';

/**
 * Credential verification with practical brute-force protection:
 *  - at most 5 failed attempts per email per 15 minutes,
 *  - at most 20 failed attempts per IP per 15 minutes,
 *  - account lock for 15 minutes after 8 consecutive failures.
 * All attempts are recorded in `login_attempts` for the audit trail.
 */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_EMAIL = 5;
const MAX_PER_IP = 20;
const LOCK_THRESHOLD = 8;
const LOCK_MS = 15 * 60 * 1000;

export interface LoginResult {
  ok: boolean;
  userId?: string;
  reason?: string;
  retryAfterSeconds?: number;
}

export async function attemptLogin(
  email: string,
  password: string,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<LoginResult> {
  const normalizedEmail = email.trim().toLowerCase();
  const since = new Date(Date.now() - WINDOW_MS);

  const [byEmail, byIp] = await Promise.all([
    prisma.loginAttempt.count({ where: { email: normalizedEmail, success: false, createdAt: { gte: since } } }),
    meta.ip
      ? prisma.loginAttempt.count({ where: { ipAddress: meta.ip, success: false, createdAt: { gte: since } } })
      : Promise.resolve(0),
  ]);

  if (byEmail >= MAX_PER_EMAIL || byIp >= MAX_PER_IP) {
    logger.warn('login.rate_limited', { email: normalizedEmail, ip: meta.ip, byEmail, byIp });
    return {
      ok: false,
      reason: 'Too many failed sign-in attempts. Please wait 15 minutes and try again.',
      retryAfterSeconds: Math.ceil(WINDOW_MS / 1000),
    };
  }

  const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

  if (!user) {
    await recordAttempt(normalizedEmail, meta, false, 'unknown_email');
    // Deliberately identical message to avoid user enumeration
    return { ok: false, reason: 'Invalid email or password.' };
  }

  if (user.status !== 'ACTIVE') {
    await recordAttempt(normalizedEmail, meta, false, 'inactive_account', user.id);
    return { ok: false, reason: 'This account is not active. Contact an administrator.' };
  }

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    await recordAttempt(normalizedEmail, meta, false, 'locked', user.id);
    const seconds = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000);
    return { ok: false, reason: `This account is temporarily locked. Try again in ${Math.ceil(seconds / 60)} minutes.`, retryAfterSeconds: seconds };
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    const failed = user.failedLogins + 1;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLogins: failed,
        lockedUntil: failed >= LOCK_THRESHOLD ? new Date(Date.now() + LOCK_MS) : null,
      },
    });
    await recordAttempt(normalizedEmail, meta, false, 'bad_password', user.id);
    logger.warn('login.failed', { userId: user.id, ip: meta.ip, failedCount: failed });
    return { ok: false, reason: 'Invalid email or password.' };
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
  });
  await recordAttempt(normalizedEmail, meta, true, undefined, user.id);

  return { ok: true, userId: user.id };
}

async function recordAttempt(
  email: string,
  meta: { ip?: string; userAgent?: string },
  success: boolean,
  reason?: string,
  userId?: string,
) {
  await prisma.loginAttempt
    .create({
      data: {
        email,
        ipAddress: meta.ip?.slice(0, 64),
        success,
        reason: reason?.slice(0, 120),
        userId,
      },
    })
    .catch((error) => logger.error('login.attempt_record_failed', { error: String(error) }));
}

/** Used by the seed to assert that production does not ship a default password. */
export function isDefaultAdminPassword(password: string): boolean {
  const banned = ['admin123', 'password', 'changeme', 'admin1234', 'roms1234'];
  return banned.includes(password.toLowerCase()) || password.length < 10;
}

export const LOGIN_CONFIG = { MAX_PER_EMAIL, MAX_PER_IP, WINDOW_MS, LOCK_THRESHOLD };
export const sessionCookieName = env.sessionCookieName;
