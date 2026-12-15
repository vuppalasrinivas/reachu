import { Controller, Get, Module, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  analyticsOverviewQuerySchema,
  type AnalyticsOverviewDto,
  type AnalyticsOverviewQuery,
  type CampaignReportDto,
} from '@wa/shared';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser } from '../common/types';
import { AnalyticsService } from './analytics.service';

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  overview(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(analyticsOverviewQuerySchema)) q: AnalyticsOverviewQuery,
  ): Promise<AnalyticsOverviewDto> {
    return this.analytics.overview(user.businessId, q.days);
  }

  @Get('campaigns/:id')
  campaign(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '7' })) id: string,
  ): Promise<CampaignReportDto> {
    return this.analytics.campaignReport(user.businessId, id);
  }
}

@Module({ controllers: [AnalyticsController], providers: [AnalyticsService] })
export class AnalyticsModule {}
