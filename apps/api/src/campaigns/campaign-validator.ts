import { Injectable } from '@nestjs/common';
import {
  audienceBreakdown,
  eligibleByCountry,
  findRateCard,
  rateFor,
  type Campaign,
  type MessageTemplate,
  type WhatsAppAccount,
} from '@wa/db';
import {
  TEMPLATE_STATUS_LABELS,
  WA_ACCOUNT_STATUS_LABELS,
  consentCategoryFor,
  messagingTierLimit,
  needsHeaderMedia,
  templateCampaignBlockers,
  unmappedVariables,
  type CampaignAudience,
  type CampaignValidationDto,
  type TemplateComponent,
  type VariableMapping,
} from '@wa/shared';
import { PrismaService } from '../prisma/prisma.service';

export type CampaignForValidation = Campaign & {
  template: MessageTemplate;
  account: WhatsAppAccount;
};

const DAY_MS = 86_400_000;

/**
 * Everything checked before a campaign may send: number connected, template approved and
 * usable, every variable filled, consent and suppression (via the audience query), the
 * number's messaging limit, and the cost estimate. Start and schedule refuse when `errors`
 * is non-empty; the worker re-checks consent and suppression for each recipient at send time.
 */
@Injectable()
export class CampaignValidator {
  constructor(private readonly prisma: PrismaService) {}

  async validate(c: CampaignForValidation): Promise<CampaignValidationDto> {
    const errors: string[] = [];
    const warnings: string[] = [];
    const { account, template } = c;
    const components = template.components as unknown as TemplateComponent[];
    const mapping = c.variableMapping as VariableMapping;

    if (account.status !== 'connected') {
      errors.push(
        `The WhatsApp number ${account.displayPhoneNumber} is ${WA_ACCOUNT_STATUS_LABELS[account.status].toLowerCase()}. Reconnect it on WhatsApp Accounts first.`,
      );
    }
    if (template.status !== 'approved') {
      errors.push(
        `The template "${template.name}" is ${TEMPLATE_STATUS_LABELS[template.status].toLowerCase()}. Only approved templates can be sent.`,
      );
    }
    errors.push(
      ...templateCampaignBlockers({ category: template.category, components }, account.provider),
    );
    const missing = unmappedVariables(components, mapping);
    if (missing.length)
      errors.push(`Fill in every template variable (missing: ${missing.join(', ')}).`);
    if (needsHeaderMedia(components, account.provider) && !c.headerMediaUrl) {
      errors.push(`Add a link to the header ${template.headerFormat?.toLowerCase() ?? 'media'}.`);
    }

    const audience = c.audience as CampaignAudience;
    if (audience.type === 'groups') {
      const found = await this.prisma.contactGroup.count({
        where: { businessId: c.businessId, id: { in: audience.groupIds } },
      });
      if (found !== audience.groupIds.length) {
        errors.push('A group in the audience was deleted. Choose the audience again.');
      }
    }
    // A marketing template needs marketing consent; a utility template, utility consent.
    const consent = consentCategoryFor(template.category);
    const breakdown = await audienceBreakdown(this.prisma, c.businessId, audience, consent);
    const skipped = {
      suppressed: breakdown.suppressed,
      opted_out: breakdown.opted_out,
      no_consent: breakdown.no_consent,
    };
    const skippedTotal = skipped.suppressed + skipped.opted_out + skipped.no_consent;
    const eligible = breakdown.eligible;
    if (eligible === 0) {
      // Authentication templates are refused above; their audience has no consent to judge.
      if (template.category !== 'authentication')
        errors.push(
          `No one in this audience can receive the campaign. Only contacts who opted in to ${consent} messages, and are not on the opt-out list, are messaged.`,
        );
    } else if (skippedTotal > 0) {
      warnings.push(
        `${skippedTotal.toLocaleString('en-IN')} contacts will be skipped because they have not opted in to ${consent} messages or have opted out.`,
      );
    }

    const limit = messagingTierLimit(account.messagingLimitTier);
    const usedLast24h = await this.prisma.message.count({
      where: { whatsappAccountId: account.id, submittedAt: { gte: new Date(Date.now() - DAY_MS) } },
    });
    if (limit !== null && eligible > Math.max(0, limit - usedLast24h)) {
      errors.push(
        `Your number can message ${limit.toLocaleString('en-IN')} people in 24 hours and has used ${usedLast24h.toLocaleString('en-IN')}. Choose a smaller audience or wait.`,
      );
    }

    if (account.isSimulated) {
      warnings.push(
        'This number is simulated: messages are recorded but nothing reaches WhatsApp.',
      );
    }
    const estimate = await this.estimate(c.businessId, audience, template.category);
    if (estimate.unpriced > 0) {
      warnings.push(
        `The estimate leaves out ${estimate.unpriced.toLocaleString('en-IN')} contacts in countries without a rate card.`,
      );
    }
    if (account.provider === 'wati') {
      warnings.push(
        'This number sends through Wati. The estimate uses Meta’s rates; Wati may charge differently.',
      );
    }

    return {
      audience: { total: eligible + skippedTotal, eligible, skipped },
      estimatedCostPaise: estimate.paise,
      tier: { limit, usedLast24h },
      errors,
      warnings,
      canSend: errors.length === 0,
    };
  }

  /**
   * What the eligible audience would cost if every message is delivered, at the rate card in
   * effect now for each contact's country. Contacts without a priced country are counted apart.
   */
  private async estimate(
    businessId: string,
    audience: CampaignAudience,
    category: MessageTemplate['category'],
  ): Promise<{ paise: number; unpriced: number }> {
    const now = new Date();
    let rupees = 0;
    let unpriced = 0;
    const consent = consentCategoryFor(category);
    for (const { country, n } of await eligibleByCountry(
      this.prisma,
      businessId,
      audience,
      consent,
    )) {
      const card = country ? await findRateCard(this.prisma, country, now) : null;
      if (card) rupees += rateFor(card, category).toNumber() * n;
      else unpriced += n;
    }
    return { paise: Math.round(rupees * 100), unpriced };
  }
}
