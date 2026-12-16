import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  acceptInviteSchema,
  changeRoleSchema,
  inviteMemberSchema,
  verifyEmailSchema,
  type AcceptInviteInput,
  type AuthSessionDto,
  type ChangeRoleInput,
  type InviteMemberInput,
  type InvitePreviewDto,
  type TeamDto,
  type VerifyEmailInput,
} from '@wa/shared';
import type { Response } from 'express';
import { AuthModule } from '../auth/auth.module';
import { setAuthCookies } from '../auth/cookies';
import { CurrentUser, ReqContext } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { MinRole } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthUser, RequestContext } from '../common/types';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { TeamService } from './team.service';

const STRICT = { default: { limit: 10, ttl: 60_000 } };
/** The invitation link's token, sent in the body so it never lands in access logs. */
const tokenSchema = verifyEmailSchema;

@Controller('team')
export class TeamController {
  constructor(
    private readonly team: TeamService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<TeamDto> {
    return this.team.list(user.businessId);
  }

  @Post('invites')
  @MinRole('admin')
  @Throttle(STRICT)
  invite(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(inviteMemberSchema)) body: InviteMemberInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<TeamDto> {
    return this.team.invite(user, body, ctx);
  }

  @Delete('invites/:id')
  @MinRole('admin')
  revoke(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<TeamDto> {
    return this.team.revokeInvite(user, id, ctx);
  }

  @Patch('members/:id')
  @MinRole('owner')
  changeRole(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(changeRoleSchema)) body: ChangeRoleInput,
    @ReqContext() ctx: RequestContext,
  ): Promise<TeamDto> {
    return this.team.changeRole(user, id, body, ctx);
  }

  @Delete('members/:id')
  @MinRole('admin')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ReqContext() ctx: RequestContext,
  ): Promise<TeamDto> {
    return this.team.remove(user, id, ctx);
  }

  @Public()
  @Throttle(STRICT)
  @Post('invites/preview')
  @HttpCode(200)
  preview(
    @Body(new ZodValidationPipe(tokenSchema)) body: VerifyEmailInput,
  ): Promise<InvitePreviewDto> {
    return this.team.preview(body.token);
  }

  @Public()
  @Throttle(STRICT)
  @Post('invites/accept')
  async accept(
    @Body(new ZodValidationPipe(acceptInviteSchema)) body: AcceptInviteInput,
    @ReqContext() ctx: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSessionDto> {
    const { session, tokens } = await this.team.accept(body, ctx);
    setAuthCookies(res, this.env, tokens);
    return session;
  }
}

@Module({
  imports: [AuthModule],
  controllers: [TeamController],
  providers: [TeamService],
})
export class TeamModule {}
