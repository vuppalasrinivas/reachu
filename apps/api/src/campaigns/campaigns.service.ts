import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CampaignStatus, Prisma } from '@wa/db';
import type {
  CampaignAudience,
  CampaignDispatchJob,
  CampaignDto,
  CampaignRecipientDto,
  CampaignValidationDto,
  CreateCampaignInput,
  ListCampaignsQuery,
  ListRecipientsQuery,
  Paginated,
  UpdateCampaignInput,
} from '@wa/shared';
import type { Queue } from 'bullmq';
import { AuditService } from '../audit/audit.service';
import { BillingService } from '../billing/billing.service';
import { pageArgs, paginated } from '../common/pagination';
import type { AuthUser, RequestContext } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { CAMPAIGN_DISPATCH_QUEUE } from '../queue/queue.module';
import {
  campaignInclude,
  recipientInclude,
  toCampaignDto,
  toRecipientDto,
} from './campaign.mapper';
import { CampaignValidator, type CampaignForValidation } from './campaign-validator';

const MIN_SCHEDULE_LEAD_MS = 2 * 60_000;
const MAX_SCHEDULE_AHEAD_MS = 30 * 86_400_000;
/** Statuses a campaign can be cancelled from. */
const CANCELLABLE: CampaignStatus[] = ['scheduled', 'queued', 'sending', 'paused'];

/**
 * Campaign drafts and lifecycle. Every query is scoped by the caller's business. State
 * changes are guarded `updateMany … WHERE status = <expected>` so concurrent clicks or a
 * racing worker cannot apply a transition twice. Sending itself happens only in the worker.
 */
