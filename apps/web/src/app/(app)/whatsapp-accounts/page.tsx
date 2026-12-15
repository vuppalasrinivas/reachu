import type { Metadata } from 'next';
import { WhatsAppAccountsPage } from '@/components/whatsapp/whatsapp-accounts-page';

export const metadata: Metadata = { title: 'WhatsApp Accounts' };

export default function Page() {
  return <WhatsAppAccountsPage />;
}
