import { describe, expect, it } from 'vitest';
import { WhatsAppApiError } from './errors';
import { MockWhatsAppProvider } from './mock';

const mock = new MockWhatsAppProvider();
const input = { language: 'en', category: 'UTILITY' as const, components: [] };

describe('MockWhatsAppProvider templates', () => {
  it('accepts new templates for review and approves them on the next status check', async () => {
    const created = await mock.createTemplate('token', 'waba', { ...input, name: 'order_update' });
    expect(created).toMatchObject({ status: 'PENDING', category: 'UTILITY' });
    await expect(mock.getTemplateStatus('token', created.id)).resolves.toEqual({
      status: 'APPROVED',
      category: 'UTILITY',
      rejectedReason: null,
    });
  });

  it('rejects templates whose name contains "reject" and does not know other ids', async () => {
    const created = await mock.createTemplate('token', 'waba', { ...input, name: 'please_reject' });
    await expect(mock.getTemplateStatus('token', created.id)).resolves.toMatchObject({
      status: 'REJECTED',
      rejectedReason: 'INVALID_FORMAT',
    });
    const err = await mock.getTemplateStatus('token', '12345').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WhatsAppApiError);
    expect((err as WhatsAppApiError).isNotFound).toBe(true);
  });

  it('returns an upload handle and honours expired tokens', async () => {
    await expect(mock.uploadTemplateMedia('token')).resolves.toMatch(/^mock-handle-/);
    await expect(mock.createTemplate('expired', 'waba', { ...input, name: 'x' })).rejects.toThrow(
      /expired/,
    );
  });

  it('deletes templates (nothing to do) and honours expired tokens', async () => {
    await expect(mock.deleteTemplate('token')).resolves.toBeUndefined();
    await expect(mock.deleteTemplate('expired')).rejects.toThrow(/expired/);
  });
});
