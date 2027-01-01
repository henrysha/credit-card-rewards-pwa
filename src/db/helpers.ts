import { db } from './database';
import { cardFamilyLabels } from './card-families';
import type { CardFamilyId } from './card-families';
import { cardTemplates, churningRules } from './seed-data';
import type {
  BiltObsidianBonusCategory,
  CapPeriod,
  CapResetBasis,
  CardTemplate,
  PerkTemplate,
  RenewalPeriod,
  SignupBonus,
  SpendingQuota,
  UserCard,
  UserPerk,
} from './types';
import { isPerkAvailable, isPerkOffered, isPerkEffectiveForCard, isUserPerkAvailable, getRetiredPerkEntitlementEnd } from '../utils/perk-availability';
import { evaluateChase524 } from '../utils/churning';
import { getEffectiveDate, getLocalDateString, hasRotatingRewards, parseDate } from '../utils/quarterly-rewards';
import { getAnniversaryPeriodMigrations, getPeriodKey, sanitizeSpentAmount } from '../utils/spending-quotas';

// ── Helpers for computing renewal dates ──

function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

function bonusDeadline(openedDate: string, offer: CardTemplate['signupBonus']): string {
  const date = new Date(openedDate);
  if (offer.timeDays !== undefined) {
    date.setUTCDate(date.getUTCDate() + offer.timeDays);
  } else {
    date.setUTCMonth(date.getUTCMonth() + offer.timeMonths);
  }
  return date.toISOString().split('T')[0];
}

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function endOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0);
}

function startOfQuarter(date: Date): Date {
  const q = Math.floor(date.getMonth() / 3) * 3;
  return new Date(date.getFullYear(), q, 1);
}

function endOfQuarter(date: Date): Date {
  const q = Math.floor(date.getMonth() / 3) * 3 + 2;
  return new Date(date.getFullYear(), q + 1, 0);
}

function startOfHalf(date: Date): Date {
  const h = date.getMonth() < 6 ? 0 : 6;
  return new Date(date.getFullYear(), h, 1);
}

function endOfHalf(date: Date): Date {
  const h = date.getMonth() < 6 ? 5 : 11;
  return new Date(date.getFullYear(), h + 1, 0);
}

function startOfYear(date: Date): Date {
  return new Date(date.getFullYear(), 0, 1);
}

function endOfYear(date: Date): Date {
  return new Date(date.getFullYear(), 11, 31);
}

export function computePeriod(renewalPeriod: RenewalPeriod, now: Date = new Date()): { start: string; end: string } {
  const fmt = (d: Date) => d.toISOString().split('T')[0];
  switch (renewalPeriod) {
    case 'monthly':
      return { start: fmt(startOfMonth(now)), end: fmt(endOfMonth(now)) };
    case 'quarterly':
      return { start: fmt(startOfQuarter(now)), end: fmt(endOfQuarter(now)) };
    case 'semi-annual':
      return { start: fmt(startOfHalf(now)), end: fmt(endOfHalf(now)) };
    case 'annual':
      return { start: fmt(startOfYear(now)), end: fmt(endOfYear(now)) };
    case 'every-4-years':
      return { start: fmt(startOfYear(now)), end: fmt(new Date(now.getFullYear() + 4, 0, 1)) };
    case 'one-time':
    case 'ongoing':
    default:
      return { start: fmt(now), end: '9999-12-31' };
  }
}

/**
 * Period for an anniversary-awarded annual credit: from the most recent card
 * anniversary (or opening) through the day before the next anniversary.
 */
