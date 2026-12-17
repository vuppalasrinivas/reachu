import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ContactPage from '@/app/(marketing)/contact/page';
import PrivacyPage from '@/app/(marketing)/privacy/page';
import TermsPage from '@/app/(marketing)/terms/page';
import { RegisterForm } from '@/components/auth/register-form';
import { SITE } from '@/lib/site';
import { SiteFooter } from './site-footer';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const original = structuredClone(SITE.business);

function fillBusiness() {
  Object.assign(SITE.business, {
    legalName: 'Example Technologies Private Limited',
    address: ['12 MG Road', 'Bengaluru, Karnataka 560001'],
    phone: '+91 98765 43210',
    jurisdictionCity: 'Bengaluru',
    grievanceOfficer: { name: 'A. Kumar', email: 'grievance@reachu.online' },
  });
}

afterEach(() => {
  Object.assign(SITE.business, structuredClone(original));
});

describe('legal pages', () => {
  it('privacy policy covers the sections approvals look for', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Privacy Policy');
    for (const h of [
      'What we collect',
      'Who we share it with',
      'How long we keep it',
      'Cookies',
      'Your rights',
      'Grievance Officer',
    ]) {
      expect(screen.getByRole('heading', { level: 2, name: h })).toBeInTheDocument();
    }
    expect(screen.queryByText(/preparing this page/)).not.toBeInTheDocument();
  });

  it('terms name governing law and link the other policies', () => {
    render(<TermsPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Terms of Service');
    expect(screen.getByText(/governed by the laws of India/)).toHaveTextContent(
      'the courts of India',
    );
    expect(screen.getAllByRole('link', { name: 'Privacy Policy' })[0]).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(
      screen.getAllByRole('link', { name: 'Refund & Cancellation Policy' })[0],
    ).toHaveAttribute('href', '/refund-policy');
  });

  it('shows the business details once they are filled in', () => {
    fillBusiness();
    render(<ContactPage />);
    const details = screen.getByRole('heading', { name: 'Business details' }).parentElement!;
    const d = within(details);
    expect(d.getByText('Example Technologies Private Limited')).toBeInTheDocument();
    expect(d.getByText('12 MG Road')).toBeInTheDocument();
    expect(d.getByRole('link', { name: '+91 98765 43210' })).toHaveAttribute(
      'href',
      'tel:+91 98765 43210',
    );
    const officer = within(
      screen.getByRole('heading', { name: 'Grievance Officer' }).parentElement!,
    );
    expect(officer.getByText('A. Kumar')).toBeInTheDocument();
    expect(officer.getByRole('link', { name: 'grievance@reachu.online' })).toBeInTheDocument();
  });

  it('leaves out empty details and falls back to the contact email', () => {
    render(<ContactPage />);
    const details = within(
      screen.getByRole('heading', { name: 'Business details' }).parentElement!,
    );
    expect(details.getByText('Reachu')).toBeInTheDocument();
    expect(details.queryByText(/Phone:/)).not.toBeInTheDocument();
    const officer = within(
      screen.getByRole('heading', { name: 'Grievance Officer' }).parentElement!,
    );
    expect(officer.getByRole('link', { name: SITE.contactEmail })).toBeInTheDocument();
  });

  it('names the courts of the chosen city', () => {
    fillBusiness();
    render(<TermsPage />);
    expect(screen.getByText(/governed by the laws of India/)).toHaveTextContent(
      'the courts at Bengaluru, India',
    );
  });

  it('footer links to every legal page and the contact page', () => {
    render(<SiteFooter />);
    const legal = within(screen.getByRole('navigation', { name: 'Legal' }));
    expect(legal.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    expect(legal.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    expect(legal.getByRole('link', { name: 'Refunds & Cancellation' })).toHaveAttribute(
      'href',
      '/refund-policy',
    );
    expect(screen.getByRole('link', { name: 'Contact Us' })).toHaveAttribute('href', '/contact');
  });

  it('sign-up tells people they accept the terms and privacy policy', () => {
    render(<RegisterForm />);
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute(
      'href',
      '/terms',
    );
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
      'href',
      '/privacy',
    );
  });
});
