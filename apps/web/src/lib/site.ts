/** Public website details. Fill in `social` when the accounts exist; empty entries are hidden. */
export const SITE = {
  url: 'https://reachu.online',
  description:
    'Reachu helps Indian businesses run WhatsApp marketing campaigns to opted-in customers, with delivery reports, replies and opt-outs in one place.',
  /** Shown on the homepage and legal pages. Confirm this mailbox exists before launch. */
  contactEmail: 'hello@reachu.online',
  social: [] as { label: string; href: string }[],
  /**
   * Who runs Reachu, shown on the Contact, Privacy and Terms pages. Cashfree and Meta check these
   * against your KYC documents, so use the name and address exactly as registered (PAN, GST or
   * company records). Empty values are left off the pages.
   */
  business: {
    /** Legal name of the business or person, e.g. "Example Technologies Private Limited". */
    legalName: '',
    /** Registered address, one line per entry. */
    address: [] as string[],
    phone: '',
    /** City whose courts hear disputes under the Terms of Service. */
    jurisdictionCity: '',
    /** Required by the IT Rules 2011 and the DPDP Act; the email falls back to contactEmail. */
    grievanceOfficer: { name: '', email: '' },
  },
};
