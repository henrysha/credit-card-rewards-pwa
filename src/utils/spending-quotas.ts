import { resolveEarningRates } from '../db/quarterly-rewards';
import type {
  BiltObsidianBonusCategory,
  CapPeriod,
  CapResetBasis,
  CardTemplate,
  EarningRate,
  QuarterlyReward,
} from '../db/types';

export const DEFAULT_MANUAL_QUARTERLY_CAP_GROUP = 'rotating-quarterly';
export const DEFAULT_MANUAL_QUARTERLY_CAP_LABEL = 'Quarterly Rotating Categories';
export const DEFAULT_BILT_OBSIDIAN_CATEGORY: BiltObsidianBonusCategory = 'dining';

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface CardCapPool {
  capGroup: string;
  capLabel: string;
  capPeriod: CapPeriod;
  capResetBasis: CapResetBasis;
  periodKey: string;
  periodLabel: string;
  capAmount: number;
  categories: string[];
  maxMultiplier: number;
}

export interface PeriodKeyOptions {
  capResetBasis?: CapResetBasis;
  openedDate?: string;
}

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    Number.isFinite(date.getTime()) &&
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function anniversaryDateInYear(year: number, monthIndex: number, day: number): string {
  // Clamp Feb 29 to Feb 28 in non-leap years, matching annual-fee-overview.ts.
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDay);
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Compute the active anniversary-year start date (YYYY-MM-DD) for a card opened on `openedDate`.
 */
export function getAnniversaryPeriodStart(openedDate: string, now: Date = new Date()): string | undefined {
  if (!isValidIsoCalendarDate(openedDate)) return undefined;
  const [, monthStr, dayStr] = openedDate.split('-');
  const monthIndex = Number(monthStr) - 1;
  const day = Number(dayStr);
  const today = formatLocalIsoDate(now);
  const thisYear = now.getFullYear();
  const thisYearAnniv = anniversaryDateInYear(thisYear, monthIndex, day);
  return today >= thisYearAnniv ? thisYearAnniv : anniversaryDateInYear(thisYear - 1, monthIndex, day);
}

/**
 * Compute the rollover period key for a cap period from a local Date and reset basis.
 * - calendar quarterly: YYYY-Q# (e.g. 2026-Q4)
 * - calendar monthly:   YYYY-MM (e.g. 2026-12)
 * - calendar annual:    YYYY    (e.g. 2026)
 * - anniversary annual: anniv-YYYY-MM-DD (e.g. anniv-2026-07-15)
 * - manual monthly:     manual-cycle
 * - manual annual:      manual-year
 */
