import type { Metadata } from 'next';
import { LegalPlaceholder } from '@/components/marketing/legal-placeholder';

export const metadata: Metadata = { title: 'Privacy Policy', robots: { index: false } };

export default function PrivacyPage() {
  return <LegalPlaceholder title="Privacy Policy" />;
}
