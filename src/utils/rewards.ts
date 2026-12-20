import { resolveEarningRates } from '../db/quarterly-rewards';
import type { CapPeriod, CardTemplate, EarningRate, QuarterlyReward, SpendingQuota } from '../db/types';
import {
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
  rates: EarningRate[];
  quotaLookup: Map<string, number>;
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
  bestCard: BestCardResult | null = null;
  bestBypass: CappedBypassInfo | null = null;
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
    if (!this.bestCard || rate.multiplier > this.bestCard.multiplier) {
      this.bestCard = {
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
      };
    }
  }

  recordBypass(rate: EarningRate, instance: ResolvedInstance) {
    if (!rate.capAmount || rate.capAmount <= 0) return;
    if (!this.bestBypass || rate.multiplier > this.bestBypass.multiplier) {
      this.bestBypass = {
        cardName: instance.displayName,
        ...(instance.userCardId !== undefined ? { userCardId: instance.userCardId } : {}),
        multiplier: rate.multiplier,
        capLabel: rate.capLabel || rate.category,
        capAmount: rate.capAmount,
      };
    }
  }

  finalizeBypass(result: BestCardResult): CappedBypassInfo | undefined {
    if (!this.bestBypass) return undefined;
    if (this.bestBypass.multiplier > result.multiplier) {
      return this.bestBypass;
    }
    if (
      this.bestBypass.multiplier === result.multiplier &&
      this.bestBypass.userCardId !== undefined &&
      this.bestBypass.userCardId !== result.userCardId
    ) {
      return this.bestBypass;
    }
    return undefined;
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

    const rates = [
      ...resolveEarningRates(item.template.earningRates, now),
      ...manualQuarterlyRewardsToRates(item.activeQuarterlyRewards ?? []),
    ];

    return {
      template: item.template,
      displayName,
      userCardId: item.userCardId,
      nickname: item.nickname,
      lastFourDigits: item.lastFourDigits,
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
    const periodKey = getPeriodKey(rate.capPeriod, now);
    const spentAmount = instance.quotaLookup.get(`${rate.capGroup}::${periodKey}`) ?? 0;
    const isFull = isQuotaFull(spentAmount, rate.capAmount);
    const quotaInfo: BestCardQuotaInfo | undefined = instance.userCardId !== undefined
      ? {
          cardId: instance.userCardId,
          capGroup: rate.capGroup,
          capLabel: rate.capLabel || rate.category,
          capPeriod: rate.capPeriod,
          periodKey,
          periodLabel: formatPeriodLabel(rate.capPeriod, periodKey),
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
    const result: BestCardResult = tracker.bestCard
      ? { ...tracker.bestCard }
      : {
          category: cat, cardName: 'None', issuer: '', multiplier: 0, cardTemplateId: ''
        };
    result.category = cat;
    const bypass = tracker.finalizeBypass(result);
    if (bypass) result.cappedBypass = bypass;
    result.subCategories = [];

    if (vendorTrackers[cat]) {
      Object.entries(vendorTrackers[cat]).forEach(([vendorName, vt]) => {
        const vResult = vt.bestCard ? { ...vt.bestCard } : null;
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
            const vBypass = vt.finalizeBypass(vResult);
            if (vBypass) vResult.cappedBypass = vBypass;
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
