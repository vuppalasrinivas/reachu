import { z } from 'zod';
import { BILLING_PERIODS } from '../billing';

export const billingPeriodQuerySchema = z.object({
  months: z.coerce
    .number()
    .int()
    .refine((m) => (BILLING_PERIODS as readonly number[]).includes(m), 'Choose 3, 6 or 12 months')
    .default(6),
});
export type BillingPeriodQuery = z.infer<typeof billingPeriodQuerySchema>;
