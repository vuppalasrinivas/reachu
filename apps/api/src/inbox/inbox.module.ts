import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  BILLING_CURRENCY,
  consentFor,
  findRateCard,
  rateFor,
  type Prisma,
  type TemplateCategory,
  type WhatsAppAccount,
} from '@wa/db';
import {
  consentCategoryFor,
  conversationListQuerySchema,
  conversationReplySchema,
  extractVariables,
  INBOX_PAGE_SIZE,
  phoneCountry,
  renderTemplate,
  serviceWindowEndsAt,
  THREAD_PAGE_SIZE,
  threadQuerySchema,
  type ConversationReplyInput,
  type TemplateComponent,
  type WebhookProcessJob,
  type ConversationContactDto,
  type ConversationDetailDto,
  type ConversationListDto,
  type ConversationListQuery,
  type ConversationSummaryDto,
  type ThreadMessageDto,
} from '@wa/shared';
import { simulatedStatusEvents, WhatsAppApiError } from '@wa/whatsapp';
import type { Queue } from 'bullmq';
import { AuditService } from '../audit/audit.service';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { MinRole } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { WEBHOOK_QUEUE } from '../queue/queue.module';
import { WhatsAppAccountsService } from '../whatsapp/accounts.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';

const UUID = new ParseUUIDPipe({ version: '7' });

const SUMMARY_SELECT = {
  id: true,
  phoneE164: true,
  profileName: true,
  lastMessageAt: true,
  lastMessagePreview: true,
  unreadCount: true,
  account: { select: { id: true, displayPhoneNumber: true } },
} satisfies Prisma.ConversationSelect;
type ConversationRow = Prisma.ConversationGetPayload<{ select: typeof SUMMARY_SELECT }>;

const CONTACT_SELECT = {
  id: true,
  phoneE164: true,
  firstName: true,
  lastName: true,
  marketingConsent: true,
  utilityConsent: true,
} satisfies Prisma.ContactSelect;
type ContactRow = Prisma.ContactGetPayload<{ select: typeof CONTACT_SELECT }>;

/** Cursor for the list: the last row's time and id, so equal times never skip a row. */
const encodeCursor = (c: { lastMessageAt: Date; id: string }) =>
  Buffer.from(`${c.lastMessageAt.toISOString()}|${c.id}`).toString('base64url');

function decodeCursor(cursor: string): { at: Date; id: string } | null {
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const date = new Date(at ?? '');
  return id && !Number.isNaN(date.getTime()) ? { at: date, id } : null;
}

/**
 * The shared inbox: conversations customers started, each with their messages and the
 * campaign messages sent to that contact from the same number. Every team member can read it;
 * read state is shared by the team.
 */
