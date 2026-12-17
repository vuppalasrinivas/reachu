import {
  BarChart3,
  CalendarClock,
  CreditCard,
  FileText,
  IndianRupee,
  Inbox,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  Server,
  ScrollText,
  Settings,
  Smartphone,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Hidden from plain members (the API refuses them too). */
  adminOnly?: boolean;
  /** Only for PLATFORM_ADMIN_EMAILS (the person running Reachu), not for customers. */
  platformOnly?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/inbox', label: 'Inbox', icon: Inbox },
  { href: '/contacts', label: 'Contacts', icon: Users },
  { href: '/contact-groups', label: 'Contact Groups', icon: UsersRound },
  { href: '/templates', label: 'Message Templates', icon: FileText },
  { href: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { href: '/scheduled-campaigns', label: 'Scheduled Campaigns', icon: CalendarClock },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/billing', label: 'Usage & Billing', icon: IndianRupee },
  { href: '/plan', label: 'Plan', icon: CreditCard },
  { href: '/whatsapp-accounts', label: 'WhatsApp Accounts', icon: Smartphone },
  { href: '/settings', label: 'Business Settings', icon: Settings },
  { href: '/audit-log', label: 'Audit Log', icon: ScrollText, adminOnly: true },
  { href: '/help', label: 'Help & Support', icon: LifeBuoy },
  { href: '/platform', label: 'Server & AWS', icon: Server, platformOnly: true },
];
