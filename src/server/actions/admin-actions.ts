'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import { recordAudit } from '@/lib/utilities/audit';
import { hashPassword, checkPasswordStrength } from '@/lib/auth/password';
import { PERMISSIONS, type PermissionCode } from '@/lib/permissions/catalogue';

// ---------------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------------

export async function saveStoreAction(raw: unknown): Promise<ActionResult<{ storeId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('stores.manage');
    const input = z
      .object({
        id: z.string().optional().nullable(),
        code: z.string().trim().min(2, 'Code is required').max(20).toUpperCase(),
        name: z.string().trim().min(2, 'Name is required').max(120),
        type: z.enum(['RETAIL', 'WAREHOUSE', 'ONLINE', 'OUTLET']).optional(),
        addressLine: z.string().trim().max(255).optional().nullable(),
        city: z.string().trim().max(80).optional().nullable(),
        phone: z.string().trim().max(40).optional().nullable(),
        email: z.string().trim().email('Enter a valid email').max(191).optional().nullable().or(z.literal('')),
        openedAt: z.string().optional().nullable(),
      })
      .parse(raw);

    const storeId = await prisma.$transaction(async (tx) => {
      const data = {
        code: input.code,
        name: input.name,
        type: input.type ?? 'RETAIL',
        addressLine: input.addressLine || null,
        city: input.city || null,
        phone: input.phone || null,
        email: input.email || null,
        openedAt: input.openedAt ? new Date(input.openedAt) : null,
      } as const;

      if (input.id) {
        const existing = await tx.store.findUnique({ where: { id: input.id } });
        if (!existing) throw AppError.notFound('Store not found.');
        if (existing.code !== input.code) {
          const duplicate = await tx.store.findUnique({ where: { code: input.code } });
          if (duplicate) throw AppError.conflict(`Store code ${input.code} is already in use.`);
        }
        await tx.store.update({ where: { id: existing.id }, data });
        await recordAudit(tx, session, {
          action: 'stores.update',
          entityType: 'Store',
          entityId: existing.id,
          storeId: existing.id,
          summary: `Updated store ${input.code} — ${input.name}`,
        });
        return existing.id;
      }

      const duplicate = await tx.store.findUnique({ where: { code: input.code } });
      if (duplicate) throw AppError.conflict(`Store code ${input.code} is already in use.`);
      const created = await tx.store.create({ data });
      await recordAudit(tx, session, {
        action: 'stores.create',
        entityType: 'Store',
        entityId: created.id,
        storeId: created.id,
        summary: `Created store ${created.code} — ${created.name}`,
      });
      return created.id;
    });

    revalidatePath('/stores');
    return actionOk({ storeId }, input.id ? 'Store updated.' : 'Store created.');
  });
}

export async function setStoreActiveAction(storeId: string, isActive: boolean): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('stores.manage');
    await prisma.$transaction(async (tx) => {
      const store = await tx.store.findUnique({ where: { id: storeId } });
      if (!store) throw AppError.notFound('Store not found.');
      if (!isActive) {
        const [stock, orders] = await Promise.all([
          tx.inventoryBalance.count({ where: { storeId, quantityOnHand: { gt: 0 } } }),
          tx.order.count({ where: { storeId, status: { in: ['CONFIRMED', 'PENDING_DISPATCH', 'DISPATCHED'] } } }),
        ]);
        if (stock > 0 || orders > 0) {
          throw AppError.conflict(
            `This store still holds ${stock} stock line(s) and ${orders} open order(s). Transfer the stock and close the orders before deactivating.`,
          );
        }
      }
      await tx.store.update({ where: { id: store.id }, data: { isActive } });
      await recordAudit(tx, session, {
        action: isActive ? 'stores.activate' : 'stores.deactivate',
        entityType: 'Store',
        entityId: store.id,
        storeId: store.id,
        summary: `${isActive ? 'Activated' : 'Deactivated'} store ${store.code}`,
      });
    });
    revalidatePath('/stores');
    return actionOk(undefined, isActive ? 'Store activated.' : 'Store deactivated.');
  });
}