export function computeAnniversaryPeriod(openedDate: string, now: Date = new Date()): { start: string; end: string } {
  const fmt = (d: Date) => d.toISOString().split('T')[0];
  const opened = new Date(`${openedDate}T00:00:00Z`);
  if (Number.isNaN(opened.getTime())) return computePeriod('annual', now);
  const today = getLocalDateString(now);
  // Derive each anniversary from the original opening month/day, clamping
  // Feb 29 to Feb 28 in non-leap years so the anchor is never lost.
  const anniversaryIn = (year: number): Date => {
    const d = new Date(Date.UTC(year, opened.getUTCMonth(), 1));
    const lastDay = new Date(Date.UTC(year, opened.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(opened.getUTCDate(), lastDay));
    return d;
  };
  let start = anniversaryIn(opened.getUTCFullYear());
  while (fmt(anniversaryIn(start.getUTCFullYear() + 1)) <= today) {
    start = anniversaryIn(start.getUTCFullYear() + 1);
  }
  const end = anniversaryIn(start.getUTCFullYear() + 1);
  end.setUTCDate(end.getUTCDate() - 1);
  return { start: fmt(start), end: fmt(end) };
}

/** Period for a perk on a specific account (anniversary-aware when flagged). */
export function computePerkPeriod(perk: PerkTemplate, openedDate: string, now: Date = new Date()): { start: string; end: string } {
  return perk.anniversaryAnnual ? computeAnniversaryPeriod(openedDate, now) : computePeriod(perk.renewalPeriod, now);
}

/** Whether a template perk should be granted to / kept on a saved account. */
function perkAppliesToCard(perk: PerkTemplate, openedDate: string, now: Date, legacyElection = false): boolean {
  if (!isPerkEffectiveForCard(perk, openedDate, now, legacyElection)) return false;
  // Legacy perks are retired from the catalog but still granted to accounts
  // that predate the refresh and have not transitioned yet.
  if (perk.legacyTransitionYear !== undefined) return isPerkAvailable(perk, now);
  return isPerkOffered(perk, now);
}

// Expose to window for BDD testing
if (typeof window !== 'undefined') {
  const w = window as unknown as {
    refreshExpiredPerks: typeof refreshExpiredPerks;
    syncCardPerks: typeof syncCardPerks;
    productChangeCard: typeof productChangeCard;
    getEligibleProductChangeTemplates: typeof getEligibleProductChangeTemplates;
    getSignupBonusEligibility: typeof getSignupBonusEligibility;
    getFamilyIds: typeof getFamilyIds;
    getFamilyTemplates: typeof getFamilyTemplates;
    getFamilyHistory: typeof getFamilyHistory;
    isFamilyEligible: typeof isFamilyEligible;
    upsertSpendingQuota: typeof upsertSpendingQuota;
    markSpendingQuotaFull: typeof markSpendingQuotaFull;
    resetSpendingQuota: typeof resetSpendingQuota;
    updateCard: typeof updateCard;
  };
  w.refreshExpiredPerks = refreshExpiredPerks;
  w.syncCardPerks = syncCardPerks;
  w.productChangeCard = productChangeCard;
  w.getEligibleProductChangeTemplates = getEligibleProductChangeTemplates;
  w.getSignupBonusEligibility = getSignupBonusEligibility;
  w.getFamilyIds = getFamilyIds;
  w.getFamilyTemplates = getFamilyTemplates;
  w.getFamilyHistory = getFamilyHistory;
  w.isFamilyEligible = isFamilyEligible;
  w.upsertSpendingQuota = upsertSpendingQuota;
  w.markSpendingQuotaFull = markSpendingQuotaFull;
  w.resetSpendingQuota = resetSpendingQuota;
  w.updateCard = updateCard;
}

// ── Card operations ──

export function getCardTemplate(templateId: string): CardTemplate | undefined {
  return cardTemplates.find(c => c.id === templateId);
}

function isCalendarDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && getLocalDateString(parseDate(date)) === date;
}

export function getRecordedClosureDate(card: Pick<UserCard, 'openedDate' | 'closedDate'>, today = getLocalDateString()) {
  const { openedDate, closedDate } = card;
  return closedDate && isCalendarDate(closedDate) && closedDate >= openedDate && closedDate <= today
    ? closedDate
    : undefined;
}

export function checkPreviousCardholderHistory(
  cardTemplateId: string,
  cooldownMonths: number,
  cards: UserCard[],
  today: string,
) {
  const history: UserCard[] = [];
  let currentlyHeld = false;
  let missingClosureDate = false;
  let reviewOn: string | undefined;

  for (const card of cards) {
    if (card.cardTemplateId !== cardTemplateId || card.openedDate > today) continue;
    const closedDate = getRecordedClosureDate(card, today);
    if (card.status === 'active') {
      currentlyHeld = true;
    } else if (!closedDate) {
      missingClosureDate = true;
    } else {
      const end = parseDate(closedDate);
      const anniversaryMonth = new Date(end.getFullYear(), end.getMonth() + cooldownMonths, 1);
      const lastDay = endOfMonth(anniversaryMonth).getDate();
      anniversaryMonth.setDate(Math.min(lastDay, end.getDate()));
      const anniversary = getLocalDateString(anniversaryMonth);
      if (anniversary <= today) continue;
      if (!reviewOn || anniversary > reviewOn) reviewOn = anniversary;
    }
    history.push(card);
  }

  return { history, currentlyHeld, missingClosureDate, reviewOn };
}

export async function getSignupBonusEligibility(cardTemplateId: string): Promise<{ eligible: boolean; history: UserCard[] }> {
  const template = getCardTemplate(cardTemplateId);
  if (!template) throw new Error(`Unknown card template: ${cardTemplateId}`);
  const allCards = await db.cards.toArray();
  if (template.issuer === 'Bank of America') {
    // The loyalty family alone does not establish a shared offer restriction.
    const rule = churningRules.find(r => r.historyCheck === 'same-card-held' && r.affectedCards?.includes(template.id));
    const history = rule?.cooldownMonths === undefined
      ? []
      : checkPreviousCardholderHistory(template.id, rule.cooldownMonths, allCards, getLocalDateString()).history;
    return { eligible: history.length === 0, history };
  }
  const history = allCards.filter(card => {
    const prior = getCardTemplate(card.cardTemplateId);
    return Boolean(prior?.familyId && template.familyId && prior.familyId === template.familyId);
  });
  return { eligible: history.length === 0, history };
}

