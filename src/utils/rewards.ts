import { resolveEarningRates } from '../db/quarterly-rewards';
import type {
  BiltObsidianBonusCategory,
  CapPeriod,
  CapResetBasis,
  CardTemplate,
  EarningRate,
  QuarterlyReward,
  SpendingQuota,
} from '../db/types';
import {
  filterRatesForCardInstance,
  formatCardInstanceLabel,
  formatPeriodLabel,
  getPeriodKey,
  isQuotaFull,
  manualQuarterlyRewardsToRates,
  sanitizeSpentAmount,
} from './spending-quotas';

export interface BestCardQuotaInfo {
  cardId: number;
  capGroup: string;
  capLabel: string;
  capPeriod: CapPeriod;
  capResetBasis: CapResetBasis;
  periodKey: string;
  periodLabel: string;
  capAmount: number;
  spentAmount: number;
}

export interface CappedBypassInfo {
  cardName: string;
  userCardId?: number;
  multiplier: number;
  capLabel: string;
  capAmount: number;
}

export interface BestCardResult {
  category: string;
  cardName: string;
  issuer: string;
  multiplier: number;
  limit?: string;
  cardTemplateId: string;
  userCardId?: number;
  nickname?: string;
  lastFourDigits?: string;
  quota?: BestCardQuotaInfo;
  cappedBypass?: CappedBypassInfo;
  subCategories?: BestCardResult[];
}

export interface CardRewardInput {
  template: CardTemplate;
  userCardId?: number;
  nickname?: string;
  lastFourDigits?: string;
  openedDate?: string;
  selectedBonusCategory?: BiltObsidianBonusCategory;
  activeQuarterlyRewards?: QuarterlyReward[];
  spendingQuotas?: SpendingQuota[];
}

export const STANDARD_CATEGORIES = [
  'Dining',
  'Groceries',
  'Online Groceries',
  'Online Shopping',
  'Travel Portal',
  'Flights',
  'Hotels',
  'Rental Cars',
  'Transit & Rideshare',
  'Gas',
  'Streaming',
  'Drugstores',
  'Everything Else'
];

interface VendorMap {
  broad: string;
  vendor: string;
  keywords: string[];
  noInherit?: boolean;
}

const VENDOR_RULES: VendorMap[] = [
  { broad: 'Dining', vendor: 'Panera', keywords: ['panera'] },
  { broad: 'Dining', vendor: 'Uber Eats', keywords: ['uber eats'] },
  { broad: 'Groceries', vendor: 'Whole Foods', keywords: ['whole foods'] },
  { broad: 'Groceries', vendor: 'Amazon Fresh', keywords: ['amazon fresh'] },
  { broad: 'Groceries', vendor: 'Wholesale Clubs', keywords: ['wholesale', 'costco', "sam's club", "bj's"], noInherit: true },
  { broad: 'Online Shopping', vendor: 'Amazon.com', keywords: ['amazon.com'] },
  { broad: 'Online Shopping', vendor: 'Apple', keywords: ['apple'] },
  { broad: 'Online Shopping', vendor: 'Nike', keywords: ['nike'] },
  { broad: 'Online Shopping', vendor: 'Ace Hardware', keywords: ['ace hardware'] },
  { broad: 'Online Shopping', vendor: 'Target', keywords: ['target'] },
  { broad: 'Online Shopping', vendor: 'PayPal', keywords: ['paypal'] },
  { broad: 'Gas', vendor: 'Exxon', keywords: ['exxon'] },
  { broad: 'Streaming', vendor: 'Live Entertainment', keywords: ['live entertainment'], noInherit: true },
  { broad: 'Transit & Rideshare', vendor: 'Lyft', keywords: ['lyft'] },
  { broad: 'Drugstores', vendor: 'Walgreens', keywords: ['walgreens'] },
];

export interface ParsedCategories {
  broad: string[];
  vendors: { broad: string, vendor: string }[];
}

