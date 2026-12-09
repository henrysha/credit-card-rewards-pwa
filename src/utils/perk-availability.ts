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
