'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import { hashPassword, verifyPassword, checkPasswordStrength } from '@/lib/auth/password';
import { recordAudit } from '@/lib/utilities/audit';

/** A user changing their own password: current password required, all other sessions revoked. */
export async function changePasswordAction(raw: unknown): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requireAuth();
    const input = z
      .object({
        currentPassword: z.string().min(1, 'Enter your current password'),
        newPassword: z.string().min(1, 'Enter a new password'),
        confirmPassword: z.string().min(1, 'Confirm the new password'),
      })
      .parse(raw);

    if (input.newPassword !== input.confirmPassword) throw AppError.validation('The new passwords do not match.');
    if (input.newPassword === input.currentPassword) throw AppError.validation('Choose a password different from the current one.');
    const strength = checkPasswordStrength(input.newPassword);
    if (!strength.ok) throw AppError.validation(strength.problems.join(' '));

    const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, email: true, passwordHash: true } });
    if (!user) throw AppError.notFound('User not found.');
    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw AppError.validation('That is not your current password.');
    }

    const passwordHash = await hashPassword(input.newPassword);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, mustChangePass: false, failedLogins: 0, lockedUntil: null },
      });
      // Keep the current session, revoke every other one.
      await tx.session.deleteMany({ where: { userId: user.id, id: { not: session.sessionId } } });
      await recordAudit(tx, session, {
        action: 'users.password_change',
        entityType: 'User',
        entityId: user.id,
        summary: `Password changed by ${user.email}; other sessions revoked`,
      });
    });

    revalidatePath('/account');
    return actionOk(undefined, 'Password changed. Other devices have been signed out.');
  });
}

export async function updateProfileAction(raw: unknown): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requireAuth();
    const input = z
      .object({
        name: z.string().trim().min(2, 'Enter your name').max(160),
        phone: z.string().trim().max(40).optional().nullable(),
        defaultStoreId: z.string().optional().nullable(),
      })
      .parse(raw);

    if (input.defaultStoreId && !session.canAccessAllStores && !session.accessibleStoreIds.includes(input.defaultStoreId)) {
      throw AppError.validation('You do not have access to that store.');
    }

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: session.user.id },
        data: { name: input.name, phone: input.phone || null, defaultStoreId: input.defaultStoreId || null },
      });
      await recordAudit(tx, session, {
        action: 'users.profile_update',
        entityType: 'User',
        entityId: session.user.id,
        summary: `Profile updated by ${session.user.email}`,
      });
    });

    revalidatePath('/account');
    return actionOk(undefined, 'Profile updated.');
  });
}

export async function revokeOtherSessionsAction(): Promise<ActionResult<{ revoked: number }>> {
  return runAction(async () => {
    const session = await requireAuth();
    const result = await prisma.session.deleteMany({ where: { userId: session.user.id, id: { not: session.sessionId } } });
    return actionOk({ revoked: result.count }, result.count ? `${result.count} other session(s) signed out.` : 'No other sessions were active.');
  });
}
