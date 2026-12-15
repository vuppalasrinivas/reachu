import {
  extractVariables,
  templateCategoryFromProvider,
  templateStatusFromProvider,
} from '@wa/shared';
import type { ProviderTemplate } from '@wa/whatsapp';

/** Maps a Meta template to our columns. Unknown statuses are treated as not sendable. */
export function toTemplateRow(t: ProviderTemplate) {
  const header = t.components.find((c) => c.type.toUpperCase() === 'HEADER');
  return {
    providerTemplateId: t.id,
    name: t.name,
    language: t.language,
    status: templateStatusFromProvider(t.status),
    providerStatus: t.status.toUpperCase(),
    // Unknown categories get marketing's stricter consent rules.
    category: templateCategoryFromProvider(t.category),
    parameterFormat: t.parameterFormat,
    components: t.components,
    variables: extractVariables(t.components).map((v) => v.key),
    headerFormat: header ? (header.format ?? 'TEXT').toUpperCase() : null,
    rejectedReason: t.rejectedReason,
  };
}
