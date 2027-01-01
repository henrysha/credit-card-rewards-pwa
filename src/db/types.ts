// ============================================================
// Credit Card Rewards PWA — Core Types
// ============================================================

import type { CardFamilyId } from './card-families';

/** Renewal period for a perk credit */
export type RenewalPeriod =
  | 'monthly'
  | 'quarterly'
  | 'semi-annual'
  | 'annual'
  | 'every-4-years'
  | 'one-time'
  | 'ongoing';

/** Card network / issuer */
export type CardIssuer = 'Chase' | 'Amex' | 'Capital One' | 'Citi' | 'Goldman Sachs' | 'Robinhood' | 'U.S. Bank' | 'Bilt' | 'Bank of America';

/** Category of perk */
export type PerkCategory =
  | 'travel-credit'
  | 'hotel-credit'
  | 'dining-credit'
  | 'entertainment-credit'
  | 'shopping-credit'
  | 'rideshare-credit'
  | 'delivery-credit'
  | 'wellness-credit'
  | 'streaming-credit'
  | 'lounge-access'
  | 'elite-status'
  | 'insurance'
  | 'membership'
  | 'companion-certificate'
  | 'global-entry-tsa'
  | 'other';

// ---- Card Template (seed data) ----

export interface QuarterlyRewards {
  start: string;
  end: string;
  activationDeadline: string;
  categories: string[];
  categoryMultipliers?: Record<string, number>;
  source: string;
}

/** Cap reset period for earning rate spending quotas */
export type CapPeriod = 'quarterly' | 'monthly' | 'annual';

/** How a capped earning pool resets between periods */
export type CapResetBasis = 'calendar' | 'anniversary' | 'manual';

/** Selectable 3x bonus category for Bilt Obsidian */
export type BiltObsidianBonusCategory = 'dining' | 'grocery';

export interface EarningRate {
  category: string;
  multiplier: number;
  quarterlySchedule?: QuarterlyRewards[];
  /** Exact recommendation category for a scoped quarterly offer. */
  recommendationCategory?: string;
  limit?: string; // e.g. "$25K/yr", "first $500/cycle"
  /** Structured earning-cap metadata for quota tracking & fallback. */
  capAmount?: number;
  capPeriod?: CapPeriod;
  capGroup?: string;
  capLabel?: string;
  capResetBasis?: CapResetBasis;
  capResetLabel?: string;
  /** Optional selectable bonus category group (e.g. Bilt Obsidian Dining vs Grocery). */
  bonusChoiceGroup?: BiltObsidianBonusCategory;
}

export interface PerkTemplate {
  id: string;
  name: string;
  description: string;
  details?: string;
  usageLink?: string;
  category: PerkCategory;
  annualValue: number;      // total annual dollar value
  renewalPeriod: RenewalPeriod;
  periodValue?: number;     // value per period (e.g. $10/mo)
  expirationDate?: string;  // ISO date if the perk expires (e.g. "2027-12-31")
  requiresEnrollment?: boolean;
  /**
   * True when the issuer no longer offers this perk to new applicants.
   * Existing cardholders keep the perk until their own entitlement ends
   * (see getRetiredPerkEntitlementEnd); it is never granted to newly
   * added or product-changed cards and never shown as a current offer.
   */
  retired?: boolean;
  /**
   * Year a refreshed benefit takes effect: accounts opened on/after Jan 1 of
   * this year get it immediately; earlier accounts get it at their first card
   * anniversary on/after Jan 1 of this year (unless they made a legacy
   * election, see UserCard.legacyElection).
   */
  transitionYear?: number;
  /**
   * Legacy benefit replaced in this year: kept for accounts opened before
   * Jan 1 of this year until their first card anniversary on/after Jan 1 of
   * this year, or indefinitely with a legacy election. Pair with
   * `retired: true` to hide it from the catalog for new applicants.
   */
  legacyTransitionYear?: number;
  /** Annual credit awarded on the card anniversary, not the calendar year. */
  anniversaryAnnual?: boolean;
}

