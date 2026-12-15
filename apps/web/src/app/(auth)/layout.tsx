import { Brand } from '@/components/brand';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-muted px-4 py-10">
      <div className="mb-6">
        <Brand />
      </div>
      <div className="w-full max-w-md">{children}</div>
    </main>
  );
}
