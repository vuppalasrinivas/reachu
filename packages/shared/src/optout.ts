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

const KEYWORDS = new Set<string>(OPT_OUT_KEYWORDS);

export function isOptOutKeyword(text: string | null | undefined): boolean {
  if (!text) return false;
  const normalised = text
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return KEYWORDS.has(normalised);
}
