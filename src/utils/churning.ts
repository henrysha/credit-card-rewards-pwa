import { cardTemplates } from '../db/seed-data';
import type { CardTemplate, ChurningRule, SignupBonus, UserCard } from '../db/types';
import { formatDateLabel, getLocalDateString, parseDate } from './quarterly-rewards';

export interface RollingWindowSpec {
  /** Rule blocks when qualifying card count in the window is >= limit. */
  limit: number;
  windowMonths?: number;
  windowDays?: number;
  label?: string;
}

export interface RollingWindowResult {
  count: number;
  limit: number;
  blocked: boolean;
  nextEligibleDate?: string;
  missingDateCount: number;
  label?: string;
  windowMonths?: number;
  windowDays?: number;
}

export interface MultiWindowResult {
  blocked: boolean;
  nextEligibleDate?: string;
  missingDateCount: number;
  blockingWindows: RollingWindowResult[];
  windowResults: RollingWindowResult[];
}

export type RuleEligibilityStatus = 'eligible' | 'restricted' | 'advisory';

export interface RuleEligibility {
  ruleId: string;
  status: RuleEligibilityStatus;
  /** Exact local YYYY-MM-DD date when the user next becomes eligible for this rule, if computable. */
  nextEligibleDate?: string;
  /** Optional short badge label for the rule card. */
  badgeText?: string;
  /** Human-readable eligibility or fallback message shown on the rule card. */
  eligibilityNote?: string;
  /** Optional count metadata for rolling or concurrent-card rules. */
  currentCount?: number;
  limit?: number;
  /** Whether this rule blocks or can block opening new cards from the issuer (vs. a product/bonus-only restriction). */
  blocksIssuerApplications?: boolean;
}

export interface IssuerEligibilitySummary {
  status: 'eligible' | 'restricted' | 'unknown';
  eligible: boolean;
  badgeText: string;
  nextEligibleDate?: string;
  fallbackNote?: string;
}

const templateById = new Map<string, CardTemplate>(cardTemplates.map(t => [t.id, t]));

function getTemplate(templateId: string): CardTemplate | undefined {
  return templateById.get(templateId);
}

/** Validates a strict YYYY-MM-DD calendar date (rejects e.g. 2025-02-30 or empty strings). */
export function isValidCalendarDate(dateStr?: string): dateStr is string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  return getLocalDateString(parseDate(dateStr)) === dateStr;
}

/** Adds calendar months to a YYYY-MM-DD string using local calendar math, clamping month-end/leap days. */
export function addCalendarMonths(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const target = new Date(year, month - 1 + months, 1);
  const lastDayOfTargetMonth = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, lastDayOfTargetMonth));
  return getLocalDateString(target);
}

/** Adds exact calendar days to a YYYY-MM-DD string using local calendar math. */
export function addCalendarDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return getLocalDateString(new Date(year, month - 1, day + days));
}

/** Computes whole local calendar months elapsed between an ISO date and today. */
export function localMonthsSince(isoDate: string, today: string): number | undefined {
  if (!isValidCalendarDate(isoDate) || !isValidCalendarDate(today)) return undefined;
  const [startYear, startMonth, startDay] = isoDate.split('-').map(Number);
  const [endYear, endMonth, endDay] = today.split('-').map(Number);
  let months = (endYear - startYear) * 12 + (endMonth - startMonth);
  if (endDay < startDay) months -= 1;
  return Math.max(0, months);
}

function computeWindowExpiration(openedDate: string, spec: RollingWindowSpec): string {
  if (spec.windowDays !== undefined) {
    return addCalendarDays(openedDate, spec.windowDays);
  }
  return addCalendarMonths(openedDate, spec.windowMonths ?? 0);
}

/**
 * Evaluates a single rolling-window rule (e.g. 5/24, 2/90, 1/6).
 *
 * A card opened on `openedDate <= today` is inside the window iff its expiration date
 * (`openedDate + window`) is strictly greater than `today`.
 * On `today === nextEligibleDate`, enough cards have dropped off that `count < limit`.
 */
