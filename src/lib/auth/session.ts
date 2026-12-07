import 'server-only';
import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/db/prisma';
import { env } from '@/lib/config/env';
import { AppError } from '@/lib/errors/app-error';

/**
 * Server-side session management.
 *
 *  - The cookie carries a 32-byte random token (base64url). Only its SHA-256 hash is
 *    stored in `sessions`, so a read-only database compromise cannot mint sessions.
 *  - Cookies are HttpOnly, SameSite=Lax, Secure in production, scoped to "/".
 *  - Sessions expire after SESSION_TTL_HOURS of absolute lifetime; `lastSeenAt` is
 *    refreshed on access (but never extended beyond the absolute expiry).
 *  - Logout revokes the row immediately (not just the cookie).
 */
const SESSION_TOKEN_BYTES = 32;

export function generateSessionToken(): string {
  return crypto.randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  mustChangePass: boolean;
  employeeCode?: string | null;
}

export interface ActiveSession {
  sessionId: string;
  expiresAt: Date;
  activeStoreId: string | null;
  user: SessionUser;
  roleCodes: string[];
  roles: Array<{ code: string; name: string }>;
  permissionCodes: string[];
  accessibleStoreIds: string[];
  canAccessAllStores: boolean;
}

export async function createSession(userId: string, meta: { ip?: string; userAgent?: string } = {}) {
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + env.sessionTtlHours * 60 * 60 * 1000);

  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
      ipAddress: meta.ip?.slice(0, 64),
      userAgent: meta.userAgent?.slice(0, 400),
    },
  });

  const store = await cookies();
  store.set(env.sessionCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProduction,
    path: '/',
    expires: expiresAt,
  });

  return { session, token };
}

/** Read and validate the current session. Returns null when unauthenticated. */
export async function getSession(): Promise<ActiveSession | null> {
  const store = await cookies();
  const token = store.get(env.sessionCookieName)?.value;
  if (!token) return null;

  const tokenHash = hashToken(token);
  const row = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          roles: {
            include: {
              role: { include: { permissions: { include: { permission: true } } } },
            },
          },
          storeAccess: true,
        },
      },
    },
  });

  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt.getTime() <= Date.now()) {
    await prisma.session.update({ where: { id: row.id }, data: { revokedAt: new Date() } }).catch(() => undefined);
    return null;
  }
  if (row.user.status !== 'ACTIVE') return null;

  const roleCodes = row.user.roles.map((r) => r.role.code);
  const permissionCodes = Array.from(
    new Set(row.user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.code))),
  );
  const canAccessAllStores = roleCodes.includes('ADMIN') || permissionCodes.includes('stores.access.all');

  // touch lastSeenAt at most once a minute to avoid a write per request
  if (Date.now() - row.lastSeenAt.getTime() > 60_000) {
    prisma.session
      .update({ where: { id: row.id }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);
  }

  return {
    sessionId: row.id,
    expiresAt: row.expiresAt,
    activeStoreId: row.activeStoreId,
    user: {
      id: row.user.id,
      email: row.user.email,
      name: row.user.name,
      mustChangePass: row.user.mustChangePass,
      employeeCode: null,
    },
    roleCodes,
    roles: row.user.roles.map((r) => ({ code: r.role.code, name: r.role.name })),
    permissionCodes,
    accessibleStoreIds: row.user.storeAccess.map((s) => s.storeId),
    canAccessAllStores,
  };
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(env.sessionCookieName)?.value;
  if (token) {
    await prisma.session
      .updateMany({ where: { tokenHash: hashToken(token) }, data: { revokedAt: new Date() } })
      .catch(() => undefined);
  }
  store.delete(env.sessionCookieName);
}

export async function setActiveStore(sessionId: string, storeId: string | null): Promise<void> {
  await prisma.session.update({ where: { id: sessionId }, data: { activeStoreId: storeId } });
}

/** Require an authenticated session or throw a 401 AppError. */
export async function requireSession(): Promise<ActiveSession> {
  const session = await getSession();
  if (!session) throw AppError.unauthenticated();
  return session;
}