/** Return the distinct loyalty families represented in the catalog. */
export function getFamilyIds(): CardFamilyId[] {
  return [...new Set(cardTemplates.map(card => card.familyId).filter((familyId): familyId is CardFamilyId => Boolean(familyId)))];
}

/** Return the user-facing label for a card family identifier. */
export function getFamilyLabel(familyId: CardFamilyId): string {
  return cardFamilyLabels[familyId];
}

/** Return catalog products belonging to a loyalty family. */
export function getFamilyTemplates(familyId: CardFamilyId): CardTemplate[] {
  return cardTemplates.filter(c => c.familyId === familyId);
}

/** Return a user's complete family history, including closed/product-changed cards. */
export async function getFamilyHistory(familyId: CardFamilyId): Promise<UserCard[]> {
  const cards = await db.cards.toArray();
  return cards.filter(card => getCardTemplate(card.cardTemplateId)?.familyId === familyId);
}

/** Informational family status: false means prior family history exists; it does not block addCard. */
export async function isFamilyEligible(familyId: CardFamilyId): Promise<boolean> {
  return (await getFamilyHistory(familyId)).length === 0;
}

export async function addCard(
  cardTemplateId: string,
  openedDate: string,
  nickname?: string,
  lastFourDigits?: string,
  annualFeeDate?: string,
): Promise<number> {
  const template = getCardTemplate(cardTemplateId);
  if (!template) throw new Error(`Unknown card template: ${cardTemplateId}`);

  const cardId = await db.cards.add({
    cardTemplateId,
    nickname,
    lastFourDigits,
    openedDate,
    annualFeeDate: annualFeeDate || addMonths(new Date(openedDate), 12).toISOString().split('T')[0],
    status: 'active',
  } as UserCard);

  // A zero-spend offer is awarded on approval. Persist it as complete and use
  // a non-expiring sentinel so consumers never treat it as a spend tracker.
  const isAutomaticallyAwarded = template.signupBonus.spend <= 0;
  const deadline = isAutomaticallyAwarded
    ? '9999-12-31'
    : bonusDeadline(openedDate, template.signupBonus);
  await db.signupBonuses.add({
    cardId: cardId as number,
    cardTemplateId,
    targetSpend: template.signupBonus.spend,
    currentSpend: 0,
    deadline,
    bonusPoints: template.signupBonus.points,
    bonusUnit: template.signupBonus.unit,
    completed: isAutomaticallyAwarded,
    completedDate: isAutomaticallyAwarded ? openedDate : undefined,
    additionalBonus: template.signupBonus.additionalBonus,
  } as SignupBonus);

  // Create perk instances for benefits effective for this account's opening
  // date (retired perks are never granted; legacy perks only pre-transition)
  const now = new Date();
  const perksToAdd: UserPerk[] = template.perks.filter(p => perkAppliesToCard(p, openedDate, now)).map((p: PerkTemplate) => {
    const period = computePerkPeriod(p, openedDate, now);
    return {
      cardId: cardId as number,
      perkTemplateId: p.id,
      perkName: p.name,
      category: p.category,
      used: false,
      active: p.requiresEnrollment ? false : true,
      currentPeriodStart: period.start,
      currentPeriodEnd: period.end,
      renewalPeriod: p.renewalPeriod,
      annualValue: p.annualValue,
      periodValue: p.periodValue,
    } as UserPerk;
  });

  await db.perks.bulkAdd(perksToAdd);
  return cardId as number;
}

export async function removeCard(cardId: number): Promise<void> {
  await db.transaction(
    'rw',
    [db.cards, db.signupBonuses, db.perks, db.quarterlyRewards, db.spendingQuotas],
    async () => {
      await db.spendingQuotas.where('cardId').equals(cardId).delete();
      await db.quarterlyRewards.where('cardId').equals(cardId).delete();
      await db.perks.where('cardId').equals(cardId).delete();
      await db.signupBonuses.where('cardId').equals(cardId).delete();
      await db.cards.delete(cardId);
    },
  );
}

