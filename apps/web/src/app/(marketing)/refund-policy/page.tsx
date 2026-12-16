import type { Metadata } from 'next';
import { SITE } from '@/lib/site';

export const metadata: Metadata = { title: 'Refund & Cancellation Policy' };

const mail = (
  <a className="font-medium text-primary hover:underline" href={`mailto:${SITE.contactEmail}`}>
    {SITE.contactEmail}
  </a>
);

export default function RefundPolicyPage() {
  return (
    <article className="mx-auto max-w-2xl px-4 py-20 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
        Refund &amp; Cancellation Policy
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">Last updated: 16 December 2026</p>

      <div className="mt-10 grid gap-8 text-muted-foreground [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground">
        <section>
          <h2>Plans and billing</h2>
          <p className="mt-2">
            The Starter plan is free. Paid plans are billed monthly in advance, in Indian rupees,
            through our payment partner Cashfree Payments. Your plan renews automatically each month
            until you cancel it.
          </p>
        </section>
        <section>
          <h2>Cancelling</h2>
          <p className="mt-2">
            The business owner can cancel at any time from the Plan page in Reachu, or by revoking
            the auto-pay mandate from their bank or UPI app. You keep the paid plan until the end of
            the month you have paid for, and you are not charged again. After that, Starter limits
            apply. Your contacts, campaigns and reports are not deleted.
          </p>
        </section>
        <section>
          <h2>Refunds</h2>
          <p className="mt-2">
            We do not refund the unused part of a month after a plan is cancelled. If you were
            charged twice, charged after cancelling, or charged in error, write to {mail} within 30
            days of the charge. We refund such charges in full to the original payment method,
            usually within 5–7 working days of approving the refund.
          </p>
        </section>
        <section>
          <h2>WhatsApp message charges</h2>
          <p className="mt-2">
            Meta charges for WhatsApp messages directly, at its own rates, on your WhatsApp Business
            account. Those charges are not part of your Reachu plan, and Reachu cannot refund them.
          </p>
        </section>
        <section>
          <h2>Contact</h2>
          <p className="mt-2">Questions about a payment? Write to {mail}.</p>
        </section>
      </div>
    </article>
  );
}
