import { z } from 'zod';
import { PAID_PLAN_IDS } from '../plans';

export const startSubscriptionSchema = z.object({ plan: z.enum(PAID_PLAN_IDS) });
export type StartSubscriptionInput = z.infer<typeof startSubscriptionSchema>;
