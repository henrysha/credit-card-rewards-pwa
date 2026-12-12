import type { CardTemplate, UserCard } from '../db/types';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const msPerDay = 86_400_000;

function parseCalendarDay(value: string | undefined): Date | undefined {
  if (!value || !datePattern.test(value)) return;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return date;
}

/** Keep future manual dates; otherwise find the next occurrence of the saved anniversary. */
export function getNextAnnualFeeDate(
  feeDate: string,
  anchorDate: string | undefined,
  today: string,
): { date: string; anchor: string } | undefined {
  const fee = parseCalendarDay(feeDate);
  if (!fee) return;
  const savedAnchor = parseCalendarDay(anchorDate);
  const anniversary = savedAnchor ?? fee;
  const anchor = anniversary.toISOString().slice(0, 10);
  if (feeDate >= today) return { date: feeDate, anchor };

  const month = anniversary.getUTCMonth();
  const day = anniversary.getUTCDate();
  const occurrence = (year: number) => {
    // February 29 falls on February 28 in non-leap years.
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10);
  };
  const year = Number(today.slice(0, 4));
  const thisYear = occurrence(year);
  return { date: thisYear >= today ? thisYear : occurrence(year + 1), anchor };
}

export function buildAnnualFeeOverview(
  cards: readonly UserCard[],
  lookup: (templateId: string) => Pick<CardTemplate, 'name' | 'annualFee'> | undefined,
  today: string,
) {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  const months = Array.from({ length: 12 }, (_, index) => ({
    key: new Date(Date.UTC(year, month + index, 1)).toISOString().slice(0, 7),
    amount: 0,
  }));
  const monthsByKey = new Map(months.map(bucket => [bucket.key, bucket]));
  let yearlyTotal = 0;
  let unknownFees = 0;

  const entries = cards.filter(card => card.status === 'active').map(card => {
    const template = lookup(card.cardTemplateId);
    const amount = template?.annualFee ?? null;
    if (amount === null) unknownFees++;
    else yearlyTotal += amount;

    const date = amount !== null && amount > 0
      ? getNextAnnualFeeDate(card.annualFeeDate, card.annualFeeAnchorDate, today)?.date
      : undefined;
    const bucket = date ? monthsByKey.get(date.slice(0, 7)) : undefined;
    if (bucket && amount !== null) bucket.amount += amount;
    return { card, name: card.nickname || template?.name || 'Unknown card', amount, date };
  }).sort((a, b) => {
    if (a.date !== b.date) return (a.date ?? '9999-99-99').localeCompare(b.date ?? '9999-99-99');
    return a.name.localeCompare(b.name);
  });

  const first = entries[0];
  const next = first?.date && first.amount !== null
    ? { ...first, date: first.date, amount: first.amount, daysAway: (Date.parse(first.date) - Date.parse(today)) / msPerDay }
    : undefined;
  return { yearlyTotal, unknownFees, months, entries, next };
}
