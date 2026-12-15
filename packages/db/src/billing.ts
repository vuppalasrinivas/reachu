import type { PrismaClient, RateCard, TemplateCategory } from './generated/prisma/client.js';

/**
 * Billing currency for every business on the platform. Meta bills Indian businesses in INR
 * (required from 1 January 2027), and its INR rate card prices every recipient country.
 */
export const BILLING_CURRENCY = 'INR';

type Db = Pick<PrismaClient, 'rateCard'>;

/** The rate card in effect for messages to `market` at `at`: the latest one that started by then. */
export function findRateCard(db: Db, market: string, at: Date): Promise<RateCard | null> {
  return db.rateCard.findFirst({
    where: { market, currency: BILLING_CURRENCY, effectiveFrom: { lte: at } },
    orderBy: { effectiveFrom: 'desc' },
  });
}

export function rateFor(card: RateCard, category: TemplateCategory): RateCard['marketingRate'] {
  switch (category) {
    case 'marketing':
      return card.marketingRate;
    case 'utility':
      return card.utilityRate;
    case 'authentication':
      return card.authenticationRate;
  }
}
