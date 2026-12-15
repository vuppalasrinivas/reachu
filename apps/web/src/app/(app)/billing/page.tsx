import type { Metadata } from 'next';
import { BillingPage } from '@/components/billing/billing-page';

export const metadata: Metadata = { title: 'Usage & Billing' };

export default function Page() {
  return <BillingPage />;
}
