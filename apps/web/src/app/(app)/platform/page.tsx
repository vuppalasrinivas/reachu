import type { Metadata } from 'next';
import { PlatformPage } from '@/components/platform/platform-page';

export const metadata: Metadata = { title: 'Server & AWS' };

export default function Page() {
  return <PlatformPage />;
}
