'use client';

import {
  CONTACT_VARIABLE_FIELDS,
  CONTACT_VARIABLE_FIELD_LABELS,
  variableSourceSchema,
  type ContactVariableField,
  type TemplateVariable,
  type VariableMapping,
  type VariableSource,
} from '@wa/shared';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { variableLabel } from '@/components/templates/template-detail';

const TEXT = 'text';

/** First error per path for one variable, e.g. { fallback: 'Enter a fallback…' }. */
function sourceErrors(src: VariableSource | undefined): Record<string, string> {
  if (!src) return {};
  const r = variableSourceSchema.safeParse(src);
  if (r.success) return {};
  const out: Record<string, string> = {};
  for (const issue of r.error.issues) out[String(issue.path[0] ?? 'value')] ??= issue.message;
  return out;
}

/** Whether every variable has a valid source. */
export function mappingComplete(variables: TemplateVariable[], mapping: VariableMapping): boolean {
  return variables.every(
    (v) => mapping[v.key] && Object.keys(sourceErrors(mapping[v.key])).length === 0,
  );
}

/** A sensible starting point: the template's own sample text. */
export function defaultSource(v: TemplateVariable): VariableSource {
  return { source: 'text', value: v.example ?? '' };
}

/**
 * Chooses where each template variable's value comes from: a contact detail (with a fallback
 * for contacts who don't have it) or the same text for everyone.
 */
export function VariableMapper({
  variables,
  mapping,
  onChange,
  showErrors,
}: {
  variables: TemplateVariable[];
  mapping: VariableMapping;
  onChange: (mapping: VariableMapping) => void;
  showErrors: boolean;
}) {
  const set = (key: string, src: VariableSource) => onChange({ ...mapping, [key]: src });

  return (
    <div className="grid gap-5">
      {variables.map((v) => {
        const src = mapping[v.key] ?? defaultSource(v);
        const errors = showErrors ? sourceErrors(src) : {};
        const id = `map-${v.key}`;
        return (
          <fieldset key={v.key} className="grid gap-3 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">{variableLabel(v)}</legend>
            <FormField id={`${id}-source`} label="Fill with">
              {(a) => (
                <NativeSelect
                  {...a}
                  value={src.source === 'text' ? TEXT : src.field}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === TEXT) set(v.key, { source: 'text', value: v.example ?? '' });
                    else
                      set(v.key, {
                        source: 'field',
                        field: value as ContactVariableField,
                        fallback: src.source === 'field' ? src.fallback : '',
                      });
                  }}
                >
                  <option value={TEXT}>Same text for everyone</option>
                  <optgroup label="Contact detail">
                    {CONTACT_VARIABLE_FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {CONTACT_VARIABLE_FIELD_LABELS[f]}
                      </option>
                    ))}
                  </optgroup>
                </NativeSelect>
              )}
            </FormField>
            {src.source === 'text' ? (
              <FormField
                id={`${id}-value`}
                label="Text"
                error={errors.value}
                hint={v.example ? `Sample from the template: ${v.example}` : undefined}
              >
                {(a) => (
                  <Input
                    {...a}
                    value={src.value}
                    onChange={(e) => set(v.key, { ...src, value: e.target.value })}
                  />
                )}
              </FormField>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {src.field === 'attribute' && (
                  <FormField
                    id={`${id}-attribute`}
                    label="Custom field name"
                    error={errors.attribute}
                    hint="As shown on the contact, e.g. course"
                  >
                    {(a) => (
                      <Input
                        {...a}
                        value={src.attribute ?? ''}
                        onChange={(e) =>
                          set(v.key, { ...src, attribute: e.target.value.trim() || undefined })
                        }
                      />
                    )}
                  </FormField>
                )}
                <FormField
                  id={`${id}-fallback`}
                  label="If the contact doesn’t have it"
                  error={errors.fallback}
                  hint="e.g. Customer"
                >
                  {(a) => (
                    <Input
                      {...a}
                      value={src.fallback}
                      onChange={(e) => set(v.key, { ...src, fallback: e.target.value })}
                    />
                  )}
                </FormField>
              </div>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
