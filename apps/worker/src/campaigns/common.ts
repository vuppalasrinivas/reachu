import type { Campaign, MessageTemplate, PrismaClient, WhatsAppAccount } from '@wa/db';
import {
  campaignFinishedNotice,
  needsHeaderMedia,
  templateCampaignBlockers,
  unmappedVariables,
  type TemplateComponent,
  type VariableMapping,
} from '@wa/shared';
import { noNotify, type Notify } from '../notify';

export type CampaignWithRefs = Campaign & { template: MessageTemplate; account: WhatsAppAccount };

/** A send job for one recipient. `jobId` makes re-queuing the same recipient a no-op. */
export interface SendJobSpec {
  jobId: string;
  recipientId: string;
  campaignId: string;
  businessId: string;
}
export type EnqueueSends = (jobs: SendJobSpec[]) => Promise<void>;

/**
 * Conditions that make the whole campaign unsendable. The API checked them at start, but a
 * scheduled campaign may wait days, so the worker checks again before dispatching.
 */
export function campaignBlocker(c: CampaignWithRefs): string | null {
  const components = c.template.components as unknown as TemplateComponent[];
  if (c.account.status !== 'connected' || !c.account.accessTokenEncrypted) {
    return 'The WhatsApp number is not connected. Reconnect it, then duplicate the campaign.';
  }
  if (c.template.status !== 'approved') {
    return `The template "${c.template.name}" is no longer approved.`;
  }
  const blockers = templateCampaignBlockers(
    { category: c.template.category, components },
    c.account.provider,
  );
  if (blockers.length) return blockers[0]!;
  if (unmappedVariables(components, c.variableMapping as VariableMapping).length) {
    return 'Some template variables have no value.';
  }
  if (needsHeaderMedia(components, c.account.provider) && !c.headerMediaUrl) {
    return 'The template needs a header media link.';
  }
  return null;
}

/**
 * Marks a sending campaign completed once nobody is waiting or being sent. Each finishing job
 * calls this after its own update commits, so the last one always sees zero; the status guard
 * makes concurrent callers harmless. A paused campaign never completes here.
 */
export async function completeIfDone(
  prisma: PrismaClient,
  campaignId: string,
  notify: Notify = noNotify,
): Promise<boolean> {
  const pending = await prisma.campaignRecipient.count({
    where: { campaignId, status: { in: ['queued', 'submitting'] } },
  });
  if (pending > 0) return false;
  const { count } = await prisma.campaign.updateMany({
    where: { id: campaignId, status: 'sending' },
    data: { status: 'completed', completedAt: new Date() },
  });
  if (count === 0) return false;
  // Only the caller whose update completed it gets here, so the email goes once.
  const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  await notify(c.businessId, campaignFinishedNotice(c));
  return true;
}
