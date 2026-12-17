import type { Metadata } from 'next';
import Link from 'next/link';
import {
  BusinessDetails,
  LegalArticle,
  MailLink,
  operatorName,
} from '@/components/marketing/legal-article';
import { SITE } from '@/lib/site';

export const metadata: Metadata = { title: 'Terms of Service' };

const link = 'font-medium text-primary hover:underline';

export default function TermsPage() {
  const us = operatorName();
  const courts = SITE.business.jurisdictionCity
    ? `the courts at ${SITE.business.jurisdictionCity}, India`
    : 'the courts of India';
  return (
    <LegalArticle title="Terms of Service" updated="17 December 2026">
      <section>
        <h2>About these terms</h2>
        <p>
          These terms are an agreement between you and {us} (&ldquo;we&rdquo;, &ldquo;us&rdquo;) for
          the use of Reachu at reachu.online and app.reachu.online. By creating an account or using
          Reachu, you accept these terms on behalf of yourself and the business you register. Our{' '}
          <Link className={link} href="/privacy">
            Privacy Policy
          </Link>{' '}
          and{' '}
          <Link className={link} href="/refund-policy">
            Refund &amp; Cancellation Policy
          </Link>{' '}
          are part of these terms.
        </p>
      </section>

      <section>
        <h2>Who can use Reachu</h2>
        <p>
          Reachu is for businesses. You must be 18 or older and able to enter a binding contract,
          and you must have authority to act for the business you register. Keep your password
          secret and tell us at once if you think someone else has used your account. You are
          responsible for what your team members do in your account.
        </p>
      </section>

      <section>
        <h2>The service</h2>
        <p>
          Reachu lets you manage contacts and consent, send WhatsApp template messages and
          campaigns, read and reply to customer messages, and see delivery reports. Messages are
          delivered through Meta&rsquo;s WhatsApp Business Platform, using a WhatsApp Business
          account that you own and connect. We are not Meta and do not control whether Meta approves
          your templates, delivers a message, limits or blocks your number.
        </p>
      </section>

      <section>
        <h2>Your responsibilities when messaging</h2>
        <p>You agree that you will:</p>
        <ul>
          <li>
            Message only people who have given you their consent to receive WhatsApp messages from
            your business, and record that consent truthfully in Reachu.
          </li>
          <li>Stop messaging anyone who opts out, and not re-add them without fresh consent.</li>
          <li>
            Follow the WhatsApp Business Messaging Policy, the WhatsApp Commerce Policy and
            Meta&rsquo;s terms, and all laws that apply to you, including the Digital Personal Data
            Protection Act, 2023 and consumer protection law.
          </li>
          <li>
            Not send content that is illegal, misleading, fraudulent, hateful, sexually explicit, or
            that infringes someone else&rsquo;s rights, and not promote goods or services that
            WhatsApp or Indian law prohibits.
          </li>
          <li>
            Not use Reachu to send spam, buy or rent contact lists, or try to get around opt-outs,
            plan limits or our security.
          </li>
        </ul>
        <p>
          For your customers&rsquo; personal data, you are the data fiduciary and we process it only
          on your behalf and on your instructions, as described in our Privacy Policy.
        </p>
      </section>

      <section>
        <h2>Plans, payments and WhatsApp charges</h2>
        <p>
          The Starter plan is free. Paid plans are billed monthly in advance in Indian rupees
          through Cashfree Payments and renew automatically until cancelled. Prices and plan limits
          are shown on our website and on the Plan page in the app; any taxes that apply, such as
          GST, are shown when you pay. Cancellations and refunds follow our{' '}
          <Link className={link} href="/refund-policy">
            Refund &amp; Cancellation Policy
          </Link>
          . Meta charges for WhatsApp messages separately, at its own rates, on your WhatsApp
          Business account; those charges are between you and Meta. We may change prices with at
          least 30 days&rsquo; notice by email; the new price applies from your next renewal after
          that.
        </p>
      </section>

      <section>
        <h2>Your content and data</h2>
        <p>
          You keep all rights in your contacts, templates and messages. You give us permission to
          store and process them only as needed to provide Reachu to you. You can export your
          contacts at any time. If your account is closed, we delete your business&rsquo;s data
          within 30 days, except records the law requires us to keep.
        </p>
      </section>

      <section>
        <h2>Suspension and closing your account</h2>
        <p>
          You may stop using Reachu and ask us to close your account at any time. We may suspend or
          close an account that breaks these terms, puts other users or our WhatsApp access at risk,
          or is required to be suspended by law or by Meta. Where we can, we will warn you first and
          give you a chance to fix the problem.
        </p>
      </section>

      <section>
        <h2>Availability</h2>
        <p>
          We work to keep Reachu running and your data safe, but we do not promise that the service
          will be uninterrupted or error-free. We may change or improve features over time; we will
          give notice before removing a feature you pay for.
        </p>
      </section>

      <section>
        <h2>Liability</h2>
        <p>
          Reachu is provided &ldquo;as is&rdquo;, to the extent the law allows. We are not liable
          for indirect or consequential losses, such as lost profits or business, or for actions
          taken by Meta, WhatsApp or payment providers. Our total liability to you for any claim is
          limited to the fees you paid us in the 12 months before the claim. Nothing in these terms
          limits liability that cannot be limited under Indian law.
        </p>
        <p>
          You agree to compensate us for losses arising from your messages, your contact lists, or
          your breach of these terms or of the law.
        </p>
      </section>

      <section>
        <h2>Changes to these terms</h2>
        <p>
          We may update these terms. We will change the date above and email account owners before
          an important change takes effect. If you keep using Reachu after that, the new terms
          apply.
        </p>
      </section>

      <section>
        <h2>Law and disputes</h2>
        <p>
          These terms are governed by the laws of India. Disputes will be heard by {courts}. Please
          write to us first; most problems can be solved quickly.
        </p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>
          Questions about these terms? Write to <MailLink />.
        </p>
        <BusinessDetails />
      </section>
    </LegalArticle>
  );
}
