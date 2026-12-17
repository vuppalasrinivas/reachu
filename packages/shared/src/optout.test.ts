import { describe, expect, it } from 'vitest';
import { isOptInKeyword, isOptOutKeyword } from './optout';

describe('isOptOutKeyword', () => {
  it('matches keywords regardless of case, punctuation and spacing', () => {
    for (const t of [
      'STOP',
      'stop',
      ' Stop. ',
      'Stop!!',
      'unsubscribe',
      'Stop promotions',
      'opt-out',
      'STOP ALL',
    ])
      expect(isOptOutKeyword(t), t).toBe(true);
  });

  it('does not match a keyword inside a longer message', () => {
    for (const t of [
      "don't stop sending offers",
      'when does the sale end?',
      'stopped',
      '',
      null,
      undefined,
    ])
      expect(isOptOutKeyword(t), String(t)).toBe(false);
  });
});

describe('isOptInKeyword', () => {
  it('matches keywords regardless of case, punctuation and spacing', () => {
    for (const t of [
      'START',
      'start',
      ' Start! ',
      'unstop',
      'Subscribe',
      'opt-in',
      'OPTIN',
      'resume',
    ])
      expect(isOptInKeyword(t), t).toBe(true);
  });

  it('does not match yes, longer messages or opt-out keywords', () => {
    for (const t of ['yes', 'Yes please', 'when does the sale start?', 'STOP', 'started', '', null])
      expect(isOptInKeyword(t), String(t)).toBe(false);
  });
});
