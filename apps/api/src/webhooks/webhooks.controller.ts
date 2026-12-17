import {
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { WebhooksService } from './webhooks.service';

/**
 * Called by Meta, not by users: no session, no throttling (Meta retries and bursts). Every POST
 * must carry a valid X-Hub-Signature-256 over the exact raw body.
 */
@Public()
@SkipThrottle()
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get('whatsapp')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  verify(
    @Query('hub.mode') mode: unknown,
    @Query('hub.verify_token') token: unknown,
    @Query('hub.challenge') challenge: unknown,
  ): string {
    return this.webhooks.verifySubscription(mode, token, challenge);
  }

  @Post('whatsapp')
  @HttpCode(200)
  receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
  ): Promise<{ received: number }> {
    return this.webhooks.receive(req.rawBody, signature, req.body);
  }

  /** For a business that connected a number with its own Meta app (see ownApp on the account). */
  @Get('whatsapp/accounts/:accountId')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  verifyAccount(
    @Param('accountId', new ParseUUIDPipe({ version: '7' })) accountId: string,
    @Query('hub.mode') mode: unknown,
    @Query('hub.verify_token') token: unknown,
    @Query('hub.challenge') challenge: unknown,
  ): Promise<string> {
    return this.webhooks.verifyAccountSubscription(accountId, mode, token, challenge);
  }

  @Post('whatsapp/accounts/:accountId')
  @HttpCode(200)
  receiveForAccount(
    @Param('accountId', new ParseUUIDPipe({ version: '7' })) accountId: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string | undefined,
  ): Promise<{ received: number }> {
    return this.webhooks.receiveForAccount(accountId, req.rawBody, signature, req.body);
  }
}

@Module({
  imports: [WhatsAppModule],
  controllers: [WebhooksController],
  providers: [WebhooksService],
})
export class WebhooksModule {}
