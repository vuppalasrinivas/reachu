import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  UseGuards,
} from '@nestjs/common';
import type { PlatformStatusDto } from '@wa/shared';
import { readFile } from 'node:fs/promises';
import type { Request } from 'express';
import type { AuthUser } from '../common/types';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { toPlatformStatus } from './status';

/** Whether this email may open the server & AWS page. */
export const isPlatformAdmin = (env: Env, email: string) =>
  env.PLATFORM_ADMIN_EMAILS.includes(email.toLowerCase());

/** Only PLATFORM_ADMIN_EMAILS get through; everyone else gets 404, as if the page did not exist. */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest<Request & { user?: AuthUser }>().user;
    const row = user
      ? await this.prisma.user.findUnique({ where: { id: user.userId }, select: { email: true } })
      : null;
    if (!row || !isPlatformAdmin(this.env, row.email)) throw new NotFoundException();
    return true;
  }
}

@Controller('platform')
@UseGuards(PlatformAdminGuard)
export class PlatformController {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** The server & AWS status the server's hourly collector last wrote. */
  @Get('status')
  async status(): Promise<PlatformStatusDto> {
    let file: unknown = null;
    try {
      file = JSON.parse(await readFile(this.env.PLATFORM_STATUS_FILE, 'utf8'));
    } catch {
      // Not written yet (or not on the server, e.g. local development): every part says so.
    }
    return toPlatformStatus(file, new Date());
  }
}

@Module({ controllers: [PlatformController], providers: [PlatformAdminGuard] })
export class PlatformModule {}