export async function saveCardClosureDate(cardId: number, closedDate: string, expectedStatus: 'active' | 'closed'): Promise<void> {
  if (!isCalendarDate(closedDate) || closedDate > getLocalDateString()) {
    throw new Error('Closure date must be a valid date on or before today.');
  }

  await db.transaction('rw', db.cards, async () => {
    const card = await db.cards.get(cardId);
    if (card?.status !== expectedStatus) throw new Error('The card status changed. Reopen the form to try again.');
    if (closedDate < card.openedDate) throw new Error('Closure date must be on or after the opening date.');
    await db.cards.update(cardId, { status: 'closed', closedDate });
  });
}

export async function updateCard(
  cardId: number,
  updates: {
    nickname?: string;
    lastFourDigits?: string;
    annualFeeDate?: string;
    openedDate?: string;
    selectedBonusCategory?: BiltObsidianBonusCategory;
  }
): Promise<void> {
  if (updates.openedDate !== undefined) {
    if (!isCalendarDate(updates.openedDate) || updates.openedDate > getLocalDateString()) {
      throw new Error('Opening date must be a valid date on or before today.');
    }
  }

  await db.transaction('rw', [db.cards, db.signupBonuses, db.spendingQuotas], async () => {
    const card = await db.cards.get(cardId);
    if (!card) return;

    const closedDate = getRecordedClosureDate(card);
    if (updates.openedDate && closedDate && updates.openedDate > closedDate) {
      throw new Error('Opening date must be on or before the closure date.');
    }

    if (updates.openedDate !== undefined && updates.openedDate !== card.openedDate) {
      if (isCalendarDate(card.openedDate)) {
        const bonuses = await db.signupBonuses.where('cardId').equals(cardId).toArray();
        for (const bonus of bonuses) {
          const template = getCardTemplate(bonus.cardTemplateId);
          if (!template || bonus.completed || bonus.targetSpend <= 0 || !bonus.id) continue;
          const offer = template.signupBonus;
          const originalDeadline = bonusDeadline(card.openedDate, offer);
          const legacyDeadline = offer.timeMonths === undefined
            ? undefined
            : addMonths(new Date(card.openedDate), offer.timeMonths).toISOString().split('T')[0];
          // Only adjust deadlines that still match the generated default.
          if (bonus.deadline === originalDeadline || bonus.deadline === legacyDeadline) {
            await db.signupBonuses.update(bonus.id, {
              deadline: bonusDeadline(updates.openedDate, offer),
            });
          }
        }
      }

      // Reconcile active anniversary-based spending quota rows to the new periodKey
      const cardTemplate = getCardTemplate(card.cardTemplateId);
      if (cardTemplate) {
        const effectiveNow = getEffectiveDate();
        const migrations = getAnniversaryPeriodMigrations(
          cardTemplate,
          card.openedDate,
          updates.openedDate,
          effectiveNow,
        );
        const updatedAt = effectiveNow.toISOString();
        for (const { capGroup, candidateOldPeriodKeys, newPeriodKey } of migrations) {
          for (const oldPeriodKey of candidateOldPeriodKeys) {
            const oldRow = await db.spendingQuotas
              .where('[cardId+capGroup+periodKey]')
              .equals([cardId, capGroup, oldPeriodKey])
              .first();
            if (!oldRow?.id) continue;

            const existingNewRow = await db.spendingQuotas
              .where('[cardId+capGroup+periodKey]')
              .equals([cardId, capGroup, newPeriodKey])
              .first();

            if (existingNewRow?.id !== undefined) {
              await db.spendingQuotas.update(existingNewRow.id, {
                spentAmount: Math.max(oldRow.spentAmount, existingNewRow.spentAmount),
                updatedAt,
              });
              await db.spendingQuotas.delete(oldRow.id);
            } else {
              await db.spendingQuotas.update(oldRow.id, {
                periodKey: newPeriodKey,
                updatedAt,
              });
            }
          }
        }
      }
    }

    await db.cards.update(cardId, {
      ...updates,
      ...(updates.annualFeeDate !== undefined && updates.annualFeeDate !== card.annualFeeDate
        ? { annualFeeAnchorDate: undefined }
        : {}),
    });
  });
}

export function getEligibleProductChangeTemplates(currentTemplateId: string): {
  upgrades: CardTemplate[];
  downgrades: CardTemplate[];
  sameTier: CardTemplate[];
  allEligible: CardTemplate[];
} {
  const currentTemplate = getCardTemplate(currentTemplateId);
  if (!currentTemplate) return { upgrades: [], downgrades: [], sameTier: [], allEligible: [] };

  // Products explicitly excluded from the generic flow are not offered.
  if (currentTemplate.productChangeEligible === false) {
    return { upgrades: [], downgrades: [], sameTier: [], allEligible: [] };
  }

  // Product changes require an explicitly modeled family. Missing family IDs
  // must never make unrelated same-issuer products eligible by accident.
  const eligible = currentTemplate.familyId
    ? cardTemplates.filter(
        c => c.issuer === currentTemplate.issuer
          && c.id !== currentTemplate.id
          && Boolean(c.familyId)
          && c.familyId === currentTemplate.familyId
          && c.productChangeEligible !== false
      )
    : [];

  const upgrades = eligible.filter(c => c.annualFee > currentTemplate.annualFee);
  const downgrades = eligible.filter(c => c.annualFee < currentTemplate.annualFee);
  const sameTier = eligible.filter(c => c.annualFee === currentTemplate.annualFee);

  return { upgrades, downgrades, sameTier, allEligible: eligible };
}

