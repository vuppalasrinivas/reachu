import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AddTemplateDialog, HELLO_WORLD } from './add-template-dialog';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

function setup() {
  const onAdded = vi.fn();
  const onOpenChange = vi.fn();
  render(<AddTemplateDialog accountId="a1" open onOpenChange={onOpenChange} onAdded={onAdded} />);
  return { user: userEvent.setup(), onAdded, onOpenChange };
}

describe('AddTemplateDialog', () => {
  it('fills Meta’s hello_world sample and posts it for the account', async () => {
    fetchMock.mockResolvedValue(json({ id: 't1', name: 'hello_world' }, 201));
    const { user, onAdded, onOpenChange } = setup();
    await user.click(screen.getByRole('button', { name: 'Use hello_world' }));
    expect(screen.getByLabelText('Template name')).toHaveValue('hello_world');
    expect(screen.getByLabelText('Language code')).toHaveValue('en_US');
    await user.click(screen.getByRole('button', { name: 'Add template' }));

    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/whatsapp/accounts/a1/templates');
    expect(JSON.parse(init.body)).toEqual(HELLO_WORLD);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('checks the name and body before sending, and shows server field errors', async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText('Template name'), 'Hello World');
    await user.click(screen.getByRole('button', { name: 'Add template' }));
    expect(await screen.findByText(/lowercase, digits/)).toBeInTheDocument();
    expect(screen.getByText('Enter the body text')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(
      json(
        {
          statusCode: 409,
          message: 'x',
          fieldErrors: { name: ['Already added for this language'] },
        },
        409,
      ),
    );
    await user.clear(screen.getByLabelText('Template name'));
    await user.type(screen.getByLabelText('Template name'), 'hello_world');
    await user.type(screen.getByLabelText('Body'), 'Hi there');
    await user.click(screen.getByRole('button', { name: 'Add template' }));
    expect(await screen.findByText('Already added for this language')).toBeInTheDocument();
  });
});