@Injectable()
export class InboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounts: WhatsAppAccountsService,
    @Inject(WEBHOOK_QUEUE) private readonly webhookQueue: Queue<WebhookProcessJob>,
  ) {}

  async list(businessId: string, query: ConversationListQuery): Promise<ConversationListDto> {
    const and: Prisma.ConversationWhereInput[] = [];
    if (query.unread) and.push({ unreadCount: { gt: 0 } });
    if (query.q) {
      const digits = query.q.replace(/\D/g, '');
      const named = await this.prisma.contact.findMany({
        where: {
          businessId,
          OR: [
            { firstName: { contains: query.q, mode: 'insensitive' } },
            { lastName: { contains: query.q, mode: 'insensitive' } },
          ],
        },
        select: { phoneE164: true },
        take: 200,
      });
      and.push({
        OR: [
          { profileName: { contains: query.q, mode: 'insensitive' } },
          ...(digits.length >= 3 ? [{ phoneE164: { contains: digits } }] : []),
          ...(named.length ? [{ phoneE164: { in: named.map((c) => c.phoneE164) } }] : []),
        ],
      });
    }
    const after = query.cursor ? decodeCursor(query.cursor) : null;
    if (after) {
      and.push({
        OR: [
          { lastMessageAt: { lt: after.at } },
          { lastMessageAt: after.at, id: { lt: after.id } },
        ],
      });
    }

    const [rows, unreadConversations] = await Promise.all([
      this.prisma.conversation.findMany({
        where: { businessId, AND: and },
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        take: INBOX_PAGE_SIZE + 1,
        select: SUMMARY_SELECT,
      }),
      this.prisma.conversation.count({ where: { businessId, unreadCount: { gt: 0 } } }),
    ]);
    const page = rows.slice(0, INBOX_PAGE_SIZE);
    const contacts = await this.contactsByPhone(
      businessId,
      page.map((r) => r.phoneE164),
    );
    return {
      items: page.map((r) => toSummary(r, contacts.get(r.phoneE164) ?? null)),
      nextCursor: rows.length > INBOX_PAGE_SIZE ? encodeCursor(page[page.length - 1]!) : null,
      unreadConversations,
    };
  }

  /** The newest messages of a conversation, or those before `before`; oldest first. */
  async get(businessId: string, id: string, before?: Date): Promise<ConversationDetailDto> {
    const row = await this.prisma.conversation.findFirst({
      where: { id, businessId },
      select: { ...SUMMARY_SELECT, account: true },
    });
    if (!row) throw new NotFoundException('Conversation not found');
    const [contact, suppressed] = await Promise.all([
      this.contactsByPhone(businessId, [row.phoneE164]).then((m) => m.get(row.phoneE164)),
      this.prisma.suppressionEntry.count({ where: { businessId, phoneE164: row.phoneE164 } }),
    ]);

    const take = THREAD_PAGE_SIZE + 1;
    const [inbound, outbound] = await Promise.all([
      this.prisma.inboundMessage.findMany({
        where: { conversationId: id, ...(before ? { sentAt: { lt: before } } : {}) },
        orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
        take,
        select: { id: true, kind: true, text: true, sentAt: true },
      }),
      // Replies from the inbox, and campaign messages to the contact from this number.
      this.prisma.message.findMany({
        where: {
          businessId,
          OR: [
            { conversationId: id },
            ...(contact
              ? [{ whatsappAccountId: row.account.id, recipient: { contactId: contact.id } }]
              : []),
          ],
          ...(before ? { submittedAt: { lt: before } } : {}),
        },
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        take,
        select: OUTBOUND_SELECT,
      }),
    ]);

    const merged: ThreadMessageDto[] = [
      ...inbound.map((m): ThreadMessageDto => ({
        id: m.id,
        direction: 'inbound',
        kind: m.kind,
        text: m.text,
        at: m.sentAt.toISOString(),
      })),
      ...outbound.map(toOutbound),
    ].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));

    return {
      ...toSummary(row, contact ?? null),
      serviceWindowEndsAt: serviceWindowEndsAt(row.lastMessageAt).toISOString(),
      optedOut: suppressed > 0,
      replyBlockedReason: replyBlockedReason(row.account),
      messages: merged.slice(0, THREAD_PAGE_SIZE).reverse(),
      hasOlder: merged.length > THREAD_PAGE_SIZE,
    };
  }

  /**
   * Sends a reply from the conversation's WhatsApp number: free text within 24 hours of the
   * customer's last message, otherwise an approved template, which also needs the contact's
   * consent for its category (as a campaign would) and is charged like one. Never to a number
   * on the opt-out list. Sent at once, so the person replying sees WhatsApp's answer.
   */
  async reply(
    actor: AuthUser,
    id: string,
    input: ConversationReplyInput,
  ): Promise<ThreadMessageDto> {
    const conv = await this.prisma.conversation.findFirst({
      where: { id, businessId: actor.businessId },
      include: { account: true },
    });
    if (!conv) throw new NotFoundException('Conversation not found');
    const { account } = conv;
    const blocked = replyBlockedReason(account);
    if (blocked) throw new ConflictException(blocked);
    const suppression = await this.prisma.suppressionEntry.findUnique({
      where: { businessId_phoneE164: { businessId: actor.businessId, phoneE164: conv.phoneE164 } },
      select: { reason: true },
    });
    if (suppression) {
      throw new ConflictException(
        suppression.reason === 'opt_out_keyword'
          ? 'This customer replied STOP. They need to reply START before you can message them again.'
          : 'This number is on your opt-out list. Remove it there first if the customer asked to hear from you.',
      );
    }

    const provider = this.accounts.providerFor(account);
    const token = this.accounts.tokenOf(account);
    const now = new Date();
    let send: () => Promise<{ providerMessageId: string }>;
    let body: string;
    let template: { id: string; category: TemplateCategory } | null = null;

    if (input.type === 'text') {
      if (now > serviceWindowEndsAt(conv.lastMessageAt)) {
        throw new ConflictException(
          "More than 24 hours have passed since the customer's last message, so WhatsApp only allows an approved template.",
        );
      }
      if (!provider.sendText) throw new ConflictException(NOT_SUPPORTED);
      const sendText = provider.sendText.bind(provider);
      body = input.text;
      send = () =>
        sendText(token, { phoneNumberId: account.phoneNumberId, to: conv.phoneE164, body });
    } else {
      const t = await this.prisma.messageTemplate.findFirst({
        where: {
          id: input.templateId,
          businessId: actor.businessId,
          whatsappAccountId: account.id,
        },
      });
      if (!t) throw new NotFoundException('Template not found for this WhatsApp number');
      if (t.status !== 'approved') {
        throw new ConflictException('Only approved templates can be sent.');
      }
      if (t.category === 'authentication') {
        throw new ConflictException('Authentication templates cannot be sent from the inbox.');
      }
      const components = t.components as unknown as TemplateComponent[];
      const header = components.find((c) => c.type.toUpperCase() === 'HEADER');
      if (header && (header.format ?? 'TEXT').toUpperCase() !== 'TEXT') {
        throw new ConflictException(
          'Templates with an image, video or document header cannot be sent from the inbox yet.',
        );
      }
      const missing = extractVariables(components).filter((v) => !input.values[v.key]);
      if (missing.length) {
        const message = 'Fill in every variable';
        throw new BadRequestException({
          message,
          fieldErrors: Object.fromEntries(missing.map((v) => [`values.${v.key}`, [message]])),
        });
      }
      const contact = await this.prisma.contact.findUnique({
        where: {
          businessId_phoneE164: { businessId: actor.businessId, phoneE164: conv.phoneE164 },
        },
        select: { marketingConsent: true, utilityConsent: true },
      });
      const category = consentCategoryFor(t.category);
      if (!contact || consentFor(contact, category) !== 'opted_in') {
        throw new ConflictException(
          `This template is a ${category} message: the customer must be a contact who opted in to ${category} messages. Record their consent on the contact first.`,
        );
      }
      body = renderTemplate(components, input.values).body;
      template = { id: t.id, category: t.category };
      send = () =>
        provider.sendTemplate(token, {
          phoneNumberId: account.phoneNumberId,
          to: conv.phoneE164,
          template: {
            name: t.name,
            language: t.language,
            parameterFormat: t.parameterFormat === 'named' ? 'named' : 'positional',
            components,
          },
          values: input.values,
          reference: conv.id,
          broadcastName: 'Inbox reply',
        });
    }

    let providerMessageId: string;
    try {
      ({ providerMessageId } = await send());
    } catch (err) {
      if (!(err instanceof WhatsAppApiError)) throw err;
      if (err.isTokenError) {
        await this.prisma.whatsAppAccount.update({
          where: { id: account.id },
          data: { status: 'token_expired', lastError: err.message },
        });
        throw new ConflictException(
          'The access token for this WhatsApp number has expired. Reconnect the number, then try again.',
        );
      }
      if (err.details.code === REENGAGEMENT_ERROR) {
        throw new ConflictException(
          'WhatsApp says the 24-hour window has closed. Send an approved template instead.',
        );
      }
      throw new BadGatewayException(`WhatsApp did not accept the message: ${err.message}`);
    }

    const market = phoneCountry(conv.phoneE164);
    const card = template && market ? await findRateCard(this.prisma, market, now) : null;
    const [message] = await this.prisma.$transaction([
      this.prisma.message.create({
        data: {
          businessId: actor.businessId,
          whatsappAccountId: account.id,
          conversationId: conv.id,
          sentByUserId: actor.userId,
          providerMessageId,
          isSimulated: account.isSimulated,
          bodyPreview: body,
          submittedAt: now,
          ...(template
            ? {
                charge: {
                  create: {
                    businessId: actor.businessId,
                    whatsappAccountId: account.id,
                    category: template.category,
                    market,
                    rateCardId: card?.id ?? null,
                    currency: BILLING_CURRENCY,
                    rate: card ? rateFor(card, template.category) : null,
                    status: account.isSimulated ? 'simulated' : 'pending',
                    sentAt: now,
                  },
                },
              }
            : {}),
        },
        select: OUTBOUND_SELECT,
      }),
      // Replying means someone has read it.
      this.prisma.conversation.update({
        where: { id: conv.id },
        data: { unreadCount: 0, lastReadAt: now },
      }),
    ]);

    if (account.isSimulated) {
      // Demo numbers: report sent, delivered and read like the simulator does for campaigns.
      await this.webhookQueue.addBulk(
        simulatedStatusEvents(account.phoneNumberId, providerMessageId, conv.phoneE164).map(
          ({ delayMs, event }) => ({
            name: 'simulate',
            data: { kind: 'simulate' as const, event },
            opts: { delay: delayMs, jobId: `sim-${providerMessageId}-${event.status}` },
          }),
        ),
      );
    }
    return toOutbound(message);
  }

  async markRead(businessId: string, id: string): Promise<void> {
    const { count } = await this.prisma.conversation.updateMany({
      where: { id, businessId },
      data: { unreadCount: 0, lastReadAt: new Date() },
    });
    if (!count) throw new NotFoundException('Conversation not found');
  }

  /** Deletes the conversation and the customer's messages in it (campaign messages stay). */
  async remove(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    const { count } = await this.prisma.conversation.deleteMany({
      where: { id, businessId: actor.businessId },
    });
    if (!count) throw new NotFoundException('Conversation not found');
    await this.audit.record({
      action: 'inbox.delete_conversation',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'conversation',
      entityId: id,
      context: ctx,
    });
  }

  private async contactsByPhone(
    businessId: string,
    phones: string[],
  ): Promise<Map<string, ContactRow>> {
    if (!phones.length) return new Map();
    const rows = await this.prisma.contact.findMany({
      where: { businessId, phoneE164: { in: [...new Set(phones)] } },
      select: CONTACT_SELECT,
    });
    return new Map(rows.map((c) => [c.phoneE164, c]));
  }
}