export function evaluateRollingWindow(
  qualifyingCards: UserCard[],
  spec: RollingWindowSpec,
  today: string,
): RollingWindowResult {
  const expirations: string[] = [];
  let missingDateCount = 0;

  for (const card of qualifyingCards) {
    if (!isValidCalendarDate(card.openedDate)) {
      missingDateCount++;
      continue;
    }
    if (card.openedDate > today) continue;
    const expiresOn = computeWindowExpiration(card.openedDate, spec);
    if (expiresOn > today) {
      expirations.push(expiresOn);
    }
  }

  expirations.sort();
  const count = expirations.length;
  const blocked = count >= spec.limit;

  // Need (count - limit + 1) cards to drop off -> index (count - limit) in ascending order.
  // If any qualifying card is missing a valid opening date, omit an exact date rather than
  // showing a potentially inaccurate one.
  const nextEligibleDate = blocked && missingDateCount === 0
    ? expirations[count - spec.limit]
    : undefined;

  return {
    count,
    limit: spec.limit,
    blocked,
    nextEligibleDate,
    missingDateCount,
    label: spec.label,
    windowMonths: spec.windowMonths,
    windowDays: spec.windowDays,
  };
}

/**
 * Evaluates a multi-window rolling rule (e.g. Bank of America 2/3/4).
 * When multiple sub-windows are blocking simultaneously, the binding next-eligible
 * date is the latest (maximum) expiration date across all blocking sub-windows.
 */
export function evaluateMultiWindowRule(
  qualifyingCards: UserCard[],
  windows: RollingWindowSpec[],
  today: string,
): MultiWindowResult {
  const windowResults = windows.map(spec => evaluateRollingWindow(qualifyingCards, spec, today));
  const blockingWindows = windowResults.filter(w => w.blocked);
  const blocked = blockingWindows.length > 0;
  const missingDateCount = windowResults.reduce((max, w) => Math.max(max, w.missingDateCount), 0);

  let nextEligibleDate: string | undefined;
  if (blocked && missingDateCount === 0) {
    for (const w of blockingWindows) {
      if (w.nextEligibleDate && (!nextEligibleDate || w.nextEligibleDate > nextEligibleDate)) {
        nextEligibleDate = w.nextEligibleDate;
      }
    }
  }

  return {
    blocked,
    nextEligibleDate,
    missingDateCount,
    blockingWindows,
    windowResults,
  };
}

/**
 * Evaluates a closure-based lookback rule (e.g. Bank of America Atmos Ascent 24-month
 * or Bank of America Business 24-month previous-cardholder lookback).
 */
export function evaluateHeldLookback(
  matchingCards: UserCard[],
  cooldownMonths: number,
  today: string,
): {
  history: UserCard[];
  currentlyHeld: boolean;
  missingClosureDate: boolean;
  reviewOn?: string;
} {
  const history: UserCard[] = [];
  let currentlyHeld = false;
  let missingClosureDate = false;
  let reviewOn: string | undefined;

  for (const card of matchingCards) {
    if (isValidCalendarDate(card.openedDate) && card.openedDate > today) continue;
    const validClosed = card.closedDate && isValidCalendarDate(card.closedDate)
      && (!isValidCalendarDate(card.openedDate) || card.closedDate >= card.openedDate)
      && card.closedDate <= today
      ? card.closedDate
      : undefined;

    if (card.status === 'active') {
      currentlyHeld = true;
    } else if (!validClosed) {
      missingClosureDate = true;
    } else {
      const anniversary = addCalendarMonths(validClosed, cooldownMonths);
      if (anniversary <= today) continue;
      if (!reviewOn || anniversary > reviewOn) reviewOn = anniversary;
    }
    history.push(card);
  }

  return { history, currentlyHeld, missingClosureDate, reviewOn };
}

/** Evaluates Chase 5/24 across all personal cards opened in the last 24 months. */
export function evaluateChase524(cards: UserCard[], today: string): RollingWindowResult {
  const personalCards = cards.filter(card => {
    if (card.status === 'product-changed') return false;
    const template = getTemplate(card.cardTemplateId);
    return template ? !template.isBusinessCard : true;
  });
  return evaluateRollingWindow(personalCards, { limit: 5, windowMonths: 24, label: '5/24' }, today);
}