export async function saveStoreAccessAction(input: { storeId: string; userId: string; grant: boolean }): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('stores.manage');
    await prisma.$transaction(async (tx) => {
      const store = await tx.store.findUnique({ where: { id: input.storeId }, select: { id: true, code: true } });
      if (!store) throw AppError.notFound('Store not found.');
      const user = await tx.user.findUnique({ where: { id: input.userId }, select: { id: true, email: true } });
      if (!user) throw AppError.notFound('User not found.');

      if (input.grant) {
        await tx.storeAccess.upsert({
          where: { userId_storeId: { userId: user.id, storeId: store.id } },
          create: { userId: user.id, storeId: store.id },
          update: {},
        });
      } else {
        await tx.storeAccess.deleteMany({ where: { userId: user.id, storeId: store.id } });
      }
      await recordAudit(tx, session, {
        action: input.grant ? 'stores.access_grant' : 'stores.access_revoke',
        entityType: 'StoreAccess',
        entityId: `${user.id}:${store.id}`,
        storeId: store.id,
        summary: `${input.grant ? 'Granted' : 'Revoked'} ${user.email} access to ${store.code}`,
      });
    });
    revalidatePath('/stores');
    revalidatePath('/users');
    return actionOk(undefined, input.grant ? 'Access granted.' : 'Access revoked.');
  });
}

// ---------------------------------------------------------------------------------
// Users & roles
// ---------------------------------------------------------------------------------

export async function saveUserAction(raw: unknown): Promise<ActionResult<{ userId: string; temporaryPassword?: string }>> {
  return runAction(async () => {
    const session = await requirePermission('users.manage');
    const input = z
      .object({
        id: z.string().optional().nullable(),
        name: z.string().trim().min(2, 'Enter the full name').max(160),
        email: z.string().trim().toLowerCase().email('Enter a valid email').max(191),
        phone: z.string().trim().max(40).optional().nullable(),
        roleIds: z.array(z.string()).min(1, 'Assign at least one role'),
        storeIds: z.array(z.string()).optional(),
        defaultStoreId: z.string().optional().nullable(),
        password: z.string().optional().nullable(),
        status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']).optional(),
      })
      .parse(raw);

    return prisma.$transaction(async (tx) => {
      let temporaryPassword: string | undefined;
      let passwordHash: string | null = null;

      if (input.password) {
        const strength = checkPasswordStrength(input.password);
        if (!strength.ok) throw AppError.validation(strength.problems.join(' '));
        passwordHash = await hashPassword(input.password);
      }

      if (input.id) {
        const existing = await tx.user.findUnique({ where: { id: input.id }, include: { roles: true } });
        if (!existing) throw AppError.notFound('User not found.');
        if (existing.id === session.user.id && input.status && input.status !== 'ACTIVE') {
          throw AppError.conflict('You cannot suspend or disable your own account.');
        }
        if (existing.email !== input.email) {
          const duplicate = await tx.user.findUnique({ where: { email: input.email } });
          if (duplicate) throw AppError.conflict('That email address is already registered.');
        }

        await tx.user.update({
          where: { id: existing.id },
          data: {
            name: input.name,
            email: input.email,
            phone: input.phone || null,
            status: input.status ?? existing.status,
            defaultStoreId: input.defaultStoreId || null,
            ...(passwordHash ? { passwordHash, mustChangePass: true } : {}),
          },
        });

        await tx.userRole.deleteMany({ where: { userId: existing.id } });
        await tx.userRole.createMany({ data: input.roleIds.map((roleId) => ({ userId: existing.id, roleId })) });

        if (input.storeIds) {
          await tx.storeAccess.deleteMany({ where: { userId: existing.id } });
          if (input.storeIds.length) {
            await tx.storeAccess.createMany({ data: input.storeIds.map((storeId) => ({ userId: existing.id, storeId })) });
          }
        }

        await recordAudit(tx, session, {
          action: 'users.update',
          entityType: 'User',
          entityId: existing.id,
          summary: `Updated user ${input.email} (${input.roleIds.length} role(s))${passwordHash ? ' and reset the password' : ''}`,
        });
        return actionOk({ userId: existing.id }, 'User updated.');
      }

      const duplicate = await tx.user.findUnique({ where: { email: input.email } });
      if (duplicate) throw AppError.conflict('That email address is already registered.');

      // A new user without a password gets a generated one they must change at first login.
      if (!passwordHash) {
        temporaryPassword = `Tmp-${Math.random().toString(36).slice(2, 10)}${Math.floor(Math.random() * 90 + 10)}`;
        passwordHash = await hashPassword(temporaryPassword);
      }

      const created = await tx.user.create({
        data: {
          name: input.name,
          email: input.email,
          phone: input.phone || null,
          passwordHash,
          mustChangePass: true,
          status: 'ACTIVE',
          defaultStoreId: input.defaultStoreId || null,
        },
      });
      await tx.userRole.createMany({ data: input.roleIds.map((roleId) => ({ userId: created.id, roleId })) });
      if (input.storeIds?.length) {
        await tx.storeAccess.createMany({ data: input.storeIds.map((storeId) => ({ userId: created.id, storeId })) });
      }

      await recordAudit(tx, session, {
        action: 'users.create',
        entityType: 'User',
        entityId: created.id,
        summary: `Created user ${input.email}`,
      });
      return actionOk({ userId: created.id, temporaryPassword }, 'User created.');
    });
  });
}

