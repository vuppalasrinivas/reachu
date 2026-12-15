import { MetaCloudProvider } from './meta';
import { MockWhatsAppProvider } from './mock';
import type { WhatsAppProvider } from './provider';
import { WatiProvider } from './wati';

export * from './components';
export * from './crypto';
export * from './env';
export * from './errors';
export * from './meta';
export * from './mock';
export * from './provider';
export * from './wati';
export * from './webhook';

export function createWhatsAppProvider(env: {
  WHATSAPP_PROVIDER: 'mock' | 'meta';
  WHATSAPP_GRAPH_VERSION: string;
  WHATSAPP_APP_ID?: string;
  WHATSAPP_APP_SECRET?: string;
}): WhatsAppProvider {
  return env.WHATSAPP_PROVIDER === 'meta'
    ? new MetaCloudProvider({
        graphVersion: env.WHATSAPP_GRAPH_VERSION,
        appId: env.WHATSAPP_APP_ID,
        appSecret: env.WHATSAPP_APP_SECRET,
      })
    : new MockWhatsAppProvider();
}

type ProviderEnv = Parameters<typeof createWhatsAppProvider>[0];

/**
 * The client for an existing account: each account keeps the provider it was connected with,
 * whatever WHATSAPP_PROVIDER says for new direct connections.
 */
export function createProviderForAccount(
  account: { provider: 'meta' | 'mock' | 'wati'; apiBaseUrl: string | null },
  env: ProviderEnv,
): WhatsAppProvider {
  if (account.provider === 'wati') {
    if (!account.apiBaseUrl) throw new Error('Wati account without an API host');
    return new WatiProvider({ host: account.apiBaseUrl });
  }
  return createWhatsAppProvider({ ...env, WHATSAPP_PROVIDER: account.provider });
}
