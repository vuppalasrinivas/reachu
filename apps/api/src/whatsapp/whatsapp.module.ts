import { Module } from '@nestjs/common';
import { WatiProvider, createTokenCipher, createWhatsAppProvider } from '@wa/whatsapp';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { WhatsAppAccountsService } from './accounts.service';
import { TemplatesService } from './templates.service';
import { TemplatesController, WhatsAppController } from './whatsapp.controller';
import { TOKEN_CIPHER, WATI_PROVIDER_FACTORY, WHATSAPP_PROVIDER } from './whatsapp.tokens';

@Module({
  controllers: [WhatsAppController, TemplatesController],
  providers: [
    {
      provide: WHATSAPP_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) => createWhatsAppProvider(env),
    },
    { provide: WATI_PROVIDER_FACTORY, useValue: (host: string) => new WatiProvider({ host }) },
    {
      provide: TOKEN_CIPHER,
      inject: [ENV],
      useFactory: (env: Env) => createTokenCipher(env.ENCRYPTION_KEY),
    },
    WhatsAppAccountsService,
    TemplatesService,
  ],
  exports: [WhatsAppAccountsService, TOKEN_CIPHER],
})
export class WhatsAppModule {}
