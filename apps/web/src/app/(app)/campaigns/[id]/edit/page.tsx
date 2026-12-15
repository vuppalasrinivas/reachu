import type { Metadata } from 'next';
import { CampaignWizard } from '@/components/campaigns/campaign-wizard';

export const metadata: Metadata = { title: 'Edit campaign' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampaignWizard campaignId={id} />;
}
