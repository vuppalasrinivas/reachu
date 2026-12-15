/**
 * WhatsApp template helpers shared by the web preview and the worker (sending, Phase 4).
 * Components follow Meta's message_templates shape.
 *
 * Header, body and each button have their own placeholder namespace (a header {{1}}
 * is not the body {{1}}), so variables are keyed by where they appear:
 * `header.1`, `body.first_name`, `button.0.1`.
 */

export interface TemplateButton {
  type: string; // QUICK_REPLY | URL | PHONE_NUMBER | COPY_CODE | OTP | …
  text: string;
  url?: string;
  phone_number?: string;
  example?: string[];
}

export interface TemplateComponent {
  type: string; // HEADER | BODY | FOOTER | BUTTONS
  format?: string; // HEADER: TEXT | IMAGE | VIDEO | DOCUMENT | LOCATION
  text?: string;
  buttons?: TemplateButton[];
  example?: {
    header_text?: string[];
    body_text?: string[][];
    /** Upload handle of the sample image, video or document sent when creating a template. */
    header_handle?: string[];
    header_text_named_params?: { param_name: string; example: string }[];
    body_text_named_params?: { param_name: string; example: string }[];
  };
}

export interface TemplateVariable {
  key: string;
  component: 'header' | 'body' | 'button';
  /** Placeholder name as written in the template: "1" or "first_name". */
  name: string;
  buttonIndex?: number;
  /** Sample value Meta stored with the template, if any. */
  example?: string;
}

export interface RenderedTemplate {
  header: { format: string; text?: string } | null;
  body: string;
  footer: string | null;
  buttons: { type: string; text: string; url?: string; phoneNumber?: string }[];
}

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function placeholders(text: string | undefined): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  for (const m of text.matchAll(PLACEHOLDER)) seen.add(m[1]!);
  return [...seen];
}

function find(components: TemplateComponent[], type: string): TemplateComponent | undefined {
  return components.find((c) => c.type.toUpperCase() === type);
}

function exampleFor(
  c: TemplateComponent,
  name: string,
  positional: string[] | undefined,
  named: { param_name: string; example: string }[] | undefined,
): string | undefined {
  const n = named?.find((p) => p.param_name === name)?.example;
  if (n !== undefined) return n;
  const i = Number(name);
  return Number.isInteger(i) && i >= 1 ? positional?.[i - 1] : undefined;
}

/** Components for a hand-added text template (header, body, footer), in Meta's shape. */
export function manualTemplateComponents(t: {
  headerText?: string;
  bodyText: string;
  footerText?: string;
}): TemplateComponent[] {
  return [
    ...(t.headerText ? [{ type: 'HEADER', format: 'TEXT', text: t.headerText }] : []),
    { type: 'BODY', text: t.bodyText },
    ...(t.footerText ? [{ type: 'FOOTER', text: t.footerText }] : []),
  ];
}

/** A template being written in the app's builder (see `createTemplateSchema`). */
export interface TemplateDraft {
  headerFormat: 'none' | 'text' | 'image' | 'video' | 'document';
  headerText?: string;
  headerExample?: string;
  bodyText: string;
  bodyExamples?: string[];
  footerText?: string;
  buttons?: {
    type: 'quick_reply' | 'url' | 'phone_number';
    text: string;
    url?: string;
    urlExample?: string;
    phoneNumber?: string;
  }[];
}

/** Placeholder names in order of first appearance, e.g. ["1", "2"]. */
export function placeholderNames(text: string | undefined): string[] {
  return placeholders(text);
}

/**
 * Meta-format components for a new template, with the samples Meta's reviewers need.
 * Also used for the live preview, so it accepts half-written drafts. Quick replies are put
 * before link and call buttons because WhatsApp requires the two kinds to be grouped.
 */
