import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { EmailJob } from '@wa/shared';
import type { Queue } from 'bullmq';
import { Public } from '../common/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { EMAIL_QUEUE } from '../queue/queue.module';

@Controller('health')
@Public()
@SkipThrottle()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_QUEUE) private readonly queue: Queue<EmailJob>,
  ) {}

  @Get()
  async check(): Promise<{ status: 'ok'; db: 'up'; redis: 'up' }> {
    const [db, redis] = await Promise.allSettled([
      this.prisma.$queryRaw`SELECT 1`,
      this.queue.getJobCounts('waiting'), // round-trip to Redis via the public API
    ]);
    if (db.status === 'rejected' || redis.status === 'rejected') {
      const state = (r: PromiseSettledResult<unknown>) =>
        r.status === 'fulfilled' ? 'up' : 'down';
      throw new ServiceUnavailableException(
        `Dependency unavailable: db=${state(db)}, redis=${state(redis)}`,
      );
    }
    return { status: 'ok', db: 'up', redis: 'up' };
  }
}
