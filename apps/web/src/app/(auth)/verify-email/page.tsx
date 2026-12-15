import type { Metadata } from 'next';
import { VerifyEmail } from '@/components/auth/verify-email';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Verify email' };

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Verify your email</CardTitle>
      </CardHeader>
      <CardContent>
        <VerifyEmail token={typeof token === 'string' ? token : null} />
      </CardContent>
    </Card>
  );
}
