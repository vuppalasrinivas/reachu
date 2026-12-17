/** Audit log entries older than this are deleted by the worker's daily prune. */
export const AUDIT_RETENTION_DAYS = 365;

/** Areas of the app, matching the prefix of an audit action (`<area>.<verb>`). */
export const AUDIT_AREAS = [
  'auth',
  'user',
  'business',
  'contact',
  'contact_import',
  'group',
  'suppression',
  'whatsapp',
  'template',
  'campaign',
  'billing',
  'audit_log',
] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];

export const AUDIT_AREA_LABELS: Record<AuditArea, string> = {
  auth: 'Sign-in & account',
  user: 'Profile',
  business: 'Business settings',
  contact: 'Contacts & consent',
  contact_import: 'Contact imports',
  group: 'Contact groups',
  suppression: 'Opt-out list',
  whatsapp: 'WhatsApp accounts',
  template: 'Templates',
  campaign: 'Campaigns',
  billing: 'Usage & billing',
  audit_log: 'Audit log',
};

const ACTION_LABELS: Record<string, string> = {
  'auth.register': 'Created the account',
  'auth.login': 'Signed in',
  'auth.login_failed': 'Failed sign-in',
  'auth.logout': 'Signed out',
  'auth.password_reset_requested': 'Requested a password reset',
  'auth.password_reset': 'Reset the password',
  'auth.verification_email_sent': 'Sent an email verification link',
  'auth.email_verified': 'Verified their email',
  'user.update_profile': 'Updated their profile',
  'user.password_change': 'Changed their password',
  'business.update': 'Updated business settings',
  'business.member_invited': 'Invited a team member',
  'business.invite_revoked': 'Cancelled a team invitation',
  'business.invite_accepted': 'Joined the team from an invitation',
  'business.member_role_changed': "Changed a team member's role",
  'business.member_removed': 'Removed a team member',
  'contact.create': 'Added a contact',
  'contact.update': 'Edited a contact',
  'contact.delete': 'Deleted a contact',
  'contact.export': 'Exported contacts',
  'contact.opt_in': 'Recorded an opt-in',
  'contact.opt_out': 'Recorded an opt-out',
  'contact.opt_out_keyword': 'Contact replied STOP',
  'contact.opt_in_keyword': 'Contact replied START after STOP',
  'contact_import.upload': 'Uploaded a contact file',
  'contact_import.commit': 'Started a contact import',
  'group.create': 'Created a group',
  'group.update': 'Edited a group',
  'group.delete': 'Deleted a group',
  'suppression.add': 'Added a number to the opt-out list',
  'suppression.remove': 'Removed a number from the opt-out list',
  'whatsapp.connect': 'Connected a WhatsApp number',
  'whatsapp.verify': 'Checked a WhatsApp connection',
  'whatsapp.disconnect': 'Disconnected a WhatsApp number',
  'whatsapp.template_sync': 'Refreshed templates',
  'template.add_manual': 'Added a template by hand',
  'template.submit': 'Submitted a template for review',
  'template.delete': 'Deleted a template',
  'campaign.start': 'Started a campaign',
  'campaign.schedule': 'Scheduled a campaign',
  'campaign.pause': 'Paused a campaign',
  'campaign.resume': 'Resumed a campaign',
  'campaign.cancel': 'Cancelled a campaign',
  'billing.export': 'Exported the cost report',
  'billing.campaign_export': 'Exported a campaign cost report',
  'billing.sync_requested': 'Refreshed Meta cost figures',
  'billing.subscription_started': 'Started a plan upgrade',
  'billing.subscription_cancelled': 'Cancelled the plan',
  'billing.subscription_updated': 'Plan status changed (Cashfree)',
  'audit_log.export': 'Exported the audit log',
};

/** Human-readable description of an action; unknown actions are shown as recorded. */
export function auditActionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}