/** A second tier or companion benefit awarded with a sign-up offer. */
export interface SignupBonusAdditional {
  points: number;
  spend: number;
  description: string;
  /** Optional unit for non-point/mile components such as Free Night Awards. */
  unit?: string;
}

export interface CardTemplate {
  id: string;
  name: string;
  issuer: CardIssuer;
  /** Shared issuer family identifier used for bonus eligibility/history. */
  familyId?: CardFamilyId;
  productChangeEligible?: boolean;
  annualFee: number;
  /** Eligibility or account requirements that are not card perks. */
  requirements?: string[];
  firstYearFeeWaived?: boolean;
  color: string;            // brand hex color
  signupBonus: {
    points: number;
    spend: number;
    unit: string;           // "points", "miles", "cash back"
    additionalBonus?: SignupBonusAdditional;
    termsUrl?: string;      // Official terms for this specific catalog offer
  } & (
    | { timeMonths: number; timeDays?: never }
    | { timeDays: number; timeMonths?: never }
  );
  earningRates: EarningRate[];
  perks: PerkTemplate[];
  isBusinessCard?: boolean;
}

export interface ChurningRule {
  id: string;
  issuer: CardIssuer;
  ruleName: string;
  description: string;
  cooldownMonths?: number;
  affectedCards?: string[]; // card template IDs
  historyCheck?: 'same-card-held';
  sourceUrl?: string;
}

// ---- User Data (stored in IndexedDB) ----

export interface UserCard {
  id?: number;
  cardTemplateId: string;
  nickname?: string;
  lastFourDigits?: string;
  openedDate: string;       // ISO date
  annualFeeDate: string;    // ISO date for next annual fee
  annualFeeAnchorDate?: string; // Original anniversary, retained through leap-day clamping
  /** Issuer legacy-benefit election (e.g. Bilt Legacy Election): keep pre-refresh benefits instead of transitioning. */
  legacyElection?: boolean;
  status: 'active' | 'closed' | 'product-changed';
  closedDate?: string;
  notes?: string;
  /** User-selected 3x bonus category for cards like Bilt Obsidian ('dining' | 'grocery'). */
  selectedBonusCategory?: BiltObsidianBonusCategory;
}

export interface SignupBonus {
  id?: number;
  cardId: number;           // FK to UserCard.id
  cardTemplateId: string;
  targetSpend: number;
  currentSpend: number;
  deadline: string;         // ISO date
  bonusPoints: number;
  bonusUnit: string;
  completed: boolean;
  completedDate?: string;
  /** Persisted copy of the template's second-tier/companion welcome benefit. */
  additionalBonus?: SignupBonusAdditional;
}

export interface UserPerk {
  id?: number;
  cardId: number;           // FK to UserCard.id
  perkTemplateId: string;
  perkName: string;
  category: PerkCategory;
  used: boolean;
  usedDate?: string;
  active?: boolean;
  currentPeriodStart: string; // ISO date
  currentPeriodEnd: string;   // ISO date
  renewalPeriod: RenewalPeriod;
  annualValue: number;
  periodValue?: number;
}

export interface QuarterlyReward {
  id?: number;
  cardId: number;           // FK to UserCard.id
  category: string;         // e.g. "Gas", "Amazon.com"
  multiplier: number;       // default 5
  limit?: string;           // e.g. "Up to $1,500/quarter"
  capAmount?: number;       // structured cap in dollars (parsed from limit or user-entered)
  capGroup?: string;        // shared cap pool identifier (e.g. "rotating-quarterly")
  quarter: number;          // 1, 2, 3, or 4
  year: number;             // e.g. 2026
  status: 'active' | 'queued' | 'expired';
  startDate: string;        // ISO date (YYYY-MM-DD)
  endDate: string;          // ISO date (YYYY-MM-DD)
  notes?: string;
}

export interface SpendingQuota {
  id?: number;
  cardId: number;           // FK to UserCard.id
  capGroup: string;
  capPeriod: CapPeriod;
  periodKey: string;        // 'YYYY-Q#' | 'YYYY-MM' | 'YYYY'
  capAmount: number;
  spentAmount: number;
  updatedAt: string;        // ISO timestamp
}
