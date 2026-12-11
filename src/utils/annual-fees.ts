import { db } from '../db/database';
import { getNextAnnualFeeDate } from './annual-fee-overview';

/** Advance past fee dates to their next occurrence, using the local calendar day. */
export async function refreshAnnualFeeDates(now: Date = new Date()): Promise<void> {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  await db.transaction('rw', db.cards, async () => {
    const cards = await db.cards.where('status').equals('active').toArray();
    for (const card of cards) {
      if (card.annualFeeDate >= today) continue;
      const next = getNextAnnualFeeDate(card.annualFeeDate, card.annualFeeAnchorDate, today);
      if (next) {
        await db.cards.update(card.id!, { annualFeeDate: next.date, annualFeeAnchorDate: next.anchor });
      }
    }
  });
}
