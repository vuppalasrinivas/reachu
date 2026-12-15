import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TemplateBuilder } from './template-builder';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
let role = 'admin';
vi.mock('@/components/app/session-provider', () => ({
  useSession: () => ({ session: { role } }),
}));

const account = {
  id: '0193f0a0-0000-7000-8000-0000000000a1',
  provider: 'mock',
  status: 'connected',
  displayPhoneNumber: '+91 90000 12345',
  verifiedName: 'Demo',
  templatesNotListable: false,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let created: Response;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.endsWith('/whatsapp/config')) return json({ provider: 'mock', embeddedSignup: null });
  if (url.endsWith('/whatsapp/accounts')) return json([account]);
  if (url.endsWith('/templates') && init?.method === 'POST') return created;
  throw new Error(`unexpected ${url}`);
});

beforeEach(() => {
  role = 'admin';
  push.mockReset();
  fetchMock.mockClear();
  created = json({ id: 't9', name: 'welcome_offer' }, 201);
  vi.stubGlobal('fetch', fetchMock);
});

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TemplateBuilder />
    </QueryClientProvider>,
  );
  return userEvent.setup({ applyAccept: false });
}

const posted = () => fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');

describe('TemplateBuilder', () => {
  it('previews the template as you write it and sends it for review', async () => {
    const user = setup();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/v1/whatsapp/accounts', expect.anything()),
    );
    await user.type(screen.getByLabelText('Template name'), 'welcome_offer');
    // "{{" types a literal "{" in user-event.
    await user.type(screen.getByLabelText('Body'), 'Hi {{{{1}}, welcome!');
    await user.type(screen.getByLabelText('Example for {{1}}'), 'Asha');
    expect(screen.getByText('Hi Asha, welcome!')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Quick reply' }));
    await user.type(screen.getByLabelText('Button text'), 'Stop promotions');
    expect(screen.getByText('Stop promotions')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send for review' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/templates/t9'));
    const form = posted()![1]!.body as FormData;
    expect(JSON.parse(form.get('definition') as string)).toEqual({
      accountId: '0193f0a0-0000-7000-8000-0000000000a1',
      name: 'welcome_offer',
      language: 'en_US',
      category: 'marketing',
      headerFormat: 'none',
      bodyText: 'Hi {{1}}, welcome!',
      bodyExamples: ['Asha'],
      buttons: [{ type: 'quick_reply', text: 'Stop promotions' }],
    });
    expect(form.get('headerSample')).toBeNull();
  });

  it('checks the form and the sample file before sending, and shows server field errors', async () => {
    const user = setup();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await user.type(screen.getByLabelText('Template name'), 'Welcome Offer');
    await user.click(screen.getByRole('button', { name: 'Send for review' }));
    expect(await screen.findByText(/lowercase letters, digits and _ only/)).toBeInTheDocument();
    expect(screen.getByText('Enter the message text')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Header type'), 'image');
    await user.upload(
      screen.getByLabelText('Sample image'),
      new File(['x'], 'a.txt', { type: 'text/plain' }),
    );
    expect(screen.getByText('Use a JPG or PNG file')).toBeInTheDocument();
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'offer.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Sample image'), png);
    expect(screen.queryByText('Use a JPG or PNG file')).toBeNull();

    created = json({ statusCode: 409, message: 'x', fieldErrors: { name: ['Already used'] } }, 409);
    await user.clear(screen.getByLabelText('Template name'));
    await user.type(screen.getByLabelText('Template name'), 'welcome_offer');
    await user.type(screen.getByLabelText('Body'), 'Hello there');
    await user.click(screen.getByRole('button', { name: 'Send for review' }));
    expect(await screen.findByText('Already used')).toBeInTheDocument();
    expect((posted()![1]!.body as FormData).get('headerSample')).toBeInstanceOf(File);
    expect(push).not.toHaveBeenCalled();
  });

  it('is for admins only', () => {
    role = 'member';
    setup();
    expect(screen.getByText('Only admins can create templates.')).toBeInTheDocument();
  });
});
