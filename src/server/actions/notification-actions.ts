'use server';

import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { prisma } from '@/lib/db/prisma';

export async function markNotificationReadAction(notificationId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requireAuth();
    const notification = await prisma.notification.findUnique({ where: { id: notificationId }, select: { userId: true, roleCode: true } });
    if (!notification) return actionOk(undefined, 'Notification no longer exists.');

    const mine = notification.userId === session.user.id;
    const roleWide = notification.userId === null && notification.roleCode !== null && session.roles.some((role) => role.code === notification.roleCode);
    if (!mine && !roleWide) throw new Error('That notification does not belong to you.');

    await prisma.notification.update({ where: { id: notificationId }, data: { isRead: true, readAt: new Date() } });
    revalidatePath('/notifications');
    revalidatePath('/dashboard');
    return actionOk(undefined, 'Marked as read.');
  });
}

export async function markAllNotificationsReadAction(): Promise<ActionResult<{ count: number }>> {
  return runAction(async () => {
    const session = await requireAuth();
    const result = await prisma.notification.updateMany({
      where: {
        isRead: false,
        OR: [{ userId: session.user.id }, { userId: null, roleCode: { in: session.roles.map((role) => role.code) } }],
      },
      data: { isRead: true, readAt: new Date() },
    });
    revalidatePath('/notifications');
    revalidatePath('/dashboard');
    return actionOk({ count: result.count }, result.count ? `${result.count} notification(s) marked read.` : 'Nothing unread.');
  });
}