@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly validator: CampaignValidator,
    private readonly billing: BillingService,
    @Inject(CAMPAIGN_DISPATCH_QUEUE) private readonly dispatchQueue: Queue<CampaignDispatchJob>,
  ) {}

  async list(businessId: string, q: ListCampaignsQuery): Promise<Paginated<CampaignDto>> {
    const where: Prisma.CampaignWhereInput = {
      businessId,
      ...(q.status ? { status: q.status } : {}),
    };
    const orderBy: Prisma.CampaignOrderByWithRelationInput[] =
      q.status === 'scheduled' ? [{ scheduledAt: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }];
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.campaign.count({ where }),
      this.prisma.campaign.findMany({
        where,
        include: campaignInclude,
        orderBy,
        ...pageArgs(q.page, q.pageSize),
      }),
    ]);
    const costs = await this.billing.summaries(
      businessId,
      rows.map((r) => r.id),
    );
    return paginated(
      rows.map((r) => toCampaignDto(r, costs.get(r.id))),
      total,
      q.page,
      q.pageSize,
    );
  }

  async get(businessId: string, id: string): Promise<CampaignDto> {
    const row = await this.prisma.campaign.findFirst({
      where: { id, businessId },
      include: campaignInclude,
    });
    if (!row) throw new NotFoundException('Campaign not found');
    const costs = await this.billing.summaries(businessId, [id]);
    return toCampaignDto(row, costs.get(id));
  }

  async create(actor: AuthUser, input: CreateCampaignInput): Promise<CampaignDto> {
    const template = await this.template(actor.businessId, input.templateId);
    await this.assertGroups(actor.businessId, input.audience);
    const row = await this.prisma.campaign.create({
      data: {
        businessId: actor.businessId,
        whatsappAccountId: template.whatsappAccountId,
        templateId: template.id,
        name: input.name,
        audience: input.audience,
        variableMapping: input.variableMapping,
        headerMediaUrl: input.headerMediaUrl ?? null,
        createdByUserId: actor.userId,
      },
      include: campaignInclude,
    });
    return toCampaignDto(row);
  }

  async update(actor: AuthUser, id: string, input: UpdateCampaignInput): Promise<CampaignDto> {
    await this.findDraft(actor.businessId, id);
    const data: Prisma.CampaignUncheckedUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.templateId !== undefined) {
      const template = await this.template(actor.businessId, input.templateId);
      data.templateId = template.id;
      data.whatsappAccountId = template.whatsappAccountId;
    }
    if (input.audience !== undefined) {
      await this.assertGroups(actor.businessId, input.audience);
      data.audience = input.audience;
    }
    if (input.variableMapping !== undefined) data.variableMapping = input.variableMapping;
    if (input.headerMediaUrl !== undefined) data.headerMediaUrl = input.headerMediaUrl;
    const { count } = await this.prisma.campaign.updateMany({
      where: { id, businessId: actor.businessId, status: 'draft' },
      data,
    });
    if (count === 0) throw new ConflictException('Only drafts can be edited');
    return this.get(actor.businessId, id);
  }

  async remove(actor: AuthUser, id: string): Promise<void> {
    const { count } = await this.prisma.campaign.deleteMany({
      where: { id, businessId: actor.businessId, status: 'draft' },
    });
    if (count === 0) {
      await this.find(actor.businessId, id);
      throw new ConflictException('Only drafts can be deleted');
    }
  }

  async validate(businessId: string, id: string): Promise<CampaignValidationDto> {
    const c = await this.findForValidation(businessId, id);
    if (c.status !== 'draft' && c.status !== 'scheduled') {
      throw new ConflictException('This campaign has already started');
    }
    return this.validator.validate(c);
  }

  async start(actor: AuthUser, id: string, ctx: RequestContext): Promise<CampaignDto> {
    await this.assertEmailVerified(actor);
    const c = await this.findForValidation(actor.businessId, id);
    if (c.status !== 'draft') throw new ConflictException('Only drafts can be started');
    const check = await this.assertSendable(c);
    const { count } = await this.prisma.campaign.updateMany({
      where: { id, businessId: actor.businessId, status: 'draft' },
      data: { status: 'queued', estimatedCostPaise: check.estimatedCostPaise, failureReason: null },
    });
    if (count === 0) throw new ConflictException('Only drafts can be started');
    await this.enqueue('dispatch', actor.businessId, id);
    await this.record(actor, 'campaign.start', id, ctx, {
      eligible: check.audience.eligible,
      estimatedCostPaise: check.estimatedCostPaise,
    });
    return this.get(actor.businessId, id);
  }

  /** The worker's scheduler sweep starts the campaign when it is due. */
  async schedule(
    actor: AuthUser,
    id: string,
    scheduledAt: Date,
    ctx: RequestContext,
  ): Promise<CampaignDto> {
    const lead = scheduledAt.getTime() - Date.now();
    if (lead < MIN_SCHEDULE_LEAD_MS || lead > MAX_SCHEDULE_AHEAD_MS) {
      throw new BadRequestException({
        message: 'Choose a time at least 2 minutes from now and within 30 days',
        fieldErrors: {
          scheduledAt: ['Choose a time at least 2 minutes from now and within 30 days'],
        },
      });
    }
    await this.assertEmailVerified(actor);
    const c = await this.findForValidation(actor.businessId, id);
    if (c.status !== 'draft') throw new ConflictException('Only drafts can be scheduled');
    const check = await this.assertSendable(c);
    const { count } = await this.prisma.campaign.updateMany({
      where: { id, businessId: actor.businessId, status: 'draft' },
      data: {
        status: 'scheduled',
        scheduledAt,
        estimatedCostPaise: check.estimatedCostPaise,
        failureReason: null,
      },
    });
    if (count === 0) throw new ConflictException('Only drafts can be scheduled');
    await this.record(actor, 'campaign.schedule', id, ctx, {
      scheduledAt: scheduledAt.toISOString(),
    });
    return this.get(actor.businessId, id);
  }

  /** Waiting messages stay queued; messages already handed to WhatsApp cannot be recalled. */
  async pause(actor: AuthUser, id: string, ctx: RequestContext): Promise<CampaignDto> {
    await this.transition(actor.businessId, id, ['sending'], { status: 'paused' }, 'paused');
    await this.record(actor, 'campaign.pause', id, ctx);
    return this.get(actor.businessId, id);
  }

  async resume(actor: AuthUser, id: string, ctx: RequestContext): Promise<CampaignDto> {
    const c = await this.findForValidation(actor.businessId, id);
    if (c.status !== 'paused') throw new ConflictException('Only paused campaigns can be resumed');
    if (c.account.status !== 'connected') {
      throw new ConflictException(
        'The WhatsApp number is not connected. Reconnect it on WhatsApp Accounts, then resume.',
      );
    }
    if (c.template.status !== 'approved') {
      throw new ConflictException(
        'The template is no longer approved, so the campaign cannot resume.',
      );
    }
    await this.transition(
      actor.businessId,
      id,
      ['paused'],
      { status: 'sending', failureReason: null },
      'resumed',
    );
    await this.enqueue('resume', actor.businessId, id);
    await this.record(actor, 'campaign.resume', id, ctx);
    return this.get(actor.businessId, id);
  }

  async cancel(actor: AuthUser, id: string, ctx: RequestContext): Promise<CampaignDto> {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.campaign.updateMany({
        where: { id, businessId: actor.businessId, status: { in: CANCELLABLE } },
        data: { status: 'cancelled', completedAt: new Date() },
      });
      if (count === 0) return null;
      const waiting = await tx.campaignRecipient.updateMany({
        where: { campaignId: id, status: 'queued' },
        data: { status: 'cancelled' },
      });
      await tx.campaign.update({
        where: { id },
        data: { cancelledCount: { increment: waiting.count } },
      });
      return waiting.count;
    });
    if (cancelled === null) {
      await this.find(actor.businessId, id);
      throw new ConflictException('This campaign cannot be cancelled now');
    }
    await this.record(actor, 'campaign.cancel', id, ctx, { cancelledRecipients: cancelled });
    return this.get(actor.businessId, id);
  }

  async duplicate(actor: AuthUser, id: string): Promise<CampaignDto> {
    const c = await this.find(actor.businessId, id);
    const row = await this.prisma.campaign.create({
      data: {
        businessId: actor.businessId,
        whatsappAccountId: c.whatsappAccountId,
        templateId: c.templateId,
        name: `Copy of ${c.name}`.slice(0, 100),
        audience: c.audience as Prisma.InputJsonValue,
        variableMapping: c.variableMapping as Prisma.InputJsonValue,
        headerMediaUrl: c.headerMediaUrl,
        createdByUserId: actor.userId,
        duplicatedFromId: c.id,
      },
      include: campaignInclude,
    });
    return toCampaignDto(row);
  }

  async recipients(
    businessId: string,
    id: string,
    q: ListRecipientsQuery,
  ): Promise<Paginated<CampaignRecipientDto>> {
    await this.find(businessId, id);
    const where: Prisma.CampaignRecipientWhereInput = {
      campaignId: id,
      businessId,
      ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.campaignRecipient.count({ where }),
      this.prisma.campaignRecipient.findMany({
        where,
        include: recipientInclude,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(q.page, q.pageSize),
      }),
    ]);
    return paginated(rows.map(toRecipientDto), total, q.page, q.pageSize);
  }

  // ─── helpers ──────────────────────────────────────────────────────────────

  private async find(businessId: string, id: string) {
    const c = await this.prisma.campaign.findFirst({ where: { id, businessId } });
    if (!c) throw new NotFoundException('Campaign not found');
    return c;
  }

  private async findDraft(businessId: string, id: string) {
    const c = await this.find(businessId, id);
    if (c.status !== 'draft') throw new ConflictException('Only drafts can be edited');
    return c;
  }

  private async findForValidation(businessId: string, id: string): Promise<CampaignForValidation> {
    const c = await this.prisma.campaign.findFirst({
      where: { id, businessId },
      include: { template: true, account: true },
    });
    if (!c) throw new NotFoundException('Campaign not found');
    return c;
  }

  /** Sending to customers needs a verified email on the account that starts it. */
  private async assertEmailVerified(actor: AuthUser): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.userId },
      select: { emailVerifiedAt: true },
    });
    if (!user?.emailVerifiedAt) {
      throw new ForbiddenException('Verify your email address before sending campaigns');
    }
  }

  private async assertSendable(c: CampaignForValidation): Promise<CampaignValidationDto> {
    const check = await this.validator.validate(c);
    if (!check.canSend) {
      throw new BadRequestException(check.errors.join(' '));
    }
    return check;
  }

  private async template(businessId: string, templateId: string) {
    const t = await this.prisma.messageTemplate.findFirst({
      where: { id: templateId, businessId },
    });
    if (!t) {
      throw new BadRequestException({
        message: 'Choose a template',
        fieldErrors: { templateId: ['Choose one of your templates'] },
      });
    }
    return t;
  }

  private async assertGroups(businessId: string, audience: CampaignAudience): Promise<void> {
    if (audience.type !== 'groups') return;
    const found = await this.prisma.contactGroup.count({
      where: { businessId, id: { in: audience.groupIds } },
    });
    if (found !== new Set(audience.groupIds).size) {
      throw new BadRequestException({
        message: 'Choose groups from your business',
        fieldErrors: { 'audience.groupIds': ['One of these groups does not exist'] },
      });
    }
  }

  private async transition(
    businessId: string,
    id: string,
    from: CampaignStatus[],
    data: Prisma.CampaignUpdateManyMutationInput,
    verb: string,
  ): Promise<void> {
    const { count } = await this.prisma.campaign.updateMany({
      where: { id, businessId, status: { in: from } },
      data,
    });
    if (count === 0) {
      await this.find(businessId, id);
      throw new ConflictException(`This campaign cannot be ${verb} now`);
    }
  }

  private async enqueue(kind: 'dispatch' | 'resume', businessId: string, campaignId: string) {
    // A resume gets a fresh job id each time; a start's dispatch is deduplicated per campaign.
    const jobId =
      kind === 'dispatch' ? `dispatch-${campaignId}` : `resume-${campaignId}-${Date.now()}`;
    await this.dispatchQueue.add(kind, { kind, campaignId, businessId }, { jobId });
  }

  private record(
    actor: AuthUser,
    action: string,
    id: string,
    ctx: RequestContext,
    metadata: Prisma.InputJsonObject = {},
  ): Promise<void> {
    return this.audit.record({
      action,
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'campaign',
      entityId: id,
      metadata,
      context: ctx,
    });
  }
}
