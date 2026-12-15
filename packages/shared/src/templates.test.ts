import { describe, expect, it } from 'vitest';
import { templateCategoryFromProvider, templateStatusFromProvider } from './enums';
import {
  buildTemplateComponents,
  extractVariables,
  renderTemplate,
  type TemplateComponent,
} from './templates';

const positional: TemplateComponent[] = [
  { type: 'HEADER', format: 'TEXT', text: 'Offer for {{1}}', example: { header_text: ['Asha'] } },
  {
    type: 'BODY',
    text: 'Hi {{1}}, get {{2}} off at {{3}}. Hi again {{1}}!',
    example: { body_text: [['Ravi', '20%', 'Sharma Store']] },
  },
  { type: 'FOOTER', text: 'Reply STOP to opt out' },
  {
    type: 'BUTTONS',
    buttons: [
      { type: 'QUICK_REPLY', text: 'Stop promotions' },
      {
        type: 'URL',
        text: 'Shop',
        url: 'https://shop.example/{{1}}',
        example: ['https://shop.example/diwali'],
      },
      { type: 'PHONE_NUMBER', text: 'Call us', phone_number: '+919876543210' },
    ],
  },
];

describe('extractVariables', () => {
  it('keys placeholders by component and keeps first-appearance order without duplicates', () => {
    expect(extractVariables(positional)).toEqual([
      { key: 'header.1', component: 'header', name: '1', example: 'Asha' },
      { key: 'body.1', component: 'body', name: '1', example: 'Ravi' },
      { key: 'body.2', component: 'body', name: '2', example: '20%' },
      { key: 'body.3', component: 'body', name: '3', example: 'Sharma Store' },
      {
        key: 'button.1.1',
        component: 'button',
        name: '1',
        buttonIndex: 1,
        example: 'https://shop.example/diwali',
      },
    ]);
  });

  it('supports named parameters and their examples', () => {
    const vars = extractVariables([
      {
        type: 'BODY',
        text: 'Dear {{ first_name }}, your order {{order_id}} is ready',
        example: { body_text_named_params: [{ param_name: 'first_name', example: 'Priya' }] },
      },
    ]);
    expect(vars.map((v) => [v.key, v.example])).toEqual([
      ['body.first_name', 'Priya'],
      ['body.order_id', undefined],
    ]);
  });

  it('ignores media headers and handles templates without variables', () => {
    expect(
      extractVariables([
        { type: 'HEADER', format: 'IMAGE' },
        { type: 'BODY', text: 'Thanks for visiting!' },
      ]),
    ).toEqual([]);
  });
});

describe('renderTemplate', () => {
  it('fills values and leaves missing ones as placeholders', () => {
    const r = renderTemplate(positional, {
      'header.1': 'Meera',
      'body.1': 'Meera',
      'body.2': '10%',
      'button.1.1': 'sale',
    });
    expect(r.header).toEqual({ format: 'TEXT', text: 'Offer for Meera' });
    expect(r.body).toBe('Hi Meera, get 10% off at {{3}}. Hi again Meera!');
    expect(r.footer).toBe('Reply STOP to opt out');
    expect(r.buttons).toEqual([
      { type: 'QUICK_REPLY', text: 'Stop promotions' },
      { type: 'URL', text: 'Shop', url: 'https://shop.example/sale' },
      { type: 'PHONE_NUMBER', text: 'Call us', phoneNumber: '+919876543210' },
    ]);
  });

  it('does not let a header value fill a body placeholder', () => {
    expect(renderTemplate(positional, { 'header.1': 'X' }).body).toContain('Hi {{1}}');
  });

  it('describes media headers by format only', () => {
    expect(
      renderTemplate([
        { type: 'HEADER', format: 'document' },
        { type: 'BODY', text: 'Invoice' },
      ]),
    ).toEqual({
      header: { format: 'DOCUMENT' },
      body: 'Invoice',
      footer: null,
      buttons: [],
    });
  });
});

describe('buildTemplateComponents', () => {
  it('builds Meta components with the samples reviewers need, grouping quick replies first', () => {
    const components = buildTemplateComponents({
      headerFormat: 'text',
      headerText: 'Offer for {{1}}',
      headerExample: 'Asha',
      bodyText: 'Hi {{1}}, get {{2}} off.',
      bodyExamples: ['Asha', '20%', 'unused'],
      footerText: 'Reply STOP to opt out',
      buttons: [
        {
          type: 'url',
          text: 'View',
          url: 'https://example.com/{{1}}',
          urlExample: 'https://example.com/x',
        },
        { type: 'quick_reply', text: 'Stop promotions' },
        { type: 'phone_number', text: 'Call', phoneNumber: '+919876543210' },
      ],
    });
    expect(components).toEqual([
      {
        type: 'HEADER',
        format: 'TEXT',
        text: 'Offer for {{1}}',
        example: { header_text: ['Asha'] },
      },
      { type: 'BODY', text: 'Hi {{1}}, get {{2}} off.', example: { body_text: [['Asha', '20%']] } },
      { type: 'FOOTER', text: 'Reply STOP to opt out' },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'QUICK_REPLY', text: 'Stop promotions' },
          {
            type: 'URL',
            text: 'View',
            url: 'https://example.com/{{1}}',
            example: ['https://example.com/x'],
          },
          { type: 'PHONE_NUMBER', text: 'Call', phone_number: '+919876543210' },
        ],
      },
    ]);
    expect(extractVariables(components).map((v) => v.key)).toEqual([
      'header.1',
      'body.1',
      'body.2',
      'button.1.1',
    ]);
  });

  it('adds the upload handle to a media header and leaves out empty parts', () => {
    expect(buildTemplateComponents({ headerFormat: 'image', bodyText: 'Hello' }, 'h:123')).toEqual([
      { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['h:123'] } },
      { type: 'BODY', text: 'Hello' },
    ]);
    // Half-written drafts (the live preview) don't throw.
    expect(buildTemplateComponents({ headerFormat: 'text', bodyText: '' })).toEqual([
      { type: 'BODY', text: '' },
    ]);
  });
});

describe('provider template mapping', () => {
  it('maps Meta statuses and categories', () => {
    expect(templateStatusFromProvider('IN_APPEAL')).toBe('pending');
    expect(templateStatusFromProvider('approved')).toBe('approved');
    expect(templateStatusFromProvider('SOMETHING_NEW')).toBe('disabled');
    expect(templateCategoryFromProvider('UTILITY')).toBe('utility');
    expect(templateCategoryFromProvider('OTHER')).toBe('marketing');
  });
});
