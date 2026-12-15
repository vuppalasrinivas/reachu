import type { Metadata } from 'next';
import { PageHeader } from '@/components/app/app-shell';
import { ContactsTabs } from '@/components/contacts/contacts-tabs';
import { OptOutList } from '@/components/contacts/opt-out-list';

export const metadata: Metadata = { title: 'Opt-out list' };

export default function OptOutsPage() {
  return (
    <>
      <PageHeader
        title="Contacts"
        description="Numbers that must never receive marketing messages."
      />
      <ContactsTabs />
      <OptOutList />
    </>
  );
}
