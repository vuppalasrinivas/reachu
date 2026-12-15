import type { Metadata } from 'next';
import { PageHeader } from '@/components/app/app-shell';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Help & Support' };

const faqs = [
  {
    q: 'Can I message anyone whose number I have?',
    a: 'No. WhatsApp and Indian data-protection law require that people agree to receive messages from you. Record how and when each contact agreed, and stop messaging anyone who opts out.',
  },
  {
    q: 'Why do I need approved templates?',
    a: 'Meta only allows businesses to start conversations with pre-approved message templates. You create them in Meta Business Manager and sync them here.',
  },
  {
    q: 'Is my WhatsApp access token safe?',
    a: 'Tokens are encrypted on our servers and are never sent to your browser.',
  },
];

export default function HelpPage() {
  return (
    <>
      <PageHeader title="Help & Support" description="Answers to common questions." />
      <div className="grid max-w-3xl gap-4">
        {faqs.map((f) => (
          <Card key={f.q}>
            <CardHeader>
              <CardTitle className="text-base">{f.q}</CardTitle>
              <CardDescription>{f.a}</CardDescription>
            </CardHeader>
          </Card>
        ))}
        <Card>
          <CardContent className="pt-6 text-sm text-muted-foreground">
            Still stuck? Contact support at your provider&apos;s support address.
          </CardContent>
        </Card>
      </div>
    </>
  );
}
