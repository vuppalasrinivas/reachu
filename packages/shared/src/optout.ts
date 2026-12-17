/**
 * Replies that withdraw consent. Matched against the whole message (case, punctuation and
 * extra spaces ignored), so "stop" opts out but "don't stop sending offers" does not.
 */
export const OPT_OUT_KEYWORDS = [
  'STOP',
  'STOP ALL',
  'STOPALL',
  'UNSUBSCRIBE',
  'CANCEL',
  'END',
  'QUIT',
  'OPT OUT',
  'OPTOUT',
  'STOP PROMOTIONS',
] as const;

/**
 * Replies that undo an earlier STOP. Matched the same way. Deliberately no "YES": a contact
 * answering a question must not be opted back in.
 */
export const OPT_IN_KEYWORDS = [
  'START',
  'UNSTOP',
  'SUBSCRIBE',
  'RESUME',
  'OPT IN',
  'OPTIN',
] as const;

const OUT = new Set<string>(OPT_OUT_KEYWORDS);
const IN = new Set<string>(OPT_IN_KEYWORDS);

function normalise(text: string): string {
  return text
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function isOptOutKeyword(text: string | null | undefined): boolean {
  return !!text && OUT.has(normalise(text));
}

export function isOptInKeyword(text: string | null | undefined): boolean {
  return !!text && IN.has(normalise(text));
}
