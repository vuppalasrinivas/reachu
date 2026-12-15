import { renderTemplate, type TemplateComponent } from '@wa/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TemplatePreview, formatWhatsAppText } from './template-preview';

const components: TemplateComponent[] = [
  { type: 'HEADER', format: 'IMAGE' },
  { type: 'BODY', text: 'Hi {{1}}, *big* sale at {{2}}. _Hurry_, ~ends~ soon' },
  { type: 'FOOTER', text: 'Reply STOP to opt out' },
  {
    type: 'BUTTONS',
    buttons: [
      { type: 'QUICK_REPLY', text: 'Stop promotions' },
      { type: 'URL', text: 'Shop now', url: 'https://x.example/{{1}}' },
    ],
  },
];

describe('TemplatePreview', () => {
  it('renders filled values, WhatsApp formatting, footer, buttons and the media placeholder', () => {
    const { container } = render(
      <TemplatePreview rendered={renderTemplate(components, { 'body.1': 'Asha' })} />,
    );
    expect(screen.getByText(/Image added when you create a campaign/)).toBeInTheDocument();
    expect(container.querySelector('strong')?.textContent).toBe('big');
    expect(container.querySelector('em')?.textContent).toBe('Hurry');
    expect(container.querySelector('s')?.textContent).toBe('ends');
    expect(screen.getByText(/Hi Asha,/)).toBeInTheDocument();
    expect(screen.getByText('Reply STOP to opt out')).toBeInTheDocument();
    expect(screen.getByText('Stop promotions')).toBeInTheDocument();
    expect(screen.getByText('Shop now')).toBeInTheDocument();
  });

  it('highlights placeholders that have no value yet', () => {
    const { container } = render(<TemplatePreview rendered={renderTemplate(components)} />);
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual([
      '{{1}}',
      '{{2}}',
    ]);
  });
});

describe('formatWhatsAppText', () => {
  it('treats unmatched markers and plain text literally', () => {
    const { container } = render(
      <p>{formatWhatsAppText('2 * 3 = 6 * 2 and snake_case_name, *a*')}</p>,
    );
    expect(container.textContent).toBe('2 * 3 = 6 * 2 and snake_case_name, a');
    expect(container.querySelector('em')).toBeNull();
    expect([...container.querySelectorAll('strong')].map((s) => s.textContent)).toEqual(['a']);
  });
});