const BOA_2_3_4_WINDOWS: RollingWindowSpec[] = [
  { limit: 2, windowMonths: 2, label: '2/2' },
  { limit: 3, windowMonths: 12, label: '3/12' },
  { limit: 4, windowMonths: 24, label: '4/24' },
];

/** Evaluates any churning rule from `churningRules` and computes its next-eligible date or fallback. */
export function evaluateChurningRule(
  rule: ChurningRule,
  cards: UserCard[],
  today: string,
  signupBonuses: SignupBonus[] = [],
): RuleEligibility {
  switch (rule.id) {
    case 'chase-5-24': {
      const res = evaluateChase524(cards, today);
      if (res.blocked) {
        return {
          ruleId: rule.id,
          status: 'restricted',
          nextEligibleDate: res.nextEligibleDate,
          currentCount: res.count,
          limit: res.limit,
          blocksIssuerApplications: true,
          badgeText: `Over 5/24 (${res.count}/5)`,
          eligibilityNote: res.nextEligibleDate
            ? `Next eligible: ${formatDateLabel(res.nextEligibleDate)}`
            : 'Add missing opening dates to calculate next eligible date.',
        };
      }
      if (res.missingDateCount > 0 && res.count + res.missingDateCount >= res.limit) {
        return {
          ruleId: rule.id,
          status: 'advisory',
          currentCount: res.count,
          limit: res.limit,
          blocksIssuerApplications: true,
          badgeText: 'Opening dates needed',
          eligibilityNote: 'Add missing opening dates to confirm 5/24 eligibility.',
        };
      }
      return {
        ruleId: rule.id,
        status: 'eligible',
        currentCount: res.count,
        limit: res.limit,
      };
    }

    case 'chase-sapphire-lifetime': {
      const affected = rule.affectedCards ?? [];
      const heldIds = new Set(
        cards
          .filter(c => affected.includes(c.cardTemplateId))
          .map(c => c.cardTemplateId),
      );
      if (heldIds.size === 0) {
        return { ruleId: rule.id, status: 'eligible' };
      }
      const heldNames = [...heldIds].map(id => getTemplate(id)?.name ?? id);
      const remainingNames = affected
        .filter(id => !heldIds.has(id))
        .map(id => getTemplate(id)?.name ?? id);

      if (remainingNames.length === 0) {
        return {
          ruleId: rule.id,
          status: 'restricted',
          badgeText: 'Lifetime limit reached',
          eligibilityNote: 'Once-per-lifetime bonus used on all Sapphire cards — no calendar reset date.',
        };
      }
      return {
        ruleId: rule.id,
        status: 'advisory',
        badgeText: 'Partial lifetime history',
        eligibilityNote: `Once-per-lifetime bonus used for ${heldNames.join(', ')} (no reset date). Still eligible for ${remainingNames.join(', ')}.`,
      };
    }

    case 'chase-united-family':
    case 'chase-marriott-family': {
      const affected = rule.affectedCards ?? [];
      const hasHistory = cards.some(c => affected.includes(c.cardTemplateId));
      if (!hasHistory) return { ruleId: rule.id, status: 'eligible' };
      const familyLabel = rule.id === 'chase-united-family' ? 'United' : 'Marriott Bonvoy';
      return {
        ruleId: rule.id,
        status: 'advisory',
        badgeText: 'Prior family history',
        eligibilityNote: `Prior ${familyLabel} family history — no fixed reset date; check current offer terms.`,
      };
    }

    case 'amex-lifetime': {
      const hasAmex = cards.some(c => getTemplate(c.cardTemplateId)?.issuer === 'Amex');
      if (!hasAmex) return { ruleId: rule.id, status: 'eligible' };
      return {
        ruleId: rule.id,
        status: 'advisory',
        badgeText: 'Once per lifetime',
        eligibilityNote: 'Once per lifetime per Amex product — no guaranteed reset date (watch for NLL offers).',
      };
    }

    case 'amex-1-5': {
      const activeAmexCount = cards.filter(
        c => c.status === 'active' && getTemplate(c.cardTemplateId)?.issuer === 'Amex',
      ).length;
      if (activeAmexCount >= 5) {
        const toClose = activeAmexCount - 4;
        return {
          ruleId: rule.id,
          status: 'restricted',
          currentCount: activeAmexCount,
          limit: 5,
          blocksIssuerApplications: true,
          badgeText: `${activeAmexCount}/5 active cards`,
          eligibilityNote: `Close ${toClose} Amex card${toClose === 1 ? '' : 's'} to become eligible (no calendar reset date).`,
        };
      }
      return {
        ruleId: rule.id,
        status: 'eligible',
        currentCount: activeAmexCount,
        limit: 5,
      };
    }

    case 'amex-2-90': {
      const amexCards = cards.filter(
        c => c.status !== 'product-changed' && getTemplate(c.cardTemplateId)?.issuer === 'Amex',
      );
      const res = evaluateRollingWindow(amexCards, { limit: 2, windowDays: 90, label: '2/90' }, today);
      if (res.blocked) {
        return {
          ruleId: rule.id,
          status: 'restricted',
          nextEligibleDate: res.nextEligibleDate,
          currentCount: res.count,
          limit: res.limit,
          blocksIssuerApplications: true,
          badgeText: `Over 2/90 (${res.count}/2)`,
          eligibilityNote: res.nextEligibleDate
            ? `Next eligible: ${formatDateLabel(res.nextEligibleDate)}`
            : 'Add missing Amex opening dates to calculate next eligible date.',
        };
      }
      if (res.missingDateCount > 0 && res.count + res.missingDateCount >= res.limit) {
        return {
          ruleId: rule.id,
          status: 'advisory',
          currentCount: res.count,
          limit: res.limit,
          blocksIssuerApplications: true,
          badgeText: 'Opening dates needed',
          eligibilityNote: 'Add missing Amex opening dates to confirm 2/90 eligibility.',
        };
      }
      return {
        ruleId: rule.id,
        status: 'eligible',
        currentCount: res.count,
        limit: res.limit,
      };
    }

    case 'capital-one-1-6': {
      const capOneCards = cards.filter(
        c => c.status !== 'product-changed' && getTemplate(c.cardTemplateId)?.issuer === 'Capital One',
      );
      const res = evaluateRollingWindow(capOneCards, { limit: 1, windowMonths: 6, label: '1/6' }, today);
      if (res.blocked) {
        return {
          ruleId: rule.id,
          status: 'restricted',
          nextEligibleDate: res.nextEligibleDate,
          currentCount: res.count,
          limit: res.limit,
          blocksIssuerApplications: true,
          badgeText: '1/6 cooldown',
          eligibilityNote: res.nextEligibleDate
            ? `Next eligible: ${formatDateLabel(res.nextEligibleDate)}`
            : 'Add missing Capital One opening dates to calculate next eligible date.',
        };
      }
      if (res.missingDateCount > 0) {
        return {
          ruleId: rule.id,
          status: 'advisory',
          currentCount: res.count,
          limit: res.limit,
          blocksIssuerApplications: true,
          badgeText: 'Opening dates needed',
          eligibilityNote: 'Add missing Capital One opening dates to confirm 1/6 eligibility.',
        };
      }
      return {
        ruleId: rule.id,
        status: 'eligible',
        currentCount: res.count,
        limit: res.limit,
      };
    }

    case 'capital-one-48': {
      const affected = rule.affectedCards ?? [];
      const cooldown = rule.cooldownMonths ?? 48;
      // Only consider products with an actually earned welcome bonus; opening a card
      // without earning its bonus does not trigger the 48-month bonus receipt rule.
      const earnedBonuses = signupBonuses.filter(
        b => b.completed && affected.includes(b.cardTemplateId),
      );
      if (earnedBonuses.length === 0) {
        return { ruleId: rule.id, status: 'eligible' };
      }

      // SignupBonus.completedDate tracks spend completion rather than the exact issuer
      // bonus posting/receipt date, so surface a qualified advisory rather than asserting
      // a definitive next-eligible date.
      const productNotes: string[] = [];
      for (const productId of affected) {
        const bonusesForProduct = earnedBonuses.filter(b => b.cardTemplateId === productId);
        if (bonusesForProduct.length === 0) continue;

        const productName = getTemplate(productId)?.name ?? productId;
        let latestCompleted: string | undefined;
        let hasUnknownDate = false;

        for (const bonus of bonusesForProduct) {
          if (isValidCalendarDate(bonus.completedDate) && bonus.completedDate <= today) {
            if (!latestCompleted || bonus.completedDate > latestCompleted) {
              latestCompleted = bonus.completedDate;
            }
          } else {
            hasUnknownDate = true;
          }
        }

        if (latestCompleted) {
          const earliestFromSpend = addCalendarMonths(latestCompleted, cooldown);
          if (earliestFromSpend > today) {
            productNotes.push(
              `${productName} bonus spend completed ${formatDateLabel(latestCompleted)} — 48-month clock runs from bonus receipt date (earliest ~${formatDateLabel(earliestFromSpend)}; verify posting date)`,
            );
          } else if (hasUnknownDate) {
            productNotes.push(
              `${productName} welcome bonus earned — verify exact bonus receipt date for 48-month eligibility`,
            );
          }
        } else if (hasUnknownDate) {
          productNotes.push(
            `${productName} welcome bonus earned — 48-month clock runs from bonus receipt date (exact date not tracked)`,
          );
        }
      }

      if (productNotes.length === 0) {
        return { ruleId: rule.id, status: 'eligible' };
      }

      return {
        ruleId: rule.id,
        status: 'advisory',
        badgeText: 'Bonus receipt date needed',
        eligibilityNote: `${productNotes.join('. ')}.`,
      };
    }

    case 'citi-48': {
      const citiCards = cards.filter(c => getTemplate(c.cardTemplateId)?.issuer === 'Citi');
      const hasStrataPremier = citiCards.some(c => c.cardTemplateId === 'citi-strata-premier');

      // Only track non-Strata-Premier products with an earned welcome bonus, and keep
      // the rule informational because Citi's 48-month scope varies by product/family and
      // runs from bonus receipt date (which is not tracked separately from spend completion).
      const earnedOtherProductIds = [
        ...new Set(
          signupBonuses
            .filter(b => {
              if (!b.completed) return false;
              const template = getTemplate(b.cardTemplateId);
              return template?.issuer === 'Citi' && b.cardTemplateId !== 'citi-strata-premier';
            })
            .map(b => b.cardTemplateId),
        ),
      ];

      if (!hasStrataPremier && earnedOtherProductIds.length === 0) {
        return { ruleId: rule.id, status: 'eligible' };
      }

      const earnedProductNames = earnedOtherProductIds.map(id => getTemplate(id)?.name ?? id);

      if (hasStrataPremier && earnedProductNames.length > 0) {
        return {
          ruleId: rule.id,
          status: 'restricted',
          badgeText: 'Strata Premier restricted',
          eligibilityNote: `Citi Strata Premier new-account bonus is unavailable for current or previous holders (no reset date). Earned bonus history on ${earnedProductNames.join(', ')} — 48-month eligibility varies by product/family and bonus receipt date.`,
        };
      }

      if (hasStrataPremier) {
        return {
          ruleId: rule.id,
          status: 'restricted',
          badgeText: 'Strata Premier restricted',
          eligibilityNote: 'Citi Strata Premier new-account bonus is unavailable for current or previous holders (no calendar reset date).',
        };
      }

      return {
        ruleId: rule.id,
        status: 'advisory',
        badgeText: 'Product-specific 48mo rule',
        eligibilityNote: `Earned bonus on ${earnedProductNames.join(', ')} — 48-month eligibility depends on product/family offer terms and actual bonus receipt date (exact date not tracked).`,
      };
    }

    case 'bilt-card-2-lifetime': {
      const affected = rule.affectedCards ?? [];
      const hasHistory = cards.some(c => affected.includes(c.cardTemplateId));
      if (!hasHistory) return { ruleId: rule.id, status: 'eligible' };
      return {
        ruleId: rule.id,
        status: 'restricted',
        badgeText: 'Lifetime limit reached',
        eligibilityNote: 'Once per lifetime across Bilt Card 2.0 family — no calendar reset date.',
      };
    }

    case 'usbank-skypass-family': {
      const affected = rule.affectedCards ?? [];
      const hasHistory = cards.some(c => affected.includes(c.cardTemplateId));
      if (!hasHistory) return { ruleId: rule.id, status: 'eligible' };
      return {
        ruleId: rule.id,
        status: 'restricted',
        badgeText: 'Prior SKYPASS history',
        eligibilityNote: 'Prior SKYPASS family history — no automatic reset date; check issuer terms.',
      };
    }

    case 'boa-atmos-ascent-history': {
      const [cardId] = rule.affectedCards ?? [];
      const matching = cardId ? cards.filter(c => c.cardTemplateId === cardId) : [];
      const res = evaluateHeldLookback(matching, rule.cooldownMonths ?? 24, today);
      if (res.history.length === 0) {
        return {
          ruleId: rule.id,
          status: 'eligible',
          badgeText: 'No Ascent hold in the lookback',
        };
      }
      if (res.currentlyHeld) {
        return {
          ruleId: rule.id,
          status: 'restricted',
          badgeText: 'Ascent currently held',
          eligibilityNote: 'Close Ascent card to start the 24-month lookback (no calendar date yet).',
        };
      }
      if (res.missingClosureDate) {
        return {
          ruleId: rule.id,
          status: 'restricted',
          badgeText: 'Ascent closure date needed',
          eligibilityNote: 'Add closure date to calculate when the 24-month lookback ends.',
        };
      }
      return {
        ruleId: rule.id,
        status: 'restricted',
        nextEligibleDate: res.reviewOn,
        badgeText: res.reviewOn ? `Ascent lookback ends ${formatDateLabel(res.reviewOn)}` : 'Restricted',
        eligibilityNote: res.reviewOn ? `Next eligible: ${formatDateLabel(res.reviewOn)}` : undefined,
      };
    }

    case 'boa-atmos-summit-offer': {
      const affected = rule.affectedCards ?? [];
      const hasHistory = cards.some(c => affected.includes(c.cardTemplateId));
      if (!hasHistory) return { ruleId: rule.id, status: 'eligible' };
      return {
        ruleId: rule.id,
        status: 'advisory',
        badgeText: 'Prior Summit history',
        eligibilityNote: 'One-time welcome offer — no calendar reset date; check current offer terms.',
      };
    }

    case 'boa-atmos-business-offer': {
      const boaBusinessCards = cards.filter(c => {
        const template = getTemplate(c.cardTemplateId);
        return template?.issuer === 'Bank of America' && Boolean(template.isBusinessCard);
      });
      const res = evaluateHeldLookback(boaBusinessCards, 24, today);
      if (res.history.length === 0) {
        return { ruleId: rule.id, status: 'eligible' };
      }
      if (res.currentlyHeld) {
        return {
          ruleId: rule.id,
          status: 'advisory',
          badgeText: 'BoA business card held (verify entity)',
          eligibilityNote: 'If for the same business entity, close the existing Bank of America business card to start the 24-month lookback (entity not tracked).',
        };
      }
      if (res.missingClosureDate) {
        return {
          ruleId: rule.id,
          status: 'advisory',
          badgeText: 'Business closure date needed',
          eligibilityNote: 'If for the same business entity, add the closure date on your closed Bank of America business card to estimate the 24-month lookback.',
        };
      }
      return {
        ruleId: rule.id,
        status: 'advisory',
        nextEligibleDate: res.reviewOn,
        badgeText: '24-month lookback (if same entity)',
        eligibilityNote: res.reviewOn
          ? `If same business entity, next eligible: ${formatDateLabel(res.reviewOn)} (entity not tracked).`
          : undefined,
      };
    }

    case 'boa-reported-2-3-4': {
      const boaPersonalCards = cards.filter(c => {
        if (c.status === 'product-changed') return false;
        const template = getTemplate(c.cardTemplateId);
        return template?.issuer === 'Bank of America' && !template.isBusinessCard;
      });
      const res = evaluateMultiWindowRule(boaPersonalCards, BOA_2_3_4_WINDOWS, today);
      if (res.blocked) {
        const blockingSummary = res.blockingWindows
          .map(w => `${w.count}/${w.limit} in ${w.windowMonths}mo`)
          .join(', ');
        return {
          ruleId: rule.id,
          status: 'restricted',
          nextEligibleDate: res.nextEligibleDate,
          blocksIssuerApplications: true,
          badgeText: `Over 2/3/4 (${blockingSummary})`,
          eligibilityNote: res.nextEligibleDate
            ? `Next eligible: ${formatDateLabel(res.nextEligibleDate)}`
            : 'Add missing Bank of America opening dates to calculate next eligible date.',
        };
      }
      if (res.missingDateCount > 0 && res.windowResults.some(w => w.count + res.missingDateCount >= w.limit)) {
        return {
          ruleId: rule.id,
          status: 'advisory',
          blocksIssuerApplications: true,
          badgeText: 'Opening dates needed',
          eligibilityNote: 'Add missing Bank of America opening dates to verify 2/3/4 eligibility.',
        };
      }
      return { ruleId: rule.id, status: 'eligible' };
    }

    default:
      return { ruleId: rule.id, status: 'eligible' };
  }
}

