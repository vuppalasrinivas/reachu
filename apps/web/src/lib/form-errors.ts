import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { toast } from 'sonner';
import { ApiError } from './api';

/** Shows server-side validation errors next to their fields, or a toast otherwise. */
export function handleFormError<T extends FieldValues>(
  err: unknown,
  setError: UseFormSetError<T>,
): void {
  if (err instanceof ApiError) {
    const entries = Object.entries(err.fieldErrors);
    for (const [field, messages] of entries) {
      setError(field as Path<T>, { type: 'server', message: messages[0] });
    }
    if (entries.length === 0) toast.error(err.message);
    return;
  }
  toast.error('Something went wrong. Please try again.');
}
