import { BadRequestException, PipeTransform } from '@nestjs/common';
import { z, type ZodType } from 'zod';

/** Validates and transforms a request body with a shared Zod schema. */
export class ZodValidationPipe<T extends ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    const { fieldErrors, formErrors } = z.flattenError(result.error);
    throw new BadRequestException({
      message: formErrors[0] ?? 'Validation failed',
      fieldErrors,
    });
  }
}
