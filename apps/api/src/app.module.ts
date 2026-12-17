import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AnalyticsModule } from './analytics/analytics.controller';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { BusinessesModule } from './businesses/businesses.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { ContactsModule } from './contacts/contacts.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PlansModule } from './plans/plans.module';
import { PlatformModule } from './platform/platform.module';
import { TeamModule } from './team/team.module';
import { InboxModule } from './inbox/inbox.module';
import { UsersModule } from './users/users.module';
import { WebhooksModule } from './webhooks/webhooks.controller';
import { WhatsAppModule } from './whatsapp/whatsapp.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AppConfigModule, ENV } from './config/config.module';
import type { Env } from './config/env';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { QueueModule } from './queue/queue.module';

@Module({
  imports: [
    AppConfigModule,
    // In-memory store: per instance. Move to a Redis store before running several API replicas.
    ThrottlerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 100 }],
        skipIf: () => env.NODE_ENV === 'test',
      }),
    }),
    PrismaModule,
    QueueModule,
    AuditModule,
    AuthModule,
    BusinessesModule,
    UsersModule,
    ContactsModule,
    DashboardModule,
    WhatsAppModule,
    CampaignsModule,
    WebhooksModule,
    AnalyticsModule,
    BillingModule,
    PlansModule,
    NotificationsModule,
    TeamModule,
    InboxModule,
    PlatformModule,
  ],
  controllers: [HealthController],
  providers: [
    // Order matters: throttle, then authenticate, then authorize.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