export async function productChangeCard(
  cardId: number,
  targetTemplateId: string,
  options?: {
    nickname?: string;
    lastFourDigits?: string;
    annualFeeDate?: string;
  }
): Promise<number> {
  const oldCard = await db.cards.get(cardId);
  if (!oldCard) throw new Error(`Card not found with ID: ${cardId}`);

  const oldTemplate = getCardTemplate(oldCard.cardTemplateId);
  const targetTemplate = getCardTemplate(targetTemplateId);

  if (!oldTemplate || !targetTemplate) {
    throw new Error('Invalid card template for product change');
  }

  if (oldTemplate.productChangeEligible === false || targetTemplate.productChangeEligible === false) {
    throw new Error('This card is not eligible for product changes');
  }

  if (oldTemplate.issuer !== targetTemplate.issuer) {
    throw new Error(`Product change must be within the same publisher (${oldTemplate.issuer})`);
  }

  if (oldTemplate.id === targetTemplate.id) {
    throw new Error('Product change target must be different from the current card');
  }

  if (!oldTemplate.familyId || !targetTemplate.familyId || oldTemplate.familyId !== targetTemplate.familyId) {
    throw new Error('Product change must stay within the same card family');
  }

  const today = getLocalDateString();

  // 1. Update old card status to 'product-changed'
  const updated = await db.cards.where('id').equals(cardId).and(card => card.status === 'active').modify({
    status: 'product-changed',
    closedDate: today,
  });
  if (!updated) throw new Error('Only active cards can be product changed.');

  // 2. Remove old card's un-used perks and spending quotas so they do not linger
  await db.perks.where('cardId').equals(cardId).and(p => !p.used).delete();
  await db.spendingQuotas.where('cardId').equals(cardId).delete();

  // 3. Create new active card preserving account history
  const newCardId = await db.cards.add({
    cardTemplateId: targetTemplateId,
    nickname: options?.nickname ?? (oldCard.nickname ? `${oldCard.nickname}` : undefined),
    lastFourDigits: options?.lastFourDigits ?? oldCard.lastFourDigits,
    openedDate: oldCard.openedDate, // Preserves original account age
    annualFeeDate: options?.annualFeeDate ?? oldCard.annualFeeDate,
    annualFeeAnchorDate: options?.annualFeeDate !== undefined && options.annualFeeDate !== oldCard.annualFeeDate
      ? undefined
      : oldCard.annualFeeAnchorDate,
    status: 'active',
  } as UserCard);

  // 4. Create new perks for the target template (retired perks are never
  // granted; refreshed/legacy benefits follow the account's transition date)
  const now = new Date();
  const perksToAdd: UserPerk[] = targetTemplate.perks
    .filter(p => perkAppliesToCard(p, oldCard.openedDate, now, oldCard.legacyElection))
    .map((p: PerkTemplate) => {
    const period = computePerkPeriod(p, oldCard.openedDate, now);
    return {
      cardId: newCardId as number,
      perkTemplateId: p.id,
      perkName: p.name,
      category: p.category,
      used: false,
      active: p.requiresEnrollment ? false : true,
      currentPeriodStart: period.start,
      currentPeriodEnd: period.end,
      renewalPeriod: p.renewalPeriod,
      annualValue: p.annualValue,
      periodValue: p.periodValue,
    } as UserPerk;
  });

  await db.perks.bulkAdd(perksToAdd);

  // 5. Handle quarterly rotating categories:
  // Rekey active and queued rewards when product-changing between rotating cards,
  // or explicitly remove them when changing to an incompatible non-rotating card.
  const targetHasRotating = hasRotatingRewards(targetTemplate);
  if (targetHasRotating) {
    const rewardsToRekey = await db.quarterlyRewards
      .where('cardId')
      .equals(cardId)
      .and(r => r.status === 'active' || r.status === 'queued')
      .toArray();

    for (const reward of rewardsToRekey) {
      await db.quarterlyRewards.update(reward.id!, { cardId: newCardId as number });
    }

    // Clean up any remaining expired rewards on old card so they do not linger stranded
    await db.quarterlyRewards
      .where('cardId')
      .equals(cardId)
      .delete();
  } else {
    // Incompatible non-rotating card: explicitly remove all quarterly rewards
    // so active or queued rewards do not linger, strand, or trigger invalid activations/recommendations
    await db.quarterlyRewards
      .where('cardId')
      .equals(cardId)
      .delete();
  }

  // Note: Product changes do not earn a sign-up bonus according to issuer rules.

  return newCardId as number;
}

