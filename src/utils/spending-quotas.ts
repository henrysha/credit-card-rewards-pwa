import { resolveEarningRates } from '../db/quarterly-rewards';
import type { CapPeriod, CardTemplate, EarningRate, QuarterlyReward } from '../db/types';

export const DEFAULT_MANUAL_QUARTERLY_CAP_GROUP = 'rotating-quarterly';
export const DEFAULT_MANUAL_QUARTERLY_CAP_LABEL = 'Quarterly Rotating Categories';

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export interface CardCapPool {
  capGroup: string;
  capLabel: string;
  capPeriod: CapPeriod;
  periodKey: string;
  periodLabel: string;
  capAmount: number;
  categories: string[];
  maxMultiplier: number;
}

/**
 * Compute the rollover period key for a cap period from a local Date.
 * - quarterly: YYYY-Q# (e.g. 2026-Q4)
 * - monthly:   YYYY-MM (e.g. 2026-12)
 * - annual:    YYYY    (e.g. 2026)
 */
export function getPeriodKey(capPeriod: CapPeriod, now: Date = new Date()): string {
  const year = now.getFullYear();
  if (capPeriod === 'quarterly') {
    const quarter = Math.floor(now.getMonth() / 3) + 1;
    return `${year}-Q${quarter}`;
  }
  if (capPeriod === 'monthly') {
    const month = String(now.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  }
  return String(year);
}

/** Format a human-readable period label from capPeriod + periodKey. */
export function formatPeriodLabel(capPeriod: CapPeriod, periodKey: string): string {
  if (capPeriod === 'quarterly') {
    const match = /^(\d{4})-Q([1-4])$/.exec(periodKey);
    if (match) return `Q${match[2]} ${match[1]}`;
  } else if (capPeriod === 'monthly') {
    const match = /^(\d{4})-(\d{2})$/.exec(periodKey);
    if (match) {
      const monthIdx = Number(match[2]) - 1;
      if (monthIdx >= 0 && monthIdx < 12) return `${MONTH_ABBR[monthIdx]} ${match[1]}`;
    }
  }
  return periodKey;
}

/** Validate that a periodKey string matches the expected format for its capPeriod. */
export function isValidPeriodKey(capPeriod: CapPeriod, periodKey: string): boolean {
  if (capPeriod === 'quarterly') return /^\d{4}-Q[1-4]$/.test(periodKey);
  if (capPeriod === 'monthly') return /^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey);
  if (capPeriod === 'annual') return /^\d{4}$/.test(periodKey);
  return false;
}

/** Clamp and round spent amount to a non-negative finite number with up to 2 decimals. */
export function sanitizeSpentAmount(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.round(value * 100) / 100;
}

/** True when a spending pool has reached or exceeded its cap. */
export function isQuotaFull(spentAmount: number, capAmount: number): boolean {
  return capAmount > 0 && spentAmount >= capAmount;
}

/**
 * Parse a dollar cap amount from a human-readable limit string
 * (e.g. "Up to $1,500/quarter" -> 1500, "First $25K/yr" -> 25000, "$500/cycle" -> 500).
 */
export function parseCapAmountFromLimit(limit?: string): number | undefined {
  if (!limit) return undefined;
  const match = /\$\s*([\d,]+(?:\.\d+)?)\s*([kKmM])?/.exec(limit);
  if (!match) return undefined;
  const base = Number(match[1].replaceAll(',', ''));
  if (!Number.isFinite(base) || base <= 0) return undefined;
  const suffix = match[2]?.toLowerCase();
  const multiplier = suffix === 'k' ? 1_000 : suffix === 'm' ? 1_000_000 : 1;
  const amount = Math.round(base * multiplier * 100) / 100;
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
}

/**
 * Convert active manual QuarterlyReward records into EarningRate objects with
 * structured quarterly cap metadata so they participate in quota tracking & fallback.
 */
