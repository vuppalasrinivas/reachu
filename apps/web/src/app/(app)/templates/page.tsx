import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TemplatesPage } from '@/components/templates/templates-page';

export const metadata: Metadata = { title: 'Message Templates' };

export default function Page() {
  return (
    <Suspense>
      <TemplatesPage />
    </Suspense>
  );
}