export async function updateBonusSpend(bonusId: number, newSpend: number): Promise<void> {
  const bonus = await db.signupBonuses.get(bonusId);
  if (!bonus) return;
  const currentSpend = Number.isFinite(newSpend) ? Math.max(0, newSpend) : 0;
  const completed = bonus.targetSpend <= 0 || currentSpend >= bonus.targetSpend;
  await db.signupBonuses.update(bonusId, {
    currentSpend,
    completed,
    completedDate: completed && !bonus.completed ? new Date().toISOString().split('T')[0] : bonus.completedDate,
  });
}

// ── Spending Quota operations ──

export async function upsertSpendingQuota(params: {
  cardId: number;
  capGroup: string;
  capPeriod: CapPeriod;
  capAmount: number;
  spentAmount: number;
  periodKey?: string;
  capResetBasis?: CapResetBasis;
}): Promise<number | undefined> {
  const spentAmount = sanitizeSpentAmount(params.spentAmount);
  const capAmount = Number.isFinite(params.capAmount) && params.capAmount > 0 ? params.capAmount : 0;

  return db.transaction('rw', [db.cards, db.spendingQuotas], async () => {
    const card = await db.cards.get(params.cardId);
    if (!card || card.status !== 'active') return undefined;

    // Sample the effective date inside the transaction so a stale render-time
    // timestamp can never write into a superseded period after rollover.
    const effectiveNow = getEffectiveDate();
    const updatedAt = effectiveNow.toISOString();

    const template = getCardTemplate(card.cardTemplateId);
    const matchingRate = template?.earningRates.find(r => r.capGroup === params.capGroup);
    const effectiveResetBasis: CapResetBasis | undefined =
      params.capResetBasis ?? matchingRate?.capResetBasis;

    const expectedActivePeriodKey = getPeriodKey(params.capPeriod, effectiveNow, {
      capResetBasis: effectiveResetBasis,
      openedDate: card.openedDate,
    });

    if (params.periodKey !== undefined && params.periodKey !== expectedActivePeriodKey) {
      throw new Error('Quota period changed — refresh and try again.');
    }

    const periodKey = expectedActivePeriodKey;

    const existing = await db.spendingQuotas
      .where('[cardId+capGroup+periodKey]')
      .equals([params.cardId, params.capGroup, periodKey])
      .first();

    if (existing?.id !== undefined) {
      await db.spendingQuotas.update(existing.id, {
        capAmount,
        spentAmount,
        updatedAt,
      });
      return existing.id;
    }

    const id = await db.spendingQuotas.add({
      cardId: params.cardId,
      capGroup: params.capGroup,
      capPeriod: params.capPeriod,
      periodKey,
      capAmount,
      spentAmount,
      updatedAt,
    } as SpendingQuota);
    return id as number;
  });
}

export async function markSpendingQuotaFull(params: {
  cardId: number;
  capGroup: string;
  capPeriod: CapPeriod;
  capAmount: number;
  periodKey?: string;
  capResetBasis?: CapResetBasis;
}): Promise<number | undefined> {
  return upsertSpendingQuota({ ...params, spentAmount: params.capAmount });
}

export async function resetSpendingQuota(params: {
  cardId: number;
  capGroup: string;
  capPeriod: CapPeriod;
  capAmount: number;
  periodKey?: string;
  capResetBasis?: CapResetBasis;
}): Promise<number | undefined> {
  return upsertSpendingQuota({ ...params, spentAmount: 0 });
}

export async function updateSignupBonus(
  bonusId: number,
  updates: { targetSpend?: number; bonusPoints?: number; bonusUnit?: string; deadline?: string }
): Promise<void> {
  const bonus = await db.signupBonuses.get(bonusId);
  if (!bonus) return;

  const newTargetSpend = updates.targetSpend ?? bonus.targetSpend;
  const newCompleted = newTargetSpend <= 0 || bonus.currentSpend >= newTargetSpend;

  await db.signupBonuses.update(bonusId, {
    ...updates,
    completed: newCompleted,
    completedDate: newCompleted && !bonus.completed ? new Date().toISOString().split('T')[0] : (newCompleted ? bonus.completedDate : undefined),
  });
}

export async function togglePerk(perkId: number): Promise<void> {
  const perk = await db.perks.get(perkId);
  if (!perk || !isUserPerkAvailable(perk)) return;
  await db.perks.update(perkId, {
    used: !perk.used,
    usedDate: !perk.used ? new Date().toISOString().split('T')[0] : undefined,
  });
}

