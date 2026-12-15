import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { ENV } from './config/config.module';
import type { Env } from './config/env';
import { requestId } from './common/middleware/request-id.middleware';

/** Shared by main.ts and e2e tests so both run the same HTTP pipeline. */
export function configureApp(app: NestExpressApplication): Env {
  const env = app.get<Env>(ENV);
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(requestId);
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  app.setGlobalPrefix('api/v1');
  app.enableCors({ origin: env.WEB_APP_URL, credentials: true });
  app.enableShutdownHooks();
  return env;
}
