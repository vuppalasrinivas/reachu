import type { PaymentsMode } from '@wa/shared';

const SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';

interface CashfreeSdk {
  subscriptionsCheckout(options: {
    subsSessionId: string;
    redirectTarget: '_self' | '_blank' | '_top' | '_modal';
  }): Promise<unknown>;
}

declare global {
  interface Window {
    Cashfree?: (options: { mode: PaymentsMode }) => CashfreeSdk;
  }
}

let loading: Promise<void> | null = null;

/** Loads Cashfree's checkout script once, only when someone pays. */
function loadScript(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    if (window.Cashfree) return resolve();
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = null;
      reject(new Error('Could not load Cashfree. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Sends the browser to Cashfree to authorise the subscription; Cashfree returns to /plan. */
export async function openSubscriptionCheckout(sessionId: string, mode: PaymentsMode) {
  await loadScript();
  if (!window.Cashfree) throw new Error('Could not load Cashfree. Try again.');
  await window.Cashfree({ mode }).subscriptionsCheckout({
    subsSessionId: sessionId,
    redirectTarget: '_self',
  });
}