export async function togglePerkActivation(perkId: number, active: boolean): Promise<void> {
  const perk = await db.perks.get(perkId);
  if (!perk || !isUserPerkAvailable(perk)) return;
  await db.perks.update(perkId, {
    active,
  });
}

// ── Sync Perks with Catalog ──

export async function syncCardPerks(): Promise<void> {
  const cards = await db.cards.where('status').equals('active').toArray();
  const now = new Date();

  for (const card of cards) {
    const template = getCardTemplate(card.cardTemplateId);
    if (!template) continue;

    const existingPerks = await db.perks.where('cardId').equals(card.id!).toArray();
    
    // 1. Remove unavailable unused perks; retain used records as history.
    // A retired perk survives while the card is still in its first year —
    // the credit was part of that cardholder's welcome offer — and is
    // removed only once the individual entitlement has expired.
    for (const p of existingPerks) {
      if (p.used) continue;
      const inTemplate = template.perks.find(pt => pt.id === p.perkTemplateId);
      if (!inTemplate) {
        await db.perks.delete(p.id!);
      } else if (!isPerkEffectiveForCard(inTemplate, card.openedDate, now, card.legacyElection)) {
        // Refreshed benefit not yet in effect for this account, or legacy
        // benefit whose transition date has passed.
        await db.perks.delete(p.id!);
      } else if (inTemplate.retired && inTemplate.legacyTransitionYear === undefined) {
        const entitlementEnd = getRetiredPerkEntitlementEnd(card.openedDate);
        if (entitlementEnd < getLocalDateString(now)) {
          await db.perks.delete(p.id!);
        }
      } else if (!isPerkAvailable(inTemplate, now)) {
        await db.perks.delete(p.id!);
      }
    }

    // 2. Update existing unused perks with latest template data. For a
    // retired perk, stamp the stored period end to the cardholder's own
    // entitlement end so the record carries its real expiry.
    for (const p of existingPerks) {
      if (p.used) continue;
      const inTemplate = template.perks.find(pt => pt.id === p.perkTemplateId);
      if (inTemplate && isPerkAvailable(inTemplate, now)
        && isPerkEffectiveForCard(inTemplate, card.openedDate, now, card.legacyElection)) {
        const updates: Partial<UserPerk> = {
          perkName: inTemplate.name,
          category: inTemplate.category,
          renewalPeriod: inTemplate.renewalPeriod,
          annualValue: inTemplate.annualValue,
          periodValue: inTemplate.periodValue,
          active: p.active !== false,
        };
        if (inTemplate.anniversaryAnnual) {
          const period = computeAnniversaryPeriod(card.openedDate, now);
          updates.currentPeriodStart = period.start;
          updates.currentPeriodEnd = period.end;
        } else if (inTemplate.retired && inTemplate.legacyTransitionYear === undefined) {
          updates.currentPeriodEnd = getRetiredPerkEntitlementEnd(card.openedDate);
        }
        await db.perks.update(p.id!, updates);
      }
    }

    // 3. Add missing perks that are newly added to the template and effective
    // for this account. Retired perks are never granted, except legacy perks
    // for pre-refresh accounts that have not transitioned yet.
    for (const pt of template.perks) {
      if (!perkAppliesToCard(pt, card.openedDate, now, card.legacyElection)) continue;
      const existing = existingPerks.find(p => p.perkTemplateId === pt.id);
      if (!existing) {
        const period = computePerkPeriod(pt, card.openedDate, now);
        await db.perks.add({
          cardId: card.id!,
          perkTemplateId: pt.id,
          perkName: pt.name,
          category: pt.category,
          used: false,
          active: pt.requiresEnrollment ? false : true,
          currentPeriodStart: period.start,
          currentPeriodEnd: period.end,
          renewalPeriod: pt.renewalPeriod,
          annualValue: pt.annualValue,
          periodValue: pt.periodValue,
        } as UserPerk);
      }
    }
  }
}

// ── Auto-refresh expired perks ──

