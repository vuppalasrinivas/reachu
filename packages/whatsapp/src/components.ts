import { extractVariables, type TemplateVariable } from '@wa/shared';
import { WhatsAppApiError } from './errors';
import type { SendTemplateInput } from './provider';

type Parameter = Record<string, unknown>;
export interface MessageComponent {
  type: 'header' | 'body' | 'button';
  sub_type?: 'url';
  index?: string;
  parameters: Parameter[];
}

const MEDIA = new Set(['IMAGE', 'VIDEO', 'DOCUMENT']);

/**
 * Builds the Cloud API `template.components` for a send. Positional parameters are sent in
 * {{1}}, {{2}} order; named parameters carry `parameter_name`. A missing value is a bug in
 * the caller (campaign validation guarantees every variable has one), so it fails loudly
 * rather than sending a broken message.
 */
export function buildMessageComponents(
  input: Pick<SendTemplateInput, 'template' | 'values' | 'headerMediaUrl'>,
): MessageComponent[] {
  const { template, values } = input;
  const named = template.parameterFormat === 'named';
  const vars = extractVariables(template.components);
  const ordered = (list: TemplateVariable[]) =>
    named ? list : [...list].sort((a, b) => Number(a.name) - Number(b.name));
  const param = (v: TemplateVariable): Parameter => {
    const text = values[v.key];
    if (!text) throw new WhatsAppApiError(`No value for template variable ${v.key}.`);
    return {
      type: 'text',
      text,
      ...(named && v.component !== 'button' ? { parameter_name: v.name } : {}),
    };
  };

  const out: MessageComponent[] = [];
  const header = template.components.find((c) => c.type.toUpperCase() === 'HEADER');
  const format = (header?.format ?? 'TEXT').toUpperCase();
  if (header && MEDIA.has(format)) {
    if (!input.headerMediaUrl) {
      throw new WhatsAppApiError('This template needs a header image, video or document link.');
    }
    const kind = format.toLowerCase();
    out.push({
      type: 'header',
      parameters: [{ type: kind, [kind]: { link: input.headerMediaUrl } }],
    });
  }
  const headerVars = vars.filter((v) => v.component === 'header');
  if (headerVars.length) out.push({ type: 'header', parameters: ordered(headerVars).map(param) });
  const bodyVars = vars.filter((v) => v.component === 'body');
  if (bodyVars.length) out.push({ type: 'body', parameters: ordered(bodyVars).map(param) });

  const byButton = new Map<number, TemplateVariable[]>();
  for (const v of vars.filter((x) => x.component === 'button')) {
    byButton.set(v.buttonIndex!, [...(byButton.get(v.buttonIndex!) ?? []), v]);
  }
  for (const [index, list] of byButton) {
    out.push({
      type: 'button',
      sub_type: 'url',
      index: String(index),
      parameters: ordered(list).map(param),
    });
  }
  return out;
}

/** WhatsApp APIs take the number as digits with the country code and no "+". */
export const waDigits = (e164: string) => e164.replace(/\D/g, '');
