import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ContactImport } from '@wa/db';
import type {
  CommitImportInput,
  ContactImportDto,
  ContactImportJob,
  ImportIssue,
  ImportPreviewDto,
} from '@wa/shared';
import type { Queue } from 'bullmq';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { CONTACT_IMPORT_QUEUE } from '../queue/queue.module';
import { FileParseError, parseContactFile, suggestMapping } from './file-parser';

const PREVIEW_ROWS = 10;

function toDto(i: ContactImport): ContactImportDto {
  return {
    id: i.id,
    fileName: i.fileName,
    status: i.status,
    rowCount: i.rowCount,
    processedCount: i.processedCount,
    createdCount: i.createdCount,
    updatedCount: i.updatedCount,
    skippedCount: i.skippedCount,
    invalidCount: i.invalidCount,
    issues: i.issues as unknown as ImportIssue[],
    failureReason: i.failureReason,
    createdAt: i.createdAt.toISOString(),
    completedAt: i.completedAt?.toISOString() ?? null,
  };
}

/**
 * Import flow: upload (parse + preview) → commit (mapping + consent declaration) →
 * the worker processes it in the background and records per-row issues.
 */
@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(CONTACT_IMPORT_QUEUE) private readonly queue: Queue<ContactImportJob>,
  ) {}

  async upload(
    actor: AuthUser,
    file: Express.Multer.File | undefined,
    ctx: RequestContext,
  ): Promise<ImportPreviewDto> {
    if (!file) throw new BadRequestException('Choose a file to upload');
    const fileName = file.originalname.slice(0, 200);

    let parsed;
    try {
      parsed = await parseContactFile(fileName, file.buffer);
    } catch (err) {
      if (err instanceof FileParseError) throw new BadRequestException(err.message);
      throw err;
    }

    const record = await this.prisma.contactImport.create({
      data: {
        businessId: actor.businessId,
        createdByUserId: actor.userId,
        fileName,
        headers: parsed.headers,
        rows: parsed.rows,
        rowCount: parsed.rows.length,
      },
    });
    await this.audit.record({
      action: 'contact_import.upload',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'contact_import',
      entityId: record.id,
      metadata: { rows: parsed.rows.length },
      context: ctx,
    });
    return {
      id: record.id,
      fileName,
      headers: parsed.headers,
      previewRows: parsed.rows.slice(0, PREVIEW_ROWS),
      rowCount: parsed.rows.length,
      suggestedMapping: suggestMapping(parsed.headers),
    };
  }

  async commit(
    actor: AuthUser,
    id: string,
    input: CommitImportInput,
    ctx: RequestContext,
  ): Promise<ContactImportDto> {
    const { businessId } = actor;
    const record = await this.find(businessId, id);
    if (record.status !== 'uploaded')
      throw new ConflictException('This import has already been started');
    const headers = record.headers as string[];
    if (input.columnMapping.length !== headers.length) {
      throw new BadRequestException('The column mapping does not match the file’s columns');
    }
    if (input.groupId) {
      const group = await this.prisma.contactGroup.findFirst({
        where: { id: input.groupId, businessId },
      });
      if (!group) throw new BadRequestException('Group not found');
    }

    // Conditional update: a double-click cannot queue the same import twice.
    const { count } = await this.prisma.contactImport.updateMany({
      where: { id, businessId, status: 'uploaded' },
      data: { status: 'queued', options: input },
    });
    if (count === 0) throw new ConflictException('This import has already been started');

    await this.queue.add('import', { importId: id, businessId }, { jobId: `import-${id}` });
    await this.audit.record({
      action: 'contact_import.commit',
      businessId,
      userId: actor.userId,
      entityType: 'contact_import',
      entityId: id,
      metadata: {
        consent: input.consent.status,
        consentSource: input.consent.source ?? null,
        consentCategories: input.consent.categories ?? [],
        duplicatePolicy: input.duplicatePolicy,
      },
      context: ctx,
    });
    return toDto(await this.find(businessId, id));
  }

  async get(businessId: string, id: string): Promise<ContactImportDto> {
    return toDto(await this.find(businessId, id));
  }

  async listRecent(businessId: string): Promise<ContactImportDto[]> {
    const rows = await this.prisma.contactImport.findMany({
      where: { businessId, status: { not: 'uploaded' } },
      orderBy: { createdAt: 'desc' },
      take: 10,
      omit: { rows: true, headers: true },
    });
    return rows.map((r) => toDto({ ...r, rows: null, headers: [] }));
  }

  private async find(businessId: string, id: string): Promise<ContactImport> {
    const record = await this.prisma.contactImport.findFirst({ where: { id, businessId } });
    if (!record) throw new NotFoundException('Import not found');
    return record;
  }
}