export async function setUserStatusAction(userId: string, status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED'): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('users.manage');
    if (userId === session.user.id) throw AppError.conflict('You cannot change the status of your own account.');

    await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, email: true, status: true } });
      if (!user) throw AppError.notFound('User not found.');

      const admins = await tx.userRole.count({
        where: { role: { code: 'ADMIN' }, user: { status: 'ACTIVE' } },
      });
      const isAdmin = await tx.userRole.findFirst({ where: { userId, role: { code: 'ADMIN' } } });
      if (isAdmin && status !== 'ACTIVE' && admins <= 1) {
        throw AppError.conflict('This is the last active administrator. Promote another user before locking yourself out.');
      }

      await tx.user.update({ where: { id: user.id }, data: { status } });
      if (status !== 'ACTIVE') {
        // Force every session to re-authenticate.
        await tx.session.deleteMany({ where: { userId: user.id } });
      }
      await recordAudit(tx, session, {
        action: 'users.status_change',
        entityType: 'User',
        entityId: user.id,
        summary: `User ${user.email}: ${user.status} → ${status}`,
      });
    });

    revalidatePath('/users');
    return actionOk(undefined, `User ${status.toLowerCase()}.`);
  });
}

export async function resetPasswordAction(userId: string, password: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('users.reset_password');
    const strength = checkPasswordStrength(password);
    if (!strength.ok) throw AppError.validation(strength.problems.join(' '));

    const hash = await hashPassword(password);
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, email: true } });
      if (!user) throw AppError.notFound('User not found.');
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: hash, mustChangePass: true, failedLogins: 0, lockedUntil: null },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await recordAudit(tx, session, {
        action: 'users.password_reset',
        entityType: 'User',
        entityId: user.id,
        summary: `Password reset for ${user.email}; all sessions revoked`,
      });
    });

    revalidatePath('/users');
    return actionOk(undefined, 'Password reset. The user must choose a new one at next login.');
  });
}

