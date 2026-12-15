'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useFieldArray, useFormContext } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type AttributesForm = { attributes: { key: string; value: string }[] };

export function AttributesEditor() {
  const { control, register, formState } = useFormContext<AttributesForm>();
  const { fields, append, remove } = useFieldArray({ control, name: 'attributes' });
  const errors = formState.errors.attributes;

  return (
    <div className="grid gap-2">
      <div>
        <p className="text-sm font-medium">Custom fields</p>
        <p className="text-xs text-muted-foreground">
          Use in messages, e.g. course, batch, flat type.
        </p>
      </div>
      {fields.map((f, i) => (
        <div key={f.id} className="grid grid-cols-[1fr_1.5fr_auto] items-start gap-2">
          <div>
            <Input
              placeholder="field_name"
              aria-label={`Field ${i + 1} name`}
              aria-invalid={Boolean(errors?.[i]?.key)}
              {...register(`attributes.${i}.key`)}
            />
            {errors?.[i]?.key && (
              <p className="mt-1 text-xs text-destructive">{errors[i]?.key?.message}</p>
            )}
          </div>
          <Input
            placeholder="Value"
            aria-label={`Field ${i + 1} value`}
            {...register(`attributes.${i}.value`)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove field ${i + 1}`}
            onClick={() => remove(i)}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => append({ key: '', value: '' })}
      >
        <Plus /> Add field
      </Button>
    </div>
  );
}

export function toAttributeRows(attrs: Record<string, string>): { key: string; value: string }[] {
  return Object.entries(attrs).map(([key, value]) => ({ key, value }));
}

export function fromAttributeRows(rows: { key: string; value: string }[]): Record<string, string> {
  return Object.fromEntries(
    rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value.trim()]),
  );
}