export function buildTemplateComponents(
  d: TemplateDraft,
  headerHandle?: string,
): TemplateComponent[] {
  const out: TemplateComponent[] = [];
  if (d.headerFormat === 'text' && d.headerText) {
    out.push({
      type: 'HEADER',
      format: 'TEXT',
      text: d.headerText,
      ...(placeholders(d.headerText).length
        ? { example: { header_text: [d.headerExample ?? ''] } }
        : {}),
    });
  } else if (d.headerFormat !== 'none' && d.headerFormat !== 'text') {
    out.push({
      type: 'HEADER',
      format: d.headerFormat.toUpperCase(),
      ...(headerHandle ? { example: { header_handle: [headerHandle] } } : {}),
    });
  }
  const count = Math.max(0, ...placeholders(d.bodyText).map(Number).filter(Number.isInteger));
  out.push({
    type: 'BODY',
    text: d.bodyText,
    ...(count > 0
      ? {
          example: {
            body_text: [Array.from({ length: count }, (_, i) => d.bodyExamples?.[i] ?? '')],
          },
        }
      : {}),
  });
  if (d.footerText) out.push({ type: 'FOOTER', text: d.footerText });

  const buttons = d.buttons ?? [];
  const ordered = [
    ...buttons.filter((b) => b.type === 'quick_reply'),
    ...buttons.filter((b) => b.type !== 'quick_reply'),
  ];
  if (ordered.length) {
    out.push({
      type: 'BUTTONS',
      buttons: ordered.map((b): TemplateButton => {
        if (b.type === 'url') {
          const url = b.url ?? '';
          return {
            type: 'URL',
            text: b.text,
            url,
            ...(placeholders(url).length ? { example: [b.urlExample ?? ''] } : {}),
          };
        }
        if (b.type === 'phone_number') {
          return { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phoneNumber ?? '' };
        }
        return { type: 'QUICK_REPLY', text: b.text };
      }),
    });
  }
  return out;
}

/** Every placeholder in the template, in display order (header, body, buttons). */
export function extractVariables(components: TemplateComponent[]): TemplateVariable[] {
  const vars: TemplateVariable[] = [];
  const header = find(components, 'HEADER');
  if (header && (header.format ?? 'TEXT').toUpperCase() === 'TEXT') {
    for (const name of placeholders(header.text)) {
      vars.push({
        key: `header.${name}`,
        component: 'header',
        name,
        example: exampleFor(
          header,
          name,
          header.example?.header_text,
          header.example?.header_text_named_params,
        ),
      });
    }
  }
  const body = find(components, 'BODY');
  if (body) {
    for (const name of placeholders(body.text)) {
      vars.push({
        key: `body.${name}`,
        component: 'body',
        name,
        example: exampleFor(
          body,
          name,
          body.example?.body_text?.[0],
          body.example?.body_text_named_params,
        ),
      });
    }
  }
  find(components, 'BUTTONS')?.buttons?.forEach((b, index) => {
    if (b.type.toUpperCase() !== 'URL') return;
    for (const name of placeholders(b.url)) {
      vars.push({
        key: `button.${index}.${name}`,
        component: 'button',
        name,
        buttonIndex: index,
        example: b.example?.[0],
      });
    }
  });
  return vars;
}

function fill(text: string, prefix: string, values: Record<string, string>): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const v = values[`${prefix}.${name}`];
    return v === undefined || v === '' ? whole : v;
  });
}

/** Substitutes values (keyed as in `extractVariables`). Missing values keep their `{{placeholder}}`. */
export function renderTemplate(
  components: TemplateComponent[],
  values: Record<string, string> = {},
): RenderedTemplate {
  const header = find(components, 'HEADER');
  const format = (header?.format ?? 'TEXT').toUpperCase();
  return {
    header: header
      ? {
          format,
          ...(format === 'TEXT' && header.text
            ? { text: fill(header.text, 'header', values) }
            : {}),
        }
      : null,
    body: fill(find(components, 'BODY')?.text ?? '', 'body', values),
    footer: find(components, 'FOOTER')?.text ?? null,
    buttons: (find(components, 'BUTTONS')?.buttons ?? []).map((b, i) => ({
      type: b.type.toUpperCase(),
      text: b.text,
      ...(b.url ? { url: fill(b.url, `button.${i}`, values) } : {}),
      ...(b.phone_number ? { phoneNumber: b.phone_number } : {}),
    })),
  };
}

const MB = 1024 * 1024;

/** Sample files Meta accepts for a media header (the business's own media goes in at send time). */
export const TEMPLATE_HEADER_MEDIA = {
  image: {
    mimeTypes: ['image/jpeg', 'image/png'],
    maxBytes: 5 * MB,
    hint: 'JPG or PNG, up to 5 MB',
  },
  video: { mimeTypes: ['video/mp4'], maxBytes: 16 * MB, hint: 'MP4, up to 16 MB' },
  document: { mimeTypes: ['application/pdf'], maxBytes: 16 * MB, hint: 'PDF, up to 16 MB' },
} as const;
export type TemplateHeaderMedia = keyof typeof TEMPLATE_HEADER_MEDIA;