export async function saveRoleAction(raw: unknown): Promise<ActionResult<{ roleId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('roles.manage');
    const input = z
      .object({
        id: z.string().optional().nullable(),
        code: z
          .string()
          .trim()
          .min(2, 'Enter a role code')
          .max(60)
          .regex(/^[a-z0-9_]+$/i, 'Use letters, numbers and underscores only'),
        name: z.string().trim().min(2, 'Enter a role name').max(120),
        description: z.string().trim().max(500).optional().nullable(),
        permissions: z.array(z.string()),
      })
      .parse(raw);

    const valid = new Set(Object.keys(PERMISSIONS));
    const unknown = input.permissions.filter((code) => !valid.has(code));
    if (unknown.length) throw AppError.validation(`Unknown permission(s): ${unknown.join(', ')}`);

    const roleId = await prisma.$transaction(async (tx) => {
      if (input.id) {
        const existing = await tx.role.findUnique({ where: { id: input.id }, include: { _count: { select: { users: true } } } });
        if (!existing) throw AppError.notFound('Role not found.');
        if (existing.isSystem) {
          throw AppError.conflict('System roles are part of the permission model — create a new role instead of editing this one.');
        }
        await tx.role.update({
          where: { id: existing.id },
          data: { name: input.name, description: input.description || null },
        });
        await tx.rolePermission.deleteMany({ where: { roleId: existing.id } });
        if (input.permissions.length) {
          const perms = await tx.permission.findMany({ where: { code: { in: input.permissions } }, select: { id: true } });
          await tx.rolePermission.createMany({ data: perms.map((permission) => ({ roleId: existing.id, permissionId: permission.id })) });
        }
        await recordAudit(tx, session, {
          action: 'roles.update',
          entityType: 'Role',
          entityId: existing.id,
          summary: `Updated role ${existing.code} with ${input.permissions.length} permission(s) — affects ${existing._count.users} user(s)`,
        });
        return existing.id;
      }

      const duplicate = await tx.role.findUnique({ where: { code: input.code.toUpperCase() } });
      if (duplicate) throw AppError.conflict(`Role code ${input.code.toUpperCase()} already exists.`);

      const created = await tx.role.create({
        data: { code: input.code.toUpperCase(), name: input.name, description: input.description || null },
      });
      if (input.permissions.length) {
        const perms = await tx.permission.findMany({ where: { code: { in: input.permissions } }, select: { id: true } });
        await tx.rolePermission.createMany({ data: perms.map((permission) => ({ roleId: created.id, permissionId: permission.id })) });
      }
      await recordAudit(tx, session, {
        action: 'roles.create',
        entityType: 'Role',
        entityId: created.id,
        summary: `Created role ${created.code} with ${input.permissions.length} permission(s)`,
      });
      return created.id;
    });

    revalidatePath('/users/roles');
    revalidatePath('/users');
    return actionOk({ roleId }, input.id ? 'Role updated — affected users see the change at their next request.' : 'Role created.');
  });
}

// ---------------------------------------------------------------------------------
// Business settings
// ---------------------------------------------------------------------------------

export async function saveSettingsAction(raw: unknown): Promise<ActionResult<{ updated: number }>> {
  return runAction(async () => {
    const session = await requirePermission('settings.business');
    const input = z
      .object({
        values: z.array(z.object({ key: z.string().min(1), value: z.string().max(4000) })).min(1, 'Nothing to save'),
      })
      .parse(raw);

    const updated = await prisma.$transaction(async (tx) => {
      const keys = input.values.map((entry) => entry.key);
      const existing = await tx.businessSetting.findMany({ where: { key: { in: keys } } });
      const byKey = new Map(existing.map((setting) => [setting.key, setting]));
      let count = 0;

      for (const entry of input.values) {
        const setting = byKey.get(entry.key);
        if (!setting) throw AppError.validation(`Unknown setting "${entry.key}". Settings are declared by the system, not typed in.`);
        if (setting.value === entry.value) continue;
        await tx.businessSetting.update({
          where: { key: setting.key },
          data: { value: entry.value, updatedBy: session.user.email },
        });
        await recordAudit(tx, session, {
          action: 'settings.update',
          entityType: 'BusinessSetting',
          entityId: setting.key,
          summary: `Setting ${setting.label || setting.key}: "${setting.value.slice(0, 60)}" → "${entry.value.slice(0, 60)}"`,
          metadata: { key: setting.key, group: setting.group },
        });
        count++;
      }
      return count;
    });

    revalidatePath('/settings');
    return actionOk({ updated }, updated ? `${updated} setting(s) saved.` : 'No changes to save.');
  });
}

/** Re-assert the permission catalogue in the database (idempotent; used after a deploy). */
export async function syncPermissionsAction(): Promise<ActionResult<{ created: number; total: number }>> {
  return runAction(async () => {
    const session = await requirePermission('roles.manage');
    const codes = Object.keys(PERMISSIONS) as PermissionCode[];

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.permission.findMany({ select: { code: true } });
      const known = new Set(existing.map((permission) => permission.code));
      const missing = codes.filter((code) => !known.has(code));
      if (missing.length) {
        await tx.permission.createMany({
          data: missing.map((code) => ({
            code,
            module: PERMISSIONS[code].module,
            description: PERMISSIONS[code].description,
          })),
        });
      }
      await recordAudit(tx, session, {
        action: 'roles.permissions_sync',
        entityType: 'Permission',
        entityId: null,
        summary: `Permission catalogue synchronised: ${missing.length} created, ${known.size} already present`,
      });
      return { created: missing.length, total: codes.length };
    });

    revalidatePath('/users/roles');
    return actionOk(result, result.created ? `Added ${result.created} permission(s).` : 'Permission catalogue already complete.');
  });
}
