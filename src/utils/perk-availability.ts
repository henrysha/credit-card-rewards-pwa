import { getLocalDateString } from './quarterly-rewards';
import { cardTemplates } from '../db/seed-data';
import type { PerkTemplate, UserPerk } from '../db/types';

/** Permanent expiration is inclusive and follows the app's local calendar day. */
export function isPerkAvailable(perk: PerkTemplate | undefined, now: Date = new Date()): boolean {
  const today = getLocalDateString(now);
  return !perk?.expirationDate || perk.expirationDate >= today;
}

/** True when the perk is part of the current offer for new applicants: offered and not retired. */
export function isPerkOffered(perk: PerkTemplate | undefined, now: Date = new Date()): boolean {
  return !!perk && !perk.retired && isPerkAvailable(perk, now);
}

/**
 * End of the first cardholder year for a retired one-time perk, derived from
 * the card's account-opening date. The retired benefit stays available to an
 * existing cardholder through this date (inclusive). An unparseable opening
 * date never expires, so a saved credit is preserved rather than deleted.
 */
export function getRetiredPerkEntitlementEnd(openedDate: string): string {
  const opened = new Date(`${openedDate}T00:00:00Z`);
  if (Number.isNaN(opened.getTime())) return '9999-12-31';
  opened.setUTCMonth(opened.getUTCMonth() + 12);
  return opened.toISOString().split('T')[0];
}

/** Check the latest catalog even before lifecycle cleanup has run. */
export function isUserPerkAvailable(perk: UserPerk, now: Date = new Date()): boolean {
  for (const card of cardTemplates) {
    const template = card.perks.find(pt => pt.id === perk.perkTemplateId);
    if (template) return isPerkAvailable(template, now);
  }
  return true;
}

/**
 * Date a refreshed benefit takes effect for an account: the opening date for
 * accounts opened on/after Jan 1 of `year`, otherwise the first card
 * anniversary on/after Jan 1 of `year`. Unparseable opening dates never
 * transition, so saved legacy benefits are preserved rather than deleted.
 */
export function getTransitionDate(openedDate: string, year: number): string {
  const opened = new Date(`${openedDate}T00:00:00Z`);
  if (Number.isNaN(opened.getTime())) return '9999-12-31';
  const jan1 = `${year}-01-01`;
  if (openedDate >= jan1) return openedDate;
  // Derive each anniversary from the original opening month/day, clamping
  // Feb 29 to Feb 28 in non-leap years so the anchor is never lost.
  const anniversaryIn = (y: number): string => {
    const lastDay = new Date(Date.UTC(y, opened.getUTCMonth() + 1, 0)).getUTCDate();
    const day = Math.min(opened.getUTCDate(), lastDay);
    return new Date(Date.UTC(y, opened.getUTCMonth(), day)).toISOString().split('T')[0];
  };
  let y = opened.getUTCFullYear();
  while (anniversaryIn(y) < jan1) y += 1;
  return anniversaryIn(y);
}

/**
 * Whether a perk applies to a saved account today, honoring benefit-refresh
 * transitions: refreshed perks (`transitionYear`) start at the account's
 * transition date; legacy perks (`legacyTransitionYear`) end there. A legacy
 * election keeps legacy perks and blocks refreshed ones indefinitely.
 */
export function isPerkEffectiveForCard(
  perk: PerkTemplate | undefined,
  openedDate: string,
  now: Date = new Date(),
  legacyElection = false,
): boolean {
  if (!perk) return false;
  const today = getLocalDateString(now);
  if (perk.transitionYear !== undefined) {
    if (legacyElection) return false;
    return today >= getTransitionDate(openedDate, perk.transitionYear);
  }
  if (perk.legacyTransitionYear !== undefined) {
    if (openedDate >= `${perk.legacyTransitionYear}-01-01`) return false;
    if (legacyElection) return true;
    return today < getTransitionDate(openedDate, perk.legacyTransitionYear);
  }
  return true;
}
