import type { Metadata } from 'next';
import Link from 'next/link';
import {
  BusinessDetails,
  GrievanceOfficer,
  LegalArticle,
  MailLink,
} from '@/components/marketing/legal-article';

export const metadata: Metadata = { title: 'Contact Us' };

const link = 'font-medium text-primary hover:underline';

export default function ContactPage() {
  return (
    <LegalArticle title="Contact Us" updated="17 December 2026">
      <section>
        <h2>Write to us</h2>
        <p>
          For questions about Reachu, your account, plans or payments, email <MailLink />. We aim to
          reply within one working day.
        </p>
        <p>
          Already a customer? Write from the email address you sign in with, so we can find your
          account quickly.
        </p>
      </section>

      <section>
        <h2>Business details</h2>
        <BusinessDetails />
      </section>

      <section>
        <h2>Grievance Officer</h2>
        <p>For complaints, including about how we handle personal data:</p>
        <GrievanceOfficer />
      </section>

      <section>
        <h2>Got a WhatsApp message from a business using Reachu?</h2>
        <p>
          Reply <strong className="text-foreground">STOP</strong> in that chat to stop its marketing
          messages. For other questions about your data, contact that business first; see our{' '}
          <Link className={link} href="/privacy">
            Privacy Policy
          </Link>
          .
        </p>
      </section>
    </LegalArticle>
  );
}
