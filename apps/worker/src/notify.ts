import type { PrismaClient } from '@wa/db';
import { toNoticeEmail, toNotificationRow, type EmailJob, type Notice } from '@wa/shared';

/**
 * Tells a business's owner and admins: an in-app notification each, and an email. Never throws:
 * a notice must not fail the job.
 */
export type Notify = (businessId: string, notice: Notice) => Promise<void>;

export const noNotify: Notify = async () => {};

export function createNotifier(
  prisma: PrismaClient,
  queue: { addBulk(jobs: { name: string; data: EmailJob }[]): Promise<unknown> },
  webAppUrl: string,
  log: (msg: string) => void = console.error,
): Notify {
  return async (businessId, notice) => {
    try {
      const admins = await prisma.businessMember.findMany({
        where: { businessId, role: { in: ['owner', 'admin'] } },
        select: { user: { select: { id: true, email: true, fullName: true } } },
      });
      await prisma.notification.createMany({
        data: admins.map(({ user }) => toNotificationRow(businessId, user.id, notice)),
      });
      await queue.addBulk(
        admins.map(({ user }) => ({
          name: 'notice',
          data: toNoticeEmail(user, notice, webAppUrl),
        })),
      );
    } catch (err) {
      log(`Could not send "${notice.subject}": ${(err as Error).message}`);
    }
  };
}
