import type { Metadata } from 'next';
import Link from 'next/link';
import {
  BusinessDetails,
  GrievanceOfficer,
  LegalArticle,
  MailLink,
  operatorName,
} from '@/components/marketing/legal-article';

export const metadata: Metadata = { title: 'Privacy Policy' };

export default function PrivacyPage() {
  const us = operatorName();
  return (
    <LegalArticle title="Privacy Policy" updated="17 December 2026">
      <section>
        <h2>Who we are</h2>
        <p>
          Reachu (reachu.online) is a WhatsApp marketing service for businesses, run by {us}{' '}
          (&ldquo;we&rdquo;, &ldquo;us&rdquo;). This policy explains what personal data we handle,
          why, and the choices you have. It follows India&rsquo;s Digital Personal Data Protection
          Act, 2023 and the Information Technology Act, 2000 and its rules.
        </p>
        <BusinessDetails />
      </section>

      <section>
        <h2>Two kinds of data, two roles</h2>
        <ul>
          <li>
            <strong className="text-foreground">Your account data.</strong> When you sign up and use
            Reachu, we decide how your data is used, so we are responsible for it (the &ldquo;data
            fiduciary&rdquo;).
          </li>
          <li>
            <strong className="text-foreground">Your customers&rsquo; data.</strong> The contacts a
            business adds to Reachu, and the messages it sends and receives, belong to that
            business. The business decides who to message and why; we process the data only on its
            instructions, to provide the service. The business is responsible for having its
            customers&rsquo; consent.
          </li>
        </ul>
      </section>

      <section>
        <h2>What we collect</h2>
        <ul>
          <li>
            Account details: your name, email address, optional phone number, and your password,
            which we store only as a one-way hash (argon2id).
          </li>
          <li>
            Business details: the business name, category, contact phone and email, city, state and
            GSTIN if you give them, and the team members you invite.
          </li>
          <li>
            WhatsApp connection: your WhatsApp Business account and phone number IDs, and the access
            token Meta issues, which we store encrypted.
          </li>
          <li>
            Contacts you add: phone numbers, names, email addresses, custom fields, groups, and a
            record of each person&rsquo;s consent and opt-out.
          </li>
          <li>
            Messages: the templates and campaigns you create, the messages you send, their delivery
            status from WhatsApp, and the messages your customers send to your WhatsApp number.
          </li>
          <li>
            Payments: your plan, subscription status and payment history. Card, UPI and bank details
            are entered on Cashfree Payments&rsquo; pages and are never seen or stored by us.
          </li>
          <li>
            Security records: the IP address and browser of each sign-in, and an audit log of
            important actions in your account.
          </li>
        </ul>
      </section>

      <section>
        <h2>How we use it</h2>
        <ul>
          <li>To run your account and send the WhatsApp messages you ask us to send.</li>
          <li>
            To send you service emails: email verification, password resets, team invites and
            notices about your campaigns, account and plan.
          </li>
          <li>To bill your plan and keep the financial records the law requires.</li>
          <li>To keep the service secure, prevent abuse, and fix problems.</li>
        </ul>
        <p>
          We do not sell personal data, use it for advertising, or use your customers&rsquo; data
          for anything other than providing Reachu to you.
        </p>
      </section>

      <section>
        <h2>Who we share it with</h2>
        <p>Only with the service providers we need to run Reachu:</p>
        <ul>
          <li>
            Meta Platforms (WhatsApp Business Platform), which delivers your messages and sends us
            replies and delivery reports. Meta handles that data under its own terms and may process
            it outside India.
          </li>
          <li>
            Amazon Web Services, which hosts Reachu and its backups in its Mumbai (India) region and
            sends our emails.
          </li>
          <li>Cashfree Payments, which processes plan payments.</li>
        </ul>
        <p>
          We may also disclose data when Indian law requires it, for example to comply with a court
          order or a lawful request from a government authority.
        </p>
      </section>

      <section>
        <h2>How long we keep it</h2>
        <ul>
          <li>Account and business data: while your account is open.</li>
          <li>
            Contacts, consent records and conversations: until your business deletes them, or
            deletes its account. Deleting a contact erases its consent history and conversation at
            once; we keep only the fact that a number opted out, so it is not messaged again.
          </li>
          <li>
            Raw message events from WhatsApp: 30 days. The latest reply shown on a campaign report:
            90 days.
          </li>
          <li>Security audit logs: one year. In-app notifications: 90 days.</li>
          <li>Database backups: 30 days, encrypted.</li>
          <li>
            Billing records: as long as tax law requires. They hold amounts and IDs, not your
            customers&rsquo; names or numbers.
          </li>
        </ul>
      </section>

      <section>
        <h2>How we protect it</h2>
        <p>
          All traffic uses HTTPS. Passwords are hashed, WhatsApp access tokens are encrypted, and
          backups are encrypted. Data is stored in India. Each business can see only its own data,
          and access to our servers is limited to the people who run Reachu.
        </p>
      </section>

      <section>
        <h2>Cookies</h2>
        <p>
          We use three cookies, only to keep you signed in. They are essential for the app to work.
          We use no advertising or analytics cookies and no third-party trackers.
        </p>
      </section>

      <section>
        <h2>Your rights</h2>
        <p>
          You can ask to access, correct or erase your personal data, withdraw consent, and nominate
          someone to exercise these rights for you. You can edit your profile and business details
          in Settings, and export your contacts as CSV. For anything else, including closing your
          account, write to <MailLink />. We will reply within 30 days.
        </p>
      </section>

      <section>
        <h2>If a business messaged you through Reachu</h2>
        <p>
          Reply <strong className="text-foreground">STOP</strong> to that business on WhatsApp and
          it will not be able to send you marketing messages through Reachu again. To see, correct
          or delete what the business holds about you, contact the business: it controls that data.
          If you cannot reach it, write to us and we will pass on your request.
        </p>
      </section>

      <section>
        <h2>Children</h2>
        <p>Reachu is for businesses. You must be 18 or older to create an account.</p>
      </section>

      <section>
        <h2>Changes to this policy</h2>
        <p>
          If we change this policy, we will update the date above, and tell account owners by email
          before an important change takes effect.
        </p>
      </section>

      <section>
        <h2>Grievance Officer</h2>
        <p>
          For complaints about how we handle personal data, contact our Grievance Officer. We
          acknowledge complaints within 48 hours and resolve them within 30 days.
        </p>
        <GrievanceOfficer />
        <p>
          If you are not satisfied with our response, you may complain to the Data Protection Board
          of India. See also our <Link href="/terms">Terms of Service</Link>.
        </p>
      </section>
    </LegalArticle>
  );
}