const OUTBOUND_SELECT = {
  id: true,
  bodyPreview: true,
  status: true,
  errorTitle: true,
  submittedAt: true,
  recipient: { select: { campaign: { select: { id: true, name: true } } } },
  sentBy: { select: { fullName: true } },
} satisfies Prisma.MessageSelect;

function toOutbound(
  m: Prisma.MessageGetPayload<{ select: typeof OUTBOUND_SELECT }>,
): ThreadMessageDto {
  return {
    id: m.id,
    direction: 'outbound',
    text: m.bodyPreview,
    at: m.submittedAt.toISOString(),
    status: m.status,
    error: m.status === 'failed' ? m.errorTitle : null,
    campaign: m.recipient?.campaign ?? null,
    sentBy: m.sentBy?.fullName ?? null,
  };
}

/** Meta: the customer service window has closed (free-form message refused). */
const REENGAGEMENT_ERROR = 131047;
const NOT_SUPPORTED =
  'Replies from the inbox are available for numbers connected directly to WhatsApp (not through Wati).';

function replyBlockedReason(account: WhatsAppAccount): string | null {
  if (account.provider === 'wati') return NOT_SUPPORTED;
  if (account.status === 'disconnected' || !account.accessTokenEncrypted) {
    return 'This WhatsApp number is disconnected. Connect it again to reply.';
  }
  if (account.status !== 'connected') {
    return 'The access token for this WhatsApp number has expired. Reconnect the number to reply.';
  }
  return null;
}

