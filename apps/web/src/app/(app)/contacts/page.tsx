import { Upload } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { PageHeader } from '@/components/app/app-shell';
import { AddContactDialog } from '@/components/contacts/add-contact-dialog';
import { ContactsTable } from '@/components/contacts/contacts-table';
import { ContactsTabs } from '@/components/contacts/contacts-tabs';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Contacts' };

export default function ContactsPage() {
  return (
    <>
      <PageHeader
        title="Contacts"
        description="People you can message once they've agreed to hear from you."
        actions={
          <div className="flex gap-2">
            <Button asChild variant="outline">
              <Link href="/contacts/import">
                <Upload /> Import
              </Link>
            </Button>
            <AddContactDialog />
          </div>
        }
      />
      <ContactsTabs />
      <Suspense>
        <ContactsTable />
      </Suspense>
    </>
  );
}
