import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import HomePage from '@/app/(marketing)/page';
import { NAV_LINKS } from './content';
import { MobileNav } from './mobile-nav';
import { SiteHeader } from './site-header';

describe('HomePage', () => {
  it('leads with the headline and sends visitors to register', () => {
    render(<HomePage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Reach more customers. Grow your business.',
    );
    const starts = screen.getAllByRole('link', { name: /Get Started Free/ });
    expect(starts.length).toBeGreaterThan(0);
    starts.forEach((a) => expect(a).toHaveAttribute('href', '/register'));
    expect(screen.getByRole('link', { name: /Explore Features/ })).toHaveAttribute(
      'href',
      '#features',
    );
  });

  it('has a section for every navigation link', () => {
    const { container } = render(<HomePage />);
    for (const l of NAV_LINKS) expect(container.querySelector(l.href)).not.toBeNull();
  });

  it('labels the dashboard preview as an illustration with sample data', () => {
    render(<HomePage />);
    expect(
      screen.getByRole('img', { name: /Illustration of the Reachu dashboard/ }),
    ).toBeInTheDocument();
  });

  it('shows the plans’ prices and limits without inventing customer numbers', () => {
    const { container } = render(<HomePage />);
    const pricing = within(container.querySelector('#pricing') as HTMLElement);
    expect(pricing.getByText('Free')).toBeInTheDocument();
    expect(pricing.getByText('₹999')).toBeInTheDocument();
    expect(pricing.getByText('₹2,999')).toBeInTheDocument();
    expect(pricing.getByText('Up to 500 contacts')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/thousands of businesses/i);
  });

  it('answers questions in native disclosure widgets', () => {
    const { container } = render(<HomePage />);
    expect(container.querySelectorAll('#faq details').length).toBeGreaterThanOrEqual(5);
  });
});

describe('SiteHeader', () => {
  it('links Login to the app login page', () => {
    render(<SiteHeader />);
    expect(screen.getByRole('link', { name: /Login/ })).toHaveAttribute('href', '/login');
  });
});

describe('MobileNav', () => {
  it('opens, closes on Escape and closes after choosing a link', async () => {
    const user = userEvent.setup();
    render(<MobileNav />);
    const toggle = screen.getByRole('button', { name: 'Open menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('link', { name: /Login/ })).toHaveAttribute('href', '/login');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('navigation')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    await user.click(screen.getByRole('link', { name: 'Pricing' }));
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