/**
 * Computes an issuer-level summary across all rules for that issuer.
 * - Combines blocking application rules by taking the latest next-eligible date when
 *   all blocking rules have computable dates, or surfacing a fallback note if any
 *   blocking rule is non-time-based or missing date metadata.
 * - Returns `status: 'unknown'` when missing opening dates could push an application
 *   limit over its threshold, preventing a false-positive green "Eligible" badge.
 */
export function summarizeIssuerEligibility(
  issuer: string,
  ruleResults: RuleEligibility[],
): IssuerEligibilitySummary {
  if (issuer === 'U.S. Bank') {
    const skypass = ruleResults.find(r => r.ruleId === 'usbank-skypass-family');
    if (skypass?.status === 'restricted') {
      return {
        status: 'restricted',
        eligible: false,
        badgeText: 'SKYPASS bonus ineligible',
        fallbackNote: skypass.eligibilityNote,
      };
    }
    return { status: 'eligible', eligible: true, badgeText: 'Eligible' };
  }

  const blocking = ruleResults.filter(r => r.status === 'restricted' && r.blocksIssuerApplications);
  if (blocking.length > 0) {
    const nonDateBlocker = blocking.find(r => !r.nextEligibleDate);
    if (nonDateBlocker) {
      return {
        status: 'restricted',
        eligible: false,
        badgeText: issuer === 'Bank of America' ? 'Over reported 2/3/4' : 'Restricted',
        fallbackNote: nonDateBlocker.eligibilityNote,
      };
    }

    let latestDate: string | undefined;
    for (const r of blocking) {
      if (r.nextEligibleDate && (!latestDate || r.nextEligibleDate > latestDate)) {
        latestDate = r.nextEligibleDate;
      }
    }

    return {
      status: 'restricted',
      eligible: false,
      badgeText: issuer === 'Capital One'
        ? '1/6 cooldown'
        : issuer === 'Bank of America'
          ? 'Over reported 2/3/4'
          : 'Restricted',
      nextEligibleDate: latestDate,
    };
  }

  const unknownBlockers = ruleResults.filter(r => r.status === 'advisory' && r.blocksIssuerApplications);
  if (unknownBlockers.length > 0) {
    return {
      status: 'unknown',
      eligible: false,
      badgeText: issuer === 'Bank of America' ? '2/3/4 dates needed' : 'Dates needed',
      fallbackNote: unknownBlockers[0].eligibilityNote,
    };
  }

  return {
    status: 'eligible',
    eligible: true,
    badgeText: issuer === 'Bank of America' ? 'Under reported 2/3/4' : 'Eligible',
  };
}
