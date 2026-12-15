import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/app/app-shell';
import { ContactsTabs } from '@/components/contacts/contacts-tabs';
import { ImportWizard } from '@/components/contacts/import-wizard';

export const metadata: Metadata = { title: 'Import contacts' };

export default function ImportPage() {
  return (
    <>
      <PageHeader title="Contacts" description="Bring in your customer list from a spreadsheet." />
      <ContactsTabs />
      <div className="max-w-4xl">
        <Suspense>
          <ImportWizard />
        </Suspense>
      </div>
    </>
  );
}
