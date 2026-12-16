import { PLANS as PLANS_BY_ID, type PlanId } from '@wa/shared';
import {
  BarChart3,
  GraduationCap,
  HeartPulse,
  MessageCircle,
  ShieldCheck,
  ShoppingCart,
  Store,
  Upload,
  UsersRound,
  UtensilsCrossed,
  Zap,
  Megaphone,
  Link2,
  LineChart,
  type LucideIcon,
} from 'lucide-react';

/**
 * Homepage copy. Every claim here must match what the product does today: no prices, customer
 * counts or features that are not built.
 */

export const NAV_LINKS = [
  { label: 'Features', href: '#features' },
  { label: 'Pricing', href: '#pricing' },
  { label: 'How it Works', href: '#how-it-works' },
  { label: 'About', href: '#about' },
  { label: 'Contact', href: '#contact' },
] as const;

export interface Feature {
  title: string;
  description: string;
  icon: LucideIcon;
  /** Tailwind classes for the icon tile. */
  tone: string;
}

export const FEATURES: Feature[] = [
  {
    title: 'WhatsApp Campaigns',
    description:
      'Send approved message templates to your opted-in customers, now or on a schedule.',
    icon: MessageCircle,
    tone: 'bg-emerald-50 text-emerald-700',
  },
  {
    title: 'Contact Management',
    description:
      'Import contacts from a spreadsheet, organise them in groups and keep their consent on record.',
    icon: UsersRound,
    tone: 'bg-violet-50 text-violet-700',
  },
  {
    title: 'Detailed Reports',
    description:
      'See what was delivered, read and replied to as WhatsApp reports it, campaign by campaign.',
    icon: BarChart3,
    tone: 'bg-sky-50 text-sky-700',
  },
  {
    title: 'Easy & Powerful',
    description: 'A guided campaign builder, live progress and a cost estimate before you send.',
    icon: Zap,
    tone: 'bg-amber-50 text-amber-700',
  },
  {
    title: 'Secure & Reliable',
    description:
      'Encrypted WhatsApp credentials, separate data for every business and a full audit log.',
    icon: ShieldCheck,
    tone: 'bg-indigo-50 text-indigo-700',
  },
];

export const INDUSTRIES: { label: string; icon: LucideIcon }[] = [
  { label: 'Retail Stores', icon: Store },
  { label: 'Restaurants', icon: UtensilsCrossed },
  { label: 'E-commerce', icon: ShoppingCart },
  { label: 'Healthcare', icon: HeartPulse },
  { label: 'Education', icon: GraduationCap },
];

export const STEPS: { title: string; description: string; icon: LucideIcon }[] = [
  {
    title: 'Connect WhatsApp',
    description:
      'Link your WhatsApp Business number through Meta’s official sign-up. Your access token is stored encrypted.',
    icon: Link2,
  },
  {
    title: 'Upload contacts',
    description:
      'Import a CSV or add contacts one by one, and record how each person agreed to hear from you.',
    icon: Upload,
  },
  {
    title: 'Create a campaign',
    description:
      'Pick an approved template, choose who receives it, fill in the details and send or schedule it.',
    icon: Megaphone,
  },
  {
    title: 'Track results',
    description:
      'Follow delivery, reads, replies and opt-outs as they arrive, and see why any message failed.',
    icon: LineChart,
  },
];

export interface Plan {
  id: PlanId;
  audience: string;
  features: string[];
  cta: { label: string; href: 'register' | 'contact' };
  highlighted?: boolean;
}

const contacts = (id: PlanId) =>
  `Up to ${PLANS_BY_ID[id].limits.contacts.toLocaleString('en-IN')} contacts`;

/** Names, prices and limits come from @wa/shared PLANS, which the app enforces. */
export const PLANS: Plan[] = [
  {
    id: 'starter',
    audience: 'For trying Reachu with your first campaigns.',
    features: [
      'One WhatsApp number',
      contacts('starter'),
      'Contacts, groups and CSV import',
      'Campaigns and scheduling',
      'Delivery and reply reports',
    ],
    cta: { label: 'Get started free', href: 'register' },
  },
  {
    id: 'growth',
    audience: 'For businesses that message customers every week.',
    features: ['Everything in Starter', contacts('growth'), 'Analytics across campaigns'],
    cta: { label: 'Start free, upgrade any time', href: 'register' },
    highlighted: true,
  },
  {
    id: 'business',
    audience: 'For teams running several numbers or brands.',
    features: [
      'Everything in Growth',
      `Up to ${PLANS_BY_ID.business.limits.whatsappNumbers} WhatsApp numbers`,
      contacts('business'),
      'Audit log of every change',
    ],
    cta: { label: 'Talk to us', href: 'contact' },
  },
];

export const FAQS: { q: string; a: string }[] = [
  {
    q: 'Do I need a WhatsApp Business account?',
    a: 'Yes. Reachu sends through the official WhatsApp Business Platform from Meta. You connect your own business number during sign-up, and Reachu walks you through it.',
  },
  {
    q: 'Can I message any phone number I have?',
    a: 'No. Reachu only sends marketing messages to contacts with a recorded opt-in. Having someone’s number is not consent, so contacts without an opt-in are skipped and shown in the campaign report.',
  },
  {
    q: 'What happens when a customer replies STOP?',
    a: 'They are opted out straight away. Reachu records the opt-out as evidence and skips them in every later campaign.',
  },
  {
    q: 'Who charges for the messages?',
    a: 'Meta charges for WhatsApp messages at its own rates, separately from Reachu. Reachu shows an estimate before you send.',
  },
  {
    q: 'Is my data safe?',
    a: 'Your WhatsApp access token is encrypted and never sent to the browser. Each business’s data is kept separate, and important actions are written to an audit log.',
  },
  {
    q: 'Does Reachu use unofficial WhatsApp tools?',
    a: 'No. Reachu uses only Meta’s official WhatsApp Cloud API, so your number is not put at risk by automation tools.',
  },
];