export function manualQuarterlyRewardsToRates(
  activeManualRewards: QuarterlyReward[],
): EarningRate[] {
  return activeManualRewards.map(r => {
    const capAmount = (typeof r.capAmount === 'number' && Number.isFinite(r.capAmount) && r.capAmount > 0)
      ? r.capAmount
      : parseCapAmountFromLimit(r.limit);
    const hasCap = capAmount !== undefined && capAmount > 0;
    return {
      category: r.category,
      multiplier: r.multiplier,
      limit: r.limit,
      ...(hasCap ? {
        capAmount,
        capPeriod: 'quarterly' as const,
        capGroup: r.capGroup || DEFAULT_MANUAL_QUARTERLY_CAP_GROUP,
        capLabel: DEFAULT_MANUAL_QUARTERLY_CAP_LABEL,
      } : {}),
    };
  });
}

/**
 * Extract all active capped spending pools for a card in the current period,
 * merging rates that share the same capGroup (e.g. Freedom's $1,500 quarterly pool).
 */
export function extractCardCapPools(
  template: CardTemplate,
  activeManualQuarterlyRewards: QuarterlyReward[] = [],
  now: Date = new Date(),
): CardCapPool[] {
  const resolvedRates = [
    ...resolveEarningRates(template.earningRates, now),
    ...manualQuarterlyRewardsToRates(activeManualQuarterlyRewards),
  ];

  const poolMap = new Map<string, CardCapPool>();

  for (const rate of resolvedRates) {
    if (!rate.capAmount || rate.capAmount <= 0 || !rate.capPeriod || !rate.capGroup) continue;
    const periodKey = getPeriodKey(rate.capPeriod, now);
    const key = `${rate.capGroup}::${periodKey}`;
    const existing = poolMap.get(key);
    if (existing) {
      if (!existing.categories.includes(rate.category)) {
        existing.categories.push(rate.category);
      }
      if (rate.multiplier > existing.maxMultiplier) {
        existing.maxMultiplier = rate.multiplier;
      }
    } else {
      poolMap.set(key, {
        capGroup: rate.capGroup,
        capLabel: rate.capLabel || rate.category,
        capPeriod: rate.capPeriod,
        periodKey,
        periodLabel: formatPeriodLabel(rate.capPeriod, periodKey),
        capAmount: rate.capAmount,
        categories: [rate.category],
        maxMultiplier: rate.multiplier,
      });
    }
  }

  return Array.from(poolMap.values());
}

/**
 * Build a display label for a card instance. When the user only holds one active
 * copy of a template, return the template name unchanged so existing layouts and
 * expectations remain intact. When multiple active copies exist, disambiguate
 * using nickname, last 4 digits, or 1-based instance index.
 */
export function formatCardInstanceLabel(
  card: { cardName: string; nickname?: string; lastFourDigits?: string },
  hasDuplicateTemplate: boolean,
  instanceIndex: number = 1,
): string {
  if (!hasDuplicateTemplate) return card.cardName;
  const nickname = card.nickname?.trim();
  const lastFour = card.lastFourDigits?.trim();

  if (nickname && lastFour) {
    if (nickname.toLowerCase().includes(card.cardName.toLowerCase())) {
      return `${nickname} (••${lastFour})`;
    }
    return `${card.cardName} (${nickname} ••${lastFour})`;
  }
  if (nickname) {
    if (nickname.toLowerCase().includes(card.cardName.toLowerCase())) {
      return nickname;
    }
    return `${card.cardName} (${nickname})`;
  }
  if (lastFour) {
    return `${card.cardName} (••${lastFour})`;
  }
  return `${card.cardName} (#${instanceIndex})`;
}

/** Format a dollar amount concisely (e.g. "$1,500" or "$1,250.50"). */
export function formatCurrency(amount: number): string {
  const safe = sanitizeSpentAmount(amount);
  const hasCents = Math.abs(safe - Math.round(safe)) > 0.001;
  return `$${safe.toLocaleString(undefined, {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}
