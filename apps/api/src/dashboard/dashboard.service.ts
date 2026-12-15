import { Injectable } from '@nestjs/common';
import type { ConsentStatus } from '@wa/db';
import type { DashboardSummaryDto } from '@wa/shared';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(businessId: string): Promise<DashboardSummaryDto> {
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const [
      byMarketing,
      byUtility,
      contactTotal,
      groups,
      addedLast7Days,
      accounts,
      approvedTemplates,
      campaignTotal,
      recent,
      messagesSent,
      messagesDelivered,
      messagesRefused,
      messagesUndelivered,
    ] = await Promise.all([
      this.prisma.contact.groupBy({
        by: ['marketingConsent'],
        where: { businessId },
        _count: { _all: true },
      }),
      this.prisma.contact.groupBy({
        by: ['utilityConsent'],
        where: { businessId },
        _count: { _all: true },
      }),
      this.prisma.contact.count({ where: { businessId } }),
      this.prisma.contactGroup.count({ where: { businessId } }),
      this.prisma.contact.count({ where: { businessId, createdAt: { gte: weekAgo } } }),
      this.prisma.whatsAppAccount.findMany({
        where: { businessId, status: { not: 'disconnected' } },
        select: { status: true, displayPhoneNumber: true, isSimulated: true },
      }),
      this.prisma.messageTemplate.count({ where: { businessId, status: 'approved' } }),
      this.prisma.campaign.count({ where: { businessId } }),
      this.prisma.campaign.findMany({
        where: { businessId },
        select: { id: true, name: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
      // "Sent" counts messages WhatsApp accepted; "delivered" only counts confirmed delivery reports.
      this.prisma.message.count({ where: { businessId } }),
      this.prisma.message.count({ where: { businessId, status: { in: ['delivered', 'read'] } } }),
      // Failed = refused by WhatsApp (never accepted) + accepted but reported as not delivered.
      this.prisma.campaignRecipient.count({ where: { businessId, status: 'failed' } }),
      this.prisma.message.count({ where: { businessId, status: 'failed' } }),
    ]);
    const breakdown = (rows: { status: ConsentStatus; n: number }[]) => {
      const n = (s: ConsentStatus) => rows.find((r) => r.status === s)?.n ?? 0;
      return { optedIn: n('opted_in'), optedOut: n('opted_out'), unknown: n('unknown') };
    };

    return {
      contacts: {
        total: contactTotal,
        addedLast7Days,
        consent: {
          marketing: breakdown(
            byMarketing.map((r) => ({ status: r.marketingConsent, n: r._count._all })),
          ),
          utility: breakdown(
            byUtility.map((r) => ({ status: r.utilityConsent, n: r._count._all })),
          ),
        },
      },
      groups,
      campaigns: { total: campaignTotal },
      messages: {
        sent: messagesSent,
        delivered: messagesDelivered,
        failed: messagesRefused + messagesUndelivered,
      },
      recentCampaigns: recent.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
      whatsapp: whatsappSummary(accounts, approvedTemplates),
    };
  }
}

const STATUS_ORDER = ['connected', 'error', 'token_expired'] as const;

/** The healthiest connected number represents the business on the dashboard. */
function whatsappSummary(
  accounts: { status: string; displayPhoneNumber: string; isSimulated: boolean }[],
  approvedTemplates: number,
): DashboardSummaryDto['whatsapp'] {
  for (const status of STATUS_ORDER) {
    const a = accounts.find((x) => x.status === status);
    if (a)
      return {
        status,
        displayPhoneNumber: a.displayPhoneNumber,
        isSimulated: a.isSimulated,
        approvedTemplates,
      };
  }
  return {
    status: 'not_connected',
    displayPhoneNumber: null,
    isSimulated: false,
    approvedTemplates,
  };
}
