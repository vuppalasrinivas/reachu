import type { Metadata } from 'next';
import { TemplateBuilder } from '@/components/templates/template-builder';

export const metadata: Metadata = { title: 'Create template' };

export default function Page() {
  return <TemplateBuilder />;
}
