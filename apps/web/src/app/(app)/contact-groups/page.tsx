import type { Metadata } from 'next';
import { GroupsPage } from '@/components/groups/groups-page';

export const metadata: Metadata = { title: 'Contact Groups' };

export default function Page() {
  return <GroupsPage />;
}
