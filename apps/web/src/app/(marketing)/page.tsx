import type { Metadata } from 'next';
import { About, ContactCta } from '@/components/marketing/about-contact';
import { Faq } from '@/components/marketing/faq';
import { Features, Industries } from '@/components/marketing/features';
import { Hero } from '@/components/marketing/hero';
import { HowItWorks } from '@/components/marketing/how-it-works';
import { Pricing } from '@/components/marketing/pricing';
import { SITE } from '@/lib/site';

const TITLE = 'Reachu: WhatsApp marketing for Indian businesses';

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { absolute: TITLE },
  description: SITE.description,
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    url: '/',
    siteName: 'Reachu',
    title: TITLE,
    description: SITE.description,
    locale: 'en_IN',
  },
  twitter: { card: 'summary', title: TITLE, description: SITE.description },
};

/** Public homepage. Signed-in visitors are sent to /dashboard by the proxy. */
export default function HomePage() {
  return (
    <>
      <Hero />
      <Features />
      <Industries />
      <HowItWorks />
      <Pricing />
      <Faq />
      <About />
      <ContactCta />
    </>
  );
}