export function normalizeCategory(category: string): ParsedCategories {
  const cat = category.toLowerCase();
  const broad: string[] = [];
  const vendors: { broad: string, vendor: string }[] = [];

  // DINING
  if (cat.includes('dining') || (cat.includes('restaurant') && !cat.includes('panera'))) {
    broad.push('Dining');
  }

  // GROCERIES
  if (cat.includes('online') && (cat.includes('grocer') || cat.includes('supermarket'))) {
    broad.push('Online Groceries');
  } else if ((cat.includes('supermarket') || cat.includes('grocer')) && !cat.includes('amazon fresh')) {
    broad.push('Groceries');
  }

  // TRAVEL
  const isPortal = cat.includes('portal') || cat.includes('chase travel') || cat.includes('amex travel') || cat.includes('cap one travel') || cat.includes('citi travel') || cat.includes('prepaid');
  const isDirect = cat.includes('direct');

  const isFlightCategory = cat.includes('flight') || cat.includes('airline') || cat.includes('air travel');
  if (isFlightCategory) {
    if (isPortal || (!isPortal && !isDirect)) broad.push('Travel Portal');
    if (isDirect || (!isPortal && !isDirect)) broad.push('Flights');
  }
  if (cat.includes('hotel')) {
    if (isPortal || (!isPortal && !isDirect)) broad.push('Travel Portal');
    if (isDirect || (!isPortal && !isDirect)) broad.push('Hotels');
  }
  if (cat.includes('rental car')) {
    if (isPortal || (!isPortal && !isDirect)) broad.push('Travel Portal');
    if (isDirect || (!isPortal && !isDirect)) broad.push('Rental Cars');
  }

  const hasTravelWord = /\btravel\b/.test(cat);
  // A booking channel such as "direct/Amex Travel" does not broaden a
  // flight-only bonus to hotels and rental cars. Expand only general travel rates.
  const hasSpecificTravelCategory = isFlightCategory || cat.includes('hotel') || cat.includes('rental car');
  if (!hasSpecificTravelCategory && (hasTravelWord || isPortal || isDirect)) {
    const pushPortal = isPortal || (!isPortal && !isDirect);
    const pushDirect = isDirect || (!isPortal && !isDirect);
    if (pushPortal && !broad.includes('Travel Portal')) broad.push('Travel Portal');
    if (pushDirect) {
      if (!broad.includes('Flights')) broad.push('Flights');
      if (!broad.includes('Hotels')) broad.push('Hotels');
      if (!broad.includes('Rental Cars')) broad.push('Rental Cars');
    }
  }

  if (cat.includes('transit') || cat.includes('rideshare') || cat.includes('local transit')) {
    broad.push('Transit & Rideshare');
  }

  if (cat.includes('gas') || cat.includes('ev charging')) {
    broad.push('Gas');
  }

  if ((cat.includes('streaming') || cat.includes('entertainment') || cat.includes('disney')) && !cat.includes('live entertainment')) {
    broad.push('Streaming');
  }

  if (cat.includes('drugstore') || cat.includes('cvs')) {
    broad.push('Drugstores');
  }

  if (cat.includes('online shopping') || cat.includes('online retail')) {
    broad.push('Online Shopping');
  }

  // VENDOR SPECIFIC
  VENDOR_RULES.forEach(rule => {
    if (rule.keywords.some(kw => cat.includes(kw))) {
      vendors.push({ broad: rule.broad, vendor: rule.vendor });
    }
  });

  if (cat.includes('uber') && !cat.includes('uber eats') && !vendors.some(v => v.vendor === 'Uber')) {
    vendors.push({ broad: 'Transit & Rideshare', vendor: 'Uber' });
  } else if (cat.match(/\buber\s*\//)) {
    vendors.push({ broad: 'Transit & Rideshare', vendor: 'Uber' });
  }

  const uniqueBroad = Array.from(new Set(broad));
  // Note: we intentionally do NOT fall back to 'Everything Else' here for unrecognized
  // specific-category rates (e.g. "Office Supplies / Internet / Cable / Phone").
  // The dedicated catch-all detection in getBestCardPerCategory handles "Everything Else"
  // explicitly for true catch-all rates like "All Other" or "Everything".

  return { broad: uniqueBroad, vendors };
}

interface ResolvedInstance {
  template: CardTemplate;
  displayName: string;
  userCardId?: number;
  nickname?: string;
  lastFourDigits?: string;
  openedDate?: string;
  rates: EarningRate[];
  quotaLookup: Map<string, number>;
}

interface CandidateEntry {
  result: BestCardResult;
  familyId?: string;
}

interface BypassEntry extends CappedBypassInfo {
  cardTemplateId: string;
  familyId?: string;
}

function isCardTemplate(input: CardTemplate | CardRewardInput): input is CardTemplate {
  return 'earningRates' in input;
}

function isCatchAllCategory(category: string): boolean {
  const lower = category.toLowerCase();
  return (
    lower.includes('all other') ||
    lower.includes('everything') ||
    lower.includes('all eligible') ||
    lower === 'all'
  );
}

class CategoryTracker {
  private maxMultiplier: number = -1;
  private topCandidates: CandidateEntry[] = [];
  private bypasses: BypassEntry[] = [];
  hasSpecificBonus: boolean = false;

  update(
    rate: EarningRate,
    instance: ResolvedInstance,
    quotaInfo?: BestCardQuotaInfo,
    isSpecific: boolean = false,
  ) {
    if (isSpecific) {
      this.hasSpecificBonus = true;
    }
    if (rate.multiplier < this.maxMultiplier) return;

    const candidate: CandidateEntry = {
      result: {
        category: '', // filled in later
        cardName: instance.displayName,
        issuer: instance.template.issuer,
        multiplier: rate.multiplier,
        limit: rate.limit,
        cardTemplateId: instance.template.id,
        ...(instance.userCardId !== undefined ? { userCardId: instance.userCardId } : {}),
        ...(instance.nickname ? { nickname: instance.nickname } : {}),
        ...(instance.lastFourDigits ? { lastFourDigits: instance.lastFourDigits } : {}),
        ...(quotaInfo ? { quota: quotaInfo } : {}),
      },
      familyId: instance.template.familyId,
    };

    if (rate.multiplier > this.maxMultiplier) {
      this.maxMultiplier = rate.multiplier;
      this.topCandidates = [candidate];
    } else {
      this.topCandidates.push(candidate);
    }
  }

  recordBypass(rate: EarningRate, instance: ResolvedInstance) {
    if (!rate.capAmount || rate.capAmount <= 0) return;
    this.bypasses.push({
      cardName: instance.displayName,
      ...(instance.userCardId !== undefined ? { userCardId: instance.userCardId } : {}),
      cardTemplateId: instance.template.id,
      familyId: instance.template.familyId,
      multiplier: rate.multiplier,
      capLabel: rate.capLabel || rate.category,
      capAmount: rate.capAmount,
    });
  }

  resolveBest(): { bestCard: BestCardResult | null; cappedBypass?: CappedBypassInfo } {
    if (this.topCandidates.length === 0) {
      return { bestCard: null };
    }

    let chosen = this.topCandidates[0];
    const relevantBypasses = this.bypasses.filter(b => b.multiplier >= this.maxMultiplier);

    // When a capped card is full and multiple uncapped cards tie for the top multiplier,
    // prefer another uncapped instance of the same template, then same card family,
    // before falling back to an unrelated equal-multiplier card.
    if (this.topCandidates.length > 1 && relevantBypasses.length > 0) {
      const bypassedTemplates = new Set(relevantBypasses.map(b => b.cardTemplateId));
      const bypassedFamilies = new Set(
        relevantBypasses.map(b => b.familyId).filter((f): f is string => Boolean(f)),
      );
      const sameTemplate = this.topCandidates.find(c => bypassedTemplates.has(c.result.cardTemplateId));
      if (sameTemplate) {
        chosen = sameTemplate;
      } else {
        const sameFamily = this.topCandidates.find(c => Boolean(c.familyId && bypassedFamilies.has(c.familyId)));
        if (sameFamily) chosen = sameFamily;
      }
    }

    const bestCard: BestCardResult = { ...chosen.result };

    // Pick the highest-multiplier bypass that actually beat or tied a different instance
    let bestBypass: BypassEntry | undefined;
    for (const b of this.bypasses) {
      const beatsWinner = b.multiplier > bestCard.multiplier;
      const tiesDifferentInstance =
        b.multiplier === bestCard.multiplier &&
        b.userCardId !== undefined &&
        b.userCardId !== bestCard.userCardId;
      if (!beatsWinner && !tiesDifferentInstance) continue;
      if (!bestBypass || b.multiplier > bestBypass.multiplier) {
        bestBypass = b;
      }
    }

    const cappedBypass: CappedBypassInfo | undefined = bestBypass
      ? {
          cardName: bestBypass.cardName,
          ...(bestBypass.userCardId !== undefined ? { userCardId: bestBypass.userCardId } : {}),
          multiplier: bestBypass.multiplier,
          capLabel: bestBypass.capLabel,
          capAmount: bestBypass.capAmount,
        }
      : undefined;

    return { bestCard, cappedBypass };
  }
}

export function getBestCardPerCategory(
  inputs: (CardTemplate | CardRewardInput)[],
  now = new Date(),
): BestCardResult[] {
  const normalizedInputs: CardRewardInput[] = inputs.map(item =>
    isCardTemplate(item) ? { template: item } : item
  );

  // Count duplicate templates to decide when to disambiguate card instance names
  const templateCounts = new Map<string, number>();
  for (const item of normalizedInputs) {
    templateCounts.set(item.template.id, (templateCounts.get(item.template.id) ?? 0) + 1);
  }

  const templateSeenIndex = new Map<string, number>();
  const instances: ResolvedInstance[] = normalizedInputs.map(item => {
    const count = templateCounts.get(item.template.id) ?? 1;
    const idx = (templateSeenIndex.get(item.template.id) ?? 0) + 1;
    templateSeenIndex.set(item.template.id, idx);

    const displayName = formatCardInstanceLabel(
      {
        cardName: item.template.name,
        nickname: item.nickname,
        lastFourDigits: item.lastFourDigits,
      },
      count > 1,
      idx,
    );

    const quotaLookup = new Map<string, number>();
    for (const q of item.spendingQuotas ?? []) {
      if (item.userCardId !== undefined && q.cardId !== item.userCardId) continue;
      quotaLookup.set(`${q.capGroup}::${q.periodKey}`, sanitizeSpentAmount(q.spentAmount));
    }

    const rates = filterRatesForCardInstance(
      [
        ...resolveEarningRates(item.template.earningRates, now),
        ...manualQuarterlyRewardsToRates(item.activeQuarterlyRewards ?? []),
      ],
      item.selectedBonusCategory,
    );

    return {
      template: item.template,
      displayName,
      userCardId: item.userCardId,
      nickname: item.nickname,
      lastFourDigits: item.lastFourDigits,
      openedDate: item.openedDate,
      rates,
      quotaLookup,
    };
  });

  const broadTrackers: Record<string, CategoryTracker> = {};
  STANDARD_CATEGORIES.forEach(c => { broadTrackers[c] = new CategoryTracker(); });

  const vendorTrackers: Record<string, Record<string, CategoryTracker>> = {};
  VENDOR_RULES.forEach(r => {
    if (!vendorTrackers[r.broad]) vendorTrackers[r.broad] = {};
    vendorTrackers[r.broad][r.vendor] = new CategoryTracker();
  });
  if (!vendorTrackers['Transit & Rideshare']) vendorTrackers['Transit & Rideshare'] = {};
  vendorTrackers['Transit & Rideshare']['Uber'] = new CategoryTracker();

  // Establish scoped categories before processing catch-all rates on any card.
  const categories = [...STANDARD_CATEGORIES];
  instances.forEach(inst => {
    inst.rates.forEach(rate => {
      if (rate.recommendationCategory && !broadTrackers[rate.recommendationCategory]) {
        categories.push(rate.recommendationCategory);
        broadTrackers[rate.recommendationCategory] = new CategoryTracker();
      }
    });
  });

  const evaluateRateQuota = (
    rate: EarningRate,
    instance: ResolvedInstance,
  ): { isFull: boolean; quotaInfo?: BestCardQuotaInfo } => {
    if (!rate.capAmount || rate.capAmount <= 0 || !rate.capPeriod || !rate.capGroup) {
      return { isFull: false };
    }
    const capResetBasis: CapResetBasis = rate.capResetBasis ?? 'calendar';
    const periodKey = getPeriodKey(rate.capPeriod, now, {
      capResetBasis,
      openedDate: instance.openedDate,
    });
    const spentAmount = instance.quotaLookup.get(`${rate.capGroup}::${periodKey}`) ?? 0;
    const isFull = isQuotaFull(spentAmount, rate.capAmount);
    const quotaInfo: BestCardQuotaInfo | undefined = instance.userCardId !== undefined
      ? {
          cardId: instance.userCardId,
          capGroup: rate.capGroup,
          capLabel: rate.capLabel || rate.category,
          capPeriod: rate.capPeriod,
          capResetBasis,
          periodKey,
          periodLabel: formatPeriodLabel(rate.capPeriod, periodKey, rate.capResetLabel),
          capAmount: rate.capAmount,
          spentAmount,
        }
      : undefined;
    return { isFull, quotaInfo };
  };

  const applyRateToTracker = (
    tracker: CategoryTracker,
    rate: EarningRate,
    instance: ResolvedInstance,
    isSpecific: boolean = false,
  ) => {
    const { isFull, quotaInfo } = evaluateRateQuota(rate, instance);
    if (isFull) {
      tracker.recordBypass(rate, instance);
      return;
    }
    tracker.update(rate, instance, quotaInfo, isSpecific);
  };

  instances.forEach(instance => {
    instance.rates.forEach(rate => {
      if (isCatchAllCategory(rate.category)) return;

      if (rate.recommendationCategory) {
        applyRateToTracker(broadTrackers[rate.recommendationCategory], rate, instance);
        return;
      }
      const parsed = normalizeCategory(rate.category);

      parsed.broad.forEach(b => {
        if (broadTrackers[b]) applyRateToTracker(broadTrackers[b], rate, instance);
        // Apply to vendors in this broad category that inherit broad rates
        if (vendorTrackers[b]) {
          Object.entries(vendorTrackers[b]).forEach(([vName, vt]) => {
            const rule = VENDOR_RULES.find(r => r.broad === b && r.vendor === vName);
            if (!rule?.noInherit) {
              applyRateToTracker(vt, rate, instance);
            }
          });
        }
      });

      parsed.vendors.forEach(v => {
        if (vendorTrackers[v.broad] && vendorTrackers[v.broad][v.vendor]) {
          applyRateToTracker(vendorTrackers[v.broad][v.vendor], rate, instance, true);
        }
      });

      if (rate.category.includes('Top Category')) {
        const potentialCats = ['Dining', 'Groceries', 'Flights', 'Hotels', 'Rental Cars', 'Transit & Rideshare', 'Gas', 'Streaming', 'Drugstores'];
        potentialCats.forEach(b => {
          if (broadTrackers[b]) applyRateToTracker(broadTrackers[b], rate, instance);
          if (vendorTrackers[b]) {
            Object.entries(vendorTrackers[b]).forEach(([vName, vt]) => {
              const rule = VENDOR_RULES.find(r => r.broad === b && r.vendor === vName);
              if (!rule?.noInherit) {
                applyRateToTracker(vt, rate, instance);
              }
            });
          }
        });
      }
    });

    // Apply ALL catch-all rates (e.g. capped 2x All eligible purchases + uncapped 1x All Other)
    const catchAllRates = instance.rates.filter(r => isCatchAllCategory(r.category));
    catchAllRates.forEach(catchAll => {
      applyRateToTracker(broadTrackers['Everything Else'], catchAll, instance);
      Object.values(broadTrackers).forEach(bt => applyRateToTracker(bt, catchAll, instance));
      Object.values(vendorTrackers).forEach(vGroup => {
        Object.values(vGroup).forEach(vt => applyRateToTracker(vt, catchAll, instance));
      });
    });
  });

  const finalResults: BestCardResult[] = [];
  categories.forEach(cat => {
    const tracker = broadTrackers[cat];
    const resolved = tracker.resolveBest();
    const result: BestCardResult = resolved.bestCard
      ? { ...resolved.bestCard }
      : {
          category: cat, cardName: 'None', issuer: '', multiplier: 0, cardTemplateId: ''
        };
    result.category = cat;
    if (resolved.cappedBypass) result.cappedBypass = resolved.cappedBypass;
    result.subCategories = [];

    if (vendorTrackers[cat]) {
      Object.entries(vendorTrackers[cat]).forEach(([vendorName, vt]) => {
        const vResolved = vt.resolveBest();
        const vResult = vResolved.bestCard ? { ...vResolved.bestCard } : null;
        const rule = VENDOR_RULES.find(r => r.broad === cat && r.vendor === vendorName);
        if (vResult && vResult.multiplier > 0) {
          // For non-inheriting categories (Wholesale Clubs, Live Entertainment),
          // show exception if it has an eligible specific bonus.
          // For inheriting vendors, only show if it has a larger multiplier than the broad category!
          const shouldShow = rule?.noInherit
            ? vt.hasSpecificBonus
            : vResult.multiplier > result.multiplier;

          if (shouldShow) {
            vResult.category = vendorName;
            if (vResolved.cappedBypass) vResult.cappedBypass = vResolved.cappedBypass;
            result.subCategories!.push(vResult);
          }
        }
      });
      result.subCategories.sort((a, b) => a.category.localeCompare(b.category));
    }

    finalResults.push(result);
  });

  return finalResults;
}