function toSummary(r: ConversationRow, c: ContactRow | null): ConversationSummaryDto {
  const contact: ConversationContactDto | null = c
    ? {
        id: c.id,
        firstName: c.firstName,
        lastName: c.lastName,
        marketingConsent: c.marketingConsent,
        utilityConsent: c.utilityConsent,
      }
    : null;
  return {
    id: r.id,
    phoneE164: r.phoneE164,
    profileName: r.profileName,
    contact,
    whatsappAccount: r.account,
    lastMessageAt: r.lastMessageAt.toISOString(),
    lastMessagePreview: r.lastMessagePreview,
    unreadCount: r.unreadCount,
  };
}

@Controller('inbox/conversations')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(conversationListQuerySchema)) query: ConversationListQuery,
  ): Promise<ConversationListDto> {
    return this.inbox.list(user.businessId, query);
  }

  @Get(':id')
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Query(new ZodValidationPipe(threadQuerySchema)) query: { before?: Date },
  ): Promise<ConversationDetailDto> {
    return this.inbox.get(user.businessId, id, query.before);
  }

  @Post(':id/replies')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  reply(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @Body(new ZodValidationPipe(conversationReplySchema)) body: ConversationReplyInput,
  ): Promise<ThreadMessageDto> {
    return this.inbox.reply(user, id, body);
  }

  @Post(':id/read')
  @HttpCode(204)
  read(@CurrentUser() user: AuthUser, @Param('id', UUID) id: string): Promise<void> {
    return this.inbox.markRead(user.businessId, id);
  }

  @Delete(':id')
  @MinRole('admin')
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<void> {
    return this.inbox.remove(user, id, ctx);
  }
}

@Module({
  imports: [WhatsAppModule],
  controllers: [InboxController],
  providers: [InboxService],
})
export class InboxModule {}
