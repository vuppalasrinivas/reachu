import type { Metadata } from 'next';
import { CampaignCostPage } from '@/components/billing/campaign-cost-page';

export const metadata: Metadata = { title: 'Campaign cost' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampaignCostPage id={id} />;
}
