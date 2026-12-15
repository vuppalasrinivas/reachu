import {
  BarChart3,
  CheckCheck,
  ChevronDown,
  FileText,
  LayoutDashboard,
  Megaphone,
  Send,
  Settings,
  UsersRound,
  Eye,
} from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Illustrative product preview: a dashboard and a phone showing a campaign message. All numbers
 * are sample data, not connected to any account. It is one image to assistive technology.
 */
export function ProductPreview({ className }: { className?: string }) {
  return (
    <div
      role="img"
      aria-label="Illustration of the Reachu dashboard with sample campaign statistics, and a phone showing a WhatsApp offer message"
      className={cn('relative', className)}
    >
      <div aria-hidden className="pointer-events-none select-none">
        <DashboardMock />
        <PhoneMock className="absolute -bottom-12 -right-3 hidden w-44 sm:block lg:-bottom-14 lg:-right-4" />
      </div>
    </div>
  );
}

const SIDEBAR = [
  { label: 'Dashboard', icon: LayoutDashboard, active: true },
  { label: 'Campaigns', icon: Megaphone },
  { label: 'Contacts', icon: UsersRound },
  { label: 'Analytics', icon: BarChart3 },
  { label: 'Templates', icon: FileText },
  { label: 'Settings', icon: Settings },
];

const STATS = [
  {
    label: 'Campaigns',
    value: '24',
    delta: '+12%',
    icon: Send,
    tone: 'bg-sky-50 text-sky-700',
  },
  {
    label: 'Contacts',
    value: '12.5K',
    delta: '+8%',
    icon: UsersRound,
    tone: 'bg-emerald-50 text-emerald-700',
  },
  {
    label: 'Read rate',
    value: '72%',
    delta: '+5%',
    icon: Eye,
    tone: 'bg-violet-50 text-violet-700',
  },
];

function DashboardMock() {
  return (
    <div className="overflow-hidden rounded-2xl border bg-white shadow-[0_24px_60px_-20px_rgba(16,80,50,0.25)] sm:mr-32 lg:[transform:perspective(1600px)_rotateY(-5deg)_rotateX(2deg)]">
      <div className="flex">
        <aside className="hidden w-32 shrink-0 border-r bg-sidebar p-3 sm:block lg:hidden xl:block">
          <div className="mb-4 flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Send className="size-3.5" />
          </div>
          <ul className="grid gap-0.5 text-[11px]">
            {SIDEBAR.map(({ label, icon: Icon, active }) => (
              <li
                key={label}
                className={cn(
                  'flex items-center gap-2 rounded-md px-2 py-1.5 text-muted-foreground',
                  active && 'bg-accent font-medium text-accent-foreground',
                )}
              >
                <Icon className="size-3.5" />
                {label}
              </li>
            ))}
          </ul>
        </aside>
        <div className="min-w-0 flex-1 p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold">Dashboard</p>
              <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                Sample data
              </span>
            </div>
            <span className="flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1 text-[10px] text-muted-foreground">
              Last 30 days <ChevronDown className="size-3" />
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {STATS.map(({ label, value, delta, icon: Icon, tone }) => (
              <div key={label} className="rounded-xl border bg-white p-2.5 sm:p-3 xl:px-2.5">
                <span
                  className={cn('mb-2 flex size-6 items-center justify-center rounded-md', tone)}
                >
                  <Icon className="size-3.5" />
                </span>
                <p className="truncate text-[10px] text-muted-foreground xl:text-[9.5px]">
                  {label}
                </p>
                <p className="text-base font-bold sm:text-lg">{value}</p>
                <p className="text-[10px] font-medium text-emerald-700">↗ {delta}</p>
              </div>
            ))}
          </div>
          <PerformanceChart />
        </div>
      </div>
    </div>
  );
}

/* Sample weekly series. Colours validated as a categorical set (CVD-safe, 3:1 on white). */
const SERIES = [
  { label: 'Sent', color: '#2563eb', values: [4000, 6500, 7400, 9600] },
  { label: 'Delivered', color: '#059669', values: [3500, 5800, 6600, 8600] },
  { label: 'Read', color: '#9333ea', values: [2300, 3800, 4600, 6300] },
] as const;
const W = 300;
const H = 120;
const PAD = { l: 26, r: 58, t: 8, b: 20 };
const MAX = 10_000;
const x = (i: number) => PAD.l + (i * (W - PAD.l - PAD.r)) / 3;
const y = (v: number) => PAD.t + (1 - v / MAX) * (H - PAD.t - PAD.b);

