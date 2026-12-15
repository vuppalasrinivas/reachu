import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { CampaignValidator } from './campaign-validator';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';

@Module({
  imports: [BillingModule],
  controllers: [CampaignsController],
  providers: [CampaignsService, CampaignValidator],
})
export class CampaignsModule {}
