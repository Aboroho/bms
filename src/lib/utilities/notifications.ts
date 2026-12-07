import 'server-only';
import { prisma } from '@/lib/db/prisma';
import { logger } from '@/lib/logging/logger';

/**
 * In-app notifications. Used for operational events that need attention:
 * on-hold orders, failed courier submissions, payments needing review, etc.
 */
export interface NotificationInput {
  userId?: string | null;
  roleCode?: string | null;
  type?: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR' | 'ACTION_REQUIRED';
  title: string;
  message?: string | null;
  link?: string | null;
  orderId?: string | null;
}

type Db = typeof prisma | Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function notify(db: Db, input: NotificationInput): Promise<void> {
  try {
    await (db as typeof prisma).notification.create({
      data: {
        userId: input.userId ?? null,
        roleCode: input.roleCode ?? null,
        type: input.type ?? 'INFO',
        title: input.title.slice(0, 200),
        message: input.message?.slice(0, 1000) ?? null,
        link: input.link?.slice(0, 400) ?? null,
        orderId: input.orderId ?? null,
      },
    });
  } catch (error) {
    logger.exception('notification.write_failed', error, { title: input.title });
  }
}

/** Notify every user holding a role code (resolved at read time, not fan-out). */
export async function notifyRole(db: Db, roleCode: string, input: Omit<NotificationInput, 'roleCode'>) {
  await notify(db, { ...input, roleCode });
}