function PerformanceChart() {
  return (
    <div className="mt-3 rounded-xl border bg-white p-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold">Campaign performance</p>
        <ul className="flex gap-3 text-[10px] text-muted-foreground">
          {SERIES.map((s) => (
            <li key={s.label} className="flex items-center gap-1">
              <span className="size-2 rounded-full" style={{ background: s.color }} />
              {s.label}
            </li>
          ))}
        </ul>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
        {[0, 5000, 10_000].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#e7ebe9" strokeWidth={1} />
            <text x={PAD.l - 4} y={y(v) + 3} textAnchor="end" fontSize={7} fill="#6b7570">
              {v ? `${v / 1000}k` : '0'}
            </text>
          </g>
        ))}
        {[1, 2, 3, 4].map((w, i) => (
          <text key={w} x={x(i)} y={H - 6} textAnchor="middle" fontSize={7} fill="#6b7570">
            Week {w}
          </text>
        ))}
        {SERIES.map((s) => (
          <g key={s.label}>
            <polyline
              points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {s.values.map((v, i) => (
              <circle
                key={i}
                cx={x(i)}
                cy={y(v)}
                r={3}
                fill={s.color}
                stroke="#fff"
                strokeWidth={1.5}
              />
            ))}
          </g>
        ))}
        {/* Direct labels at the line ends, nudged apart, so identity never rests on colour alone. */}
        {SERIES.map((s, i) => (
          <text
            key={s.label}
            x={x(3) + 7}
            y={y(s.values[3]) + 3 + [-3, 3, 0][i]!}
            fontSize={7.5}
            fill="#2b3530"
            fontWeight={500}
          >
            {s.label}
          </text>
        ))}
      </svg>
    </div>
  );
}

function PhoneMock({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'rounded-[2rem] border-[6px] border-neutral-900 bg-neutral-900 shadow-2xl',
        className,
      )}
    >
      <div className="overflow-hidden rounded-[1.6rem] bg-[#efeae2]">
        <div className="flex items-center gap-2 bg-emerald-800 px-3 pb-2 pt-4 text-white">
          <span className="flex size-6 items-center justify-center rounded-full bg-white/20 text-[10px] font-bold">
            SS
          </span>
          <div className="leading-tight">
            <p className="text-[11px] font-semibold">Sharma Sweets</p>
            <p className="text-[9px] text-white/75">Business account</p>
          </div>
        </div>
        <div className="space-y-2 p-2.5">
          <div className="rounded-lg rounded-tl-none bg-white p-1.5 shadow-sm">
            <div className="mb-1.5 rounded-md bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 p-2.5 text-white">
              <p className="text-[9px] font-medium uppercase tracking-wide opacity-90">
                Festive offer
              </p>
              <p className="text-lg font-extrabold leading-none">20% OFF</p>
              <p className="text-[9px] opacity-90">on all sweet boxes</p>
            </div>
            <p className="px-0.5 text-[10px] leading-snug text-neutral-800">
              Hi Asha! Our Diwali offer is here. Visit us this week to save on every box. 🎉
            </p>
            <p className="mt-1 px-0.5 text-[8.5px] text-neutral-500">Reply STOP to unsubscribe</p>
            <p className="px-0.5 text-right text-[8px] text-neutral-400">9:41 AM</p>
          </div>
          <div className="ml-auto w-fit max-w-[85%] rounded-lg rounded-tr-none bg-[#d9fdd3] px-2 py-1 shadow-sm">
            <p className="text-[10px] text-neutral-800">Is it valid on Sunday?</p>
            <p className="flex items-center justify-end gap-0.5 text-[8px] text-neutral-500">
              9:45 AM <CheckCheck className="size-2.5 text-sky-500" />
            </p>
          </div>
        </div>
        <div className="m-2 mt-1 rounded-full bg-white px-3 py-1.5 text-[9px] text-neutral-400">
          Type a message
        </div>
      </div>
    </div>
  );
}
