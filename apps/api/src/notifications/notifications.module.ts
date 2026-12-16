import {
  Controller,
  Get,
  Global,
  HttpCode,
  Inject,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  toNoticeEmail,
  toNotificationRow,
  type EmailJob,
  type Notice,
  type NotificationListDto,
} from '@wa/shared';
import type { Queue } from 'bullmq';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/types';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { EMAIL_QUEUE } from '../queue/queue.module';

/** How many notifications the list shows: the newest ones. */
const LIST_LIMIT = 50;

/**
 * Tells a business's owner and admins: an in-app notification each, and an email. Failures are
 * logged: a notice never breaks the action.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_QUEUE) private readonly emailQueue: Queue<EmailJob>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async notifyAdmins(businessId: string, notice: Notice): Promise<void> {
    try {
      const admins = await this.prisma.businessMember.findMany({
        where: { businessId, role: { in: ['owner', 'admin'] } },
        select: { user: { select: { id: true, email: true, fullName: true } } },
      });
      await this.prisma.notification.createMany({
        data: admins.map(({ user }) => toNotificationRow(businessId, user.id, notice)),
      });
      await this.emailQueue.addBulk(
        admins.map(({ user }) => ({
          name: 'notice',
          data: toNoticeEmail(user, notice, this.env.WEB_APP_URL),
        })),
      );
    } catch (err) {
      this.logger.error(`Could not send "${notice.subject}": ${(err as Error).message}`);
    }
  }

  /** The signed-in person's notifications in their current business, newest first. */
  async list(actor: AuthUser): Promise<NotificationListDto> {
    const where = { userId: actor.userId, businessId: actor.businessId };
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: LIST_LIMIT,
      }),
      this.prisma.notification.count({ where: { ...where, readAt: null } }),
    ]);
    return {
      items: rows.map((n) => ({
        id: n.id,
        title: n.title,
        lines: n.lines,
        actionLabel: n.actionLabel,
        actionPath: n.actionPath,
        read: n.readAt !== null,
        createdAt: n.createdAt.toISOString(),
      })),
      unreadCount,
    };
  }

  async markRead(actor: AuthUser, id?: string): Promise<NotificationListDto> {
    const { count } = await this.prisma.notification.updateMany({
      where: {
        userId: actor.userId,
        businessId: actor.businessId,
        readAt: null,
        ...(id ? { id } : {}),
      },
      data: { readAt: new Date() },
    });
    if (id && !count) {
      const exists = await this.prisma.notification.count({
        where: { id, userId: actor.userId, businessId: actor.businessId },
      });
      if (!exists) throw new NotFoundException('Notification not found');
    }
    return this.list(actor);
  }
}

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<NotificationListDto> {
    return this.notifications.list(user);
  }

  @Post('read-all')
  @HttpCode(200)
  readAll(@CurrentUser() user: AuthUser): Promise<NotificationListDto> {
    return this.notifications.markRead(user);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotificationListDto> {
    return this.notifications.markRead(user, id);
  }
}

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
