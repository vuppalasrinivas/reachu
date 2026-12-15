import { z } from 'zod';

export const ANALYTICS_PERIODS = [7, 30, 90] as const;

export const analyticsOverviewQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((d) => (ANALYTICS_PERIODS as readonly number[]).includes(d), 'Choose 7, 30 or 90 days')
    .default(30),
});
export type AnalyticsOverviewQuery = z.infer<typeof analyticsOverviewQuerySchema>;
