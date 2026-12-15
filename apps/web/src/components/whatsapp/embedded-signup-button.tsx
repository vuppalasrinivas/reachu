'use client';

import type { WhatsAppAccountDto, WhatsAppConfigDto } from '@wa/shared';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ApiError, apiFetch } from '@/lib/api';

interface FacebookSdk {
  init(opts: { appId: string; version: string; xfbml: boolean; autoLogAppEvents: boolean }): void;
  login(
    cb: (res: { authResponse?: { code?: string } | null }) => void,
    opts: Record<string, unknown>,
  ): void;
}
declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

type SessionInfo = { wabaId: string; phoneNumberId: string };
type EmbeddedSignupConfig = NonNullable<WhatsAppConfigDto['embeddedSignup']>;

function isFacebookOrigin(origin: string): boolean {
  try {
    const { protocol, hostname } = new URL(origin);
    return (
      protocol === 'https:' && (hostname === 'facebook.com' || hostname.endsWith('.facebook.com'))
    );
  } catch {
    return false;
  }
}

/**
 * Meta Embedded Signup. The popup returns a short-lived code (to the login callback) and the
 * chosen WABA and phone number (via postMessage). Only the code goes to our API, which exchanges
 * it for a token server-side: the browser never sees an access token.
 */
export function EmbeddedSignupButton({
  config,
  onConnected,
}: {
  config: EmbeddedSignupConfig;
  onConnected: (account: WhatsAppAccountDto) => void;
}) {
  const [ready, setReady] = useState(Boolean(typeof window !== 'undefined' && window.FB));
  const [busy, setBusy] = useState(false);
  const session = useRef<SessionInfo | null>(null);

  useEffect(() => {
    if (window.FB) return;
    window.fbAsyncInit = () => {
      window.FB?.init({
        appId: config.appId,
        version: config.graphVersion,
        xfbml: false,
        autoLogAppEvents: true,
      });
      setReady(true);
    };
    const script = document.createElement('script');
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    document.body.appendChild(script);
  }, [config.appId, config.graphVersion]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isFacebookOrigin(event.origin) || typeof event.data !== 'string') return;
      try {
        const msg = JSON.parse(event.data) as {
          type?: string;
          event?: string;
          data?: Record<string, string>;
        };
        if (msg.type !== 'WA_EMBEDDED_SIGNUP') return;
        if (msg.event?.startsWith('FINISH') && msg.data?.waba_id && msg.data.phone_number_id) {
          session.current = { wabaId: msg.data.waba_id, phoneNumberId: msg.data.phone_number_id };
        } else if (msg.event === 'CANCEL') {
          session.current = null;
        }
      } catch {
        // Not a signup message.
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const finish = async (code: string) => {
    // The session-info message can arrive just after the login callback.
    for (let i = 0; i < 20 && !session.current; i++) await new Promise((r) => setTimeout(r, 250));
    const info = session.current;
    if (!info) {
      toast.error('Signup finished without choosing a phone number. Please try again.');
      return;
    }
    try {
      const account = await apiFetch<WhatsAppAccountDto>('/whatsapp/accounts/embedded-signup', {
        method: 'POST',
        body: { code, ...info },
      });
      toast.success(`Connected ${account.displayPhoneNumber}`);
      onConnected(account);
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : 'Could not finish connecting. Please try again.',
      );
    }
  };

  const launch = () => {
    if (!window.FB) return;
    session.current = null;
    setBusy(true);
    // The SDK requires a synchronous callback.
    window.FB.login(
      (res) => {
        const code = res.authResponse?.code;
        if (!code) {
          setBusy(false);
          toast.message('Signup was cancelled');
          return;
        }
        void finish(code).finally(() => setBusy(false));
      },
      {
        config_id: config.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, sessionInfoVersion: '3' },
      },
    );
  };

  return (
    <Button onClick={launch} disabled={!ready || busy}>
      {busy ? 'Connecting…' : 'Connect with Facebook'}
    </Button>
  );
}
