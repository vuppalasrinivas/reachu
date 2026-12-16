import type { Metadata } from 'next';
import { AcceptInvite } from '@/components/auth/accept-invite';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Join your team' };

export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Join your team on Reachu</CardTitle>
      </CardHeader>
      <CardContent>
        <AcceptInvite token={typeof token === 'string' ? token : null} />
      </CardContent>
    </Card>
  );
}
