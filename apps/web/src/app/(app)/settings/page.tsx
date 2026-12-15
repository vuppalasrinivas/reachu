import type { Metadata } from 'next';
import { PageHeader } from '@/components/app/app-shell';
import { BusinessProfileForm } from '@/components/settings/business-profile-form';
import { ChangePasswordForm } from '@/components/settings/change-password-form';
import { MembersCard } from '@/components/settings/members-card';
import { ProfileForm } from '@/components/settings/profile-form';

export const metadata: Metadata = { title: 'Business Settings' };

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Business Settings" description="Manage your business, team and account." />
      <div className="grid max-w-3xl gap-6">
        <BusinessProfileForm />
        <MembersCard />
        <ProfileForm />
        <ChangePasswordForm />
      </div>
    </>
  );
}