export async function refreshExpiredPerks(): Promise<number> {
  const now = new Date();
  // Local calendar day, matching computeAnniversaryPeriod/getLocalDateString:
  // a UTC date would expire anniversary credits the evening before for users
  // west of UTC.
  const today = getLocalDateString(now);
  // Scan all periods: a permanent expiration can precede a renewal date,
  // including the non-renewing one-time and ongoing sentinels.
  const expiredPerks = await db.perks.toArray();

  let refreshed = 0;
  for (const perk of expiredPerks) {
    const card = await db.cards.get(perk.cardId);
    if (!card || card.status === 'closed') continue;
    const template = getCardTemplate(card.cardTemplateId);
    if (!template) continue;

    const perkTemplate = template.perks.find(p => p.id === perk.perkTemplateId);
    if (!isPerkAvailable(perkTemplate, now)) {
      if (!perk.used) await db.perks.delete(perk.id!);
      continue; // Used history must never be reset or renewed.
    }
    if (perkTemplate && !isPerkEffectiveForCard(perkTemplate, card.openedDate, now, card.legacyElection)) {
      // Legacy benefit past its transition date (or refreshed benefit not yet
      // in effect): remove the unused tracker; used history is retained.
      if (!perk.used) await db.perks.delete(perk.id!);
      continue;
    }
    if (perkTemplate?.retired && perkTemplate.legacyTransitionYear === undefined) {
      // A retired perk ends with the cardholder's own first-year entitlement.
      const entitlementEnd = getRetiredPerkEntitlementEnd(card.openedDate);
      if (entitlementEnd < today && !perk.used) await db.perks.delete(perk.id!);
      continue;
    }
    if (perk.currentPeriodEnd >= today) continue;
    if (perk.renewalPeriod === 'one-time' || perk.renewalPeriod === 'ongoing') continue;

    if (!perkTemplate) {
      // Perk was removed from catalog; delete the user perk now that its period ended
      await db.perks.delete(perk.id!);
      continue;
    }

    const newPeriod = computePerkPeriod(perkTemplate, card.openedDate, now);
    await db.perks.update(perk.id!, {
      perkName: perkTemplate.name,
      category: perkTemplate.category,
      renewalPeriod: perkTemplate.renewalPeriod,
      annualValue: perkTemplate.annualValue,
      periodValue: perkTemplate.periodValue,
      used: false,
      active: perk.active !== false,
      usedDate: undefined,
      currentPeriodStart: newPeriod.start,
      currentPeriodEnd: newPeriod.end,
    });
    refreshed++;
  }
  return refreshed;
}

// ── Churning helpers ──

export async function getCardsOpenedInLast24Months(): Promise<number> {
  const today = getLocalDateString(getEffectiveDate());
  const userCards = await db.cards.toArray();
  return evaluateChase524(userCards, today).count;
}

// ── Perk expiry/renewal helpers ──

/** Days between today and an ISO date string. Negative = past. */
export function daysUntilDate(dateStr: string): number {
  const target = new Date(dateStr + 'T00:00:00Z');
  const now = new Date();
  // Compare calendar days; local midnights may be 23 or 25 hours apart at DST.
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today) / (1000 * 60 * 60 * 24));
}

/** Get unused perks whose current period ends within `daysThreshold` days. */
export async function getExpiringPerks(daysThreshold: number = 7): Promise<UserPerk[]> {
  const [allPerks, closedCards] = await Promise.all([
    db.perks.toArray(),
    db.cards.where('status').equals('closed').primaryKeys(),
  ]);
  const closedCardIds = new Set(closedCards);
  return allPerks.filter(p => {
    if (closedCardIds.has(p.cardId) || p.used || !isUserPerkAvailable(p)) return false;
    if (p.active === false) return false;
    if (p.renewalPeriod === 'ongoing' || p.renewalPeriod === 'one-time') return false;
    if (p.annualValue <= 0) return false;
    const daysLeft = daysUntilDate(p.currentPeriodEnd);
    return daysLeft >= 0 && daysLeft <= daysThreshold;
  });
}

/** Get active cards with an annual fee due within `daysThreshold` days. */
export async function getUpcomingAnnualFees(daysThreshold: number = 30): Promise<UserCard[]> {
  const activeCards = await db.cards.where('status').equals('active').toArray();
  return activeCards.filter(c => {
    const daysLeft = daysUntilDate(c.annualFeeDate);
    return daysLeft >= 0 && daysLeft <= daysThreshold;
  });
}

/**
 * Get perks whose underlying template has a permanent expirationDate
 * within `daysThreshold` days. These perks will stop existing entirely.
 */
export async function getPermanentlyExpiringPerks(daysThreshold: number = 30): Promise<(UserPerk & { expirationDate: string })[]> {
  const allPerks = await db.perks.toArray();
  const results: (UserPerk & { expirationDate: string })[] = [];
  for (const perk of allPerks) {
    // Find the template to check expirationDate
    const card = await db.cards.get(perk.cardId);
    if (!card || card.status === 'closed') continue;
    const cardTemplate = getCardTemplate(card.cardTemplateId);
    if (!cardTemplate) continue;
    const perkTemplate = cardTemplate.perks.find(pt => pt.id === perk.perkTemplateId);
    if (!perkTemplate?.expirationDate) continue;
    const daysLeft = daysUntilDate(perkTemplate.expirationDate);
    if (daysLeft >= 0 && daysLeft <= daysThreshold) {
      results.push({ ...perk, expirationDate: perkTemplate.expirationDate });
    }
  }
  return results;
}
