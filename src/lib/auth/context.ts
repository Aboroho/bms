import 'server-only';
import { cache } from 'react';
import { getSession, requireSession, type ActiveSession } from './session';
import { AppError } from '@/lib/errors/app-error';
import type { PermissionCode } from '@/lib/permissions/catalogue';

/**
 * Request-scoped authorization helpers.
 *
 * Every server action, route handler and server component that touches business data
 * must go through one of these. Front-end navigation visibility is a UX nicety, never
 * the security boundary.
 *
 * `cache()` de-duplicates the session lookup within a single React render/request.
 */
export const getAuthContext = cache(async (): Promise<ActiveSession | null> => getSession());

export const requireAuth = cache(async (): Promise<ActiveSession> => requireSession());

export function hasPermission(session: ActiveSession, permission: PermissionCode | PermissionCode[]): boolean {
  if (session.roleCodes.includes('ADMIN')) return true;
  const needed = Array.isArray(permission) ? permission : [permission];
  return needed.every((p) => session.permissionCodes.includes(p));
}

export function hasAnyPermission(session: ActiveSession, permissions: PermissionCode[]): boolean {
  if (session.roleCodes.includes('ADMIN')) return true;
  return permissions.some((p) => session.permissionCodes.includes(p));
}

export async function requirePermission(permission: PermissionCode | PermissionCode[]): Promise<ActiveSession> {
  const session = await requireSession();
  if (!hasPermission(session, permission)) {
    throw AppError.forbidden(
      `Your role does not include the "${Array.isArray(permission) ? permission.join('", "') : permission}" permission.`,
    );
  }
  return session;
}

/** Assert the user may see data belonging to `storeId`. */
export function assertStoreAccess(session: ActiveSession, storeId: string | null | undefined): void {
  if (!storeId) return;
  if (session.canAccessAllStores) return;
  if (!session.accessibleStoreIds.includes(storeId)) {
    throw AppError.forbidden('You do not have access to this store.');
  }
}

/**
 * Resolve the store a write should target, enforcing access.
 * `requested` may come from the UI; it is never trusted on its own.
 */
/** Resolve the store used by a report/export without ever treating missing access as "all stores". */
export function resolveReportStoreId(session: ActiveSession, requested?: string | null): string | null {
  if (session.canAccessAllStores) return requested || null;
  if (session.accessibleStoreIds.length === 0) {
    throw AppError.forbidden('Your account is not assigned to a store.');
  }
  if (requested) {
    assertStoreAccess(session, requested);
    return requested;
  }
  if (session.activeStoreId && session.accessibleStoreIds.includes(session.activeStoreId)) return session.activeStoreId;
  return session.accessibleStoreIds[0] ?? null;
}

export function resolveStoreId(
  session: ActiveSession,
  requested?: string | null,
  options: { required?: boolean } = {},
): string | null {
  const storeId = requested ?? session.activeStoreId ?? (session.accessibleStoreIds.length === 1 ? session.accessibleStoreIds[0] : null);
  if (!storeId) {
    if (options.required === false) return null;
    throw AppError.validation('Select a store to continue.');
  }
  assertStoreAccess(session, storeId);
  return storeId;
}

/** Prisma `where` fragment that limits queries to the stores a user may access. */
export function storeScope(session: ActiveSession, field = 'storeId'): Record<string, unknown> {
  if (session.canAccessAllStores) return {};
  return { [field]: { in: session.accessibleStoreIds } };
}