export function getPeriodKey(
  capPeriod: CapPeriod,
  now: Date = new Date(),
  options?: PeriodKeyOptions,
): string {
  const basis: CapResetBasis = options?.capResetBasis ?? 'calendar';

  if (basis === 'manual') {
    return capPeriod === 'monthly' ? 'manual-cycle' : 'manual-year';
  }

  if (basis === 'anniversary' && capPeriod === 'annual') {
    const start = options?.openedDate ? getAnniversaryPeriodStart(options.openedDate, now) : undefined;
    return start ? `anniv-${start}` : 'manual-anniversary';
  }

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
export function formatPeriodLabel(
  capPeriod: CapPeriod,
  periodKey: string,
  capResetLabel?: string,
): string {
  if (periodKey === 'manual-cycle') {
    return capResetLabel || 'Billing cycle (manual reset)';
  }
  if (periodKey === 'manual-year') {
    return capResetLabel || 'Manual reset';
  }
  if (periodKey === 'manual-anniversary') {
    return capResetLabel || 'Account anniversary (manual reset)';
  }
  if (periodKey.startsWith('anniv-')) {
    const startStr = periodKey.slice('anniv-'.length);
    if (isValidIsoCalendarDate(startStr)) {
      const [yStr, mStr, dStr] = startStr.split('-');
      const mIdx = Number(mStr) - 1;
      const startYear = Number(yStr);
      const day = Number(dStr);
      return `Anniv. ${MONTH_ABBR[mIdx]} ${day}, ${startYear}–${startYear + 1}`;
    }
  }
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

/** Validate that a periodKey string matches an allowed format for its capPeriod. */
export function isValidPeriodKey(capPeriod: CapPeriod, periodKey: string): boolean {
  if (capPeriod === 'quarterly') {
    return /^\d{4}-Q[1-4]$/.test(periodKey);
  }
  if (capPeriod === 'monthly') {
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey) || periodKey === 'manual-cycle';
  }
  if (capPeriod === 'annual') {
    if (/^\d{4}$/.test(periodKey) || periodKey === 'manual-year' || periodKey === 'manual-anniversary') return true;
    if (periodKey.startsWith('anniv-')) {
      return isValidIsoCalendarDate(periodKey.slice('anniv-'.length));
    }
    return false;
  }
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

/** True when a card template has mutually exclusive selectable bonus categories (e.g. Bilt Obsidian). */
export function hasSelectableBonusCategory(template: CardTemplate): boolean {
  return template.earningRates.some(r => Boolean(r.bonusChoiceGroup));
}

/**
 * Filter earning rates for a specific card instance so mutually exclusive
 * selectable bonus categories only include the instance's active choice.
 */
export function filterRatesForCardInstance(
  rates: EarningRate[],
  selectedBonusCategory?: BiltObsidianBonusCategory,
): EarningRate[] {
  const effectiveChoice: BiltObsidianBonusCategory = selectedBonusCategory ?? DEFAULT_BILT_OBSIDIAN_CATEGORY;
  return rates.filter(r => !r.bonusChoiceGroup || r.bonusChoiceGroup === effectiveChoice);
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
        capResetBasis: 'calendar' as const,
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
  options?: { openedDate?: string; selectedBonusCategory?: BiltObsidianBonusCategory },
): CardCapPool[] {
  const resolvedRates = filterRatesForCardInstance(
    [
      ...resolveEarningRates(template.earningRates, now),
      ...manualQuarterlyRewardsToRates(activeManualQuarterlyRewards),
    ],
    options?.selectedBonusCategory,
  );

  const poolMap = new Map<string, CardCapPool>();

  for (const rate of resolvedRates) {
    if (!rate.capAmount || rate.capAmount <= 0 || !rate.capPeriod || !rate.capGroup) continue;
    const capResetBasis: CapResetBasis = rate.capResetBasis ?? 'calendar';
    const periodKey = getPeriodKey(rate.capPeriod, now, {
      capResetBasis,
      openedDate: options?.openedDate,
    });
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
        capResetBasis,
        periodKey,
        periodLabel: formatPeriodLabel(rate.capPeriod, periodKey, rate.capResetLabel),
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

export interface AnniversaryPeriodMigration {
  capGroup: string;
  candidateOldPeriodKeys: string[];
  newPeriodKey: string;
}

function getAnniversaryWindow(
  openedDate: string,
  periodStartKey: string,
): { start: string; end: string } | undefined {
  if (!isValidIsoCalendarDate(openedDate) || !periodStartKey.startsWith('anniv-')) return undefined;
  const start = periodStartKey.slice('anniv-'.length);
  if (!isValidIsoCalendarDate(start)) return undefined;
  const [, openMonthStr, openDayStr] = openedDate.split('-');
  const startYear = Number(start.slice(0, 4));
  const end = anniversaryDateInYear(startYear + 1, Number(openMonthStr) - 1, Number(openDayStr));
  return { start, end };
}

/**
 * Compute active anniversary-pool periodKey transitions when a card's openedDate changes.
 * Includes the old active key and, when the date correction crosses the anniversary boundary
 * so the new active window overlaps the prior anniversary window, includes that prior key too.
 * Also handles migrating from 'manual-anniversary' when an unparseable date is fixed.
 */
export function getAnniversaryPeriodMigrations(
  template: CardTemplate,
  oldOpenedDate: string | undefined,
  newOpenedDate: string | undefined,
  now: Date = new Date(),
): AnniversaryPeriodMigration[] {
  const seenGroups = new Set<string>();
  const migrations: AnniversaryPeriodMigration[] = [];

  for (const rate of template.earningRates) {
    if (rate.capPeriod !== 'annual' || rate.capResetBasis !== 'anniversary' || !rate.capGroup) continue;
    if (seenGroups.has(rate.capGroup)) continue;
    seenGroups.add(rate.capGroup);

    const oldActivePeriodKey = getPeriodKey('annual', now, {
      capResetBasis: 'anniversary',
      openedDate: oldOpenedDate,
    });
    const newPeriodKey = getPeriodKey('annual', now, {
      capResetBasis: 'anniversary',
      openedDate: newOpenedDate,
    });

    const candidateOldPeriodKeys: string[] = [];
    if (oldActivePeriodKey !== newPeriodKey) {
      candidateOldPeriodKeys.push(oldActivePeriodKey);
    }

    // If the date correction crosses the anniversary boundary (e.g. openedDate 2026-07-15 -> 2026-07-16
    // edited on 2027-07-15), the new active window [2026-07-16, 2027-07-16) overlaps the prior
    // anniversary window [2026-07-15, 2027-07-15) under the old openedDate. Include that prior key.
    if (
      oldOpenedDate &&
      newOpenedDate &&
      oldActivePeriodKey.startsWith('anniv-') &&
      newPeriodKey.startsWith('anniv-')
    ) {
      const oldActiveStart = oldActivePeriodKey.slice('anniv-'.length);
      const oldStartYear = Number(oldActiveStart.slice(0, 4));
      const [, oldMonthStr, oldDayStr] = oldOpenedDate.split('-');
      const oldPriorStart = anniversaryDateInYear(oldStartYear - 1, Number(oldMonthStr) - 1, Number(oldDayStr));
      const oldPriorKey = `anniv-${oldPriorStart}`;
      const newWindow = getAnniversaryWindow(newOpenedDate, newPeriodKey);
      if (
        newWindow &&
        oldPriorKey !== newPeriodKey &&
        !candidateOldPeriodKeys.includes(oldPriorKey) &&
        oldPriorStart < newWindow.end &&
        newWindow.start < oldActiveStart
      ) {
        candidateOldPeriodKeys.push(oldPriorKey);
      }
    }

    if (candidateOldPeriodKeys.length > 0) {
      migrations.push({ capGroup: rate.capGroup, candidateOldPeriodKeys, newPeriodKey });
    }
  }

  return migrations;
}
