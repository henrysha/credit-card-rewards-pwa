import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { churningRules } from '../../src/db/seed-data';
import type { UserCard } from '../../src/db/types';
import {
  addCalendarDays,
  addCalendarMonths,
  evaluateChase524,
  evaluateChurningRule,
  isValidCalendarDate,
  localMonthsSince,
  summarizeIssuerEligibility,
} from '../../src/utils/churning';

function makeCard(
  cardTemplateId: string,
  openedDate: string,
  overrides: Partial<UserCard> = {},
): UserCard {
  return {
    cardTemplateId,
    openedDate,
    annualFeeDate: '2027-01-01',
    status: 'active',
    ...overrides,
  };
}

function getRule(id: string) {
  const rule = churningRules.find(r => r.id === id);
  assert.ok(rule, `Expected churning rule "${id}" to exist`);
  return rule;
}

describe('local calendar date helpers', () => {
  it('validates strict YYYY-MM-DD calendar dates', () => {
    assert.equal(isValidCalendarDate('2026-12-03'), true);
    assert.equal(isValidCalendarDate('2024-02-29'), true);
    assert.equal(isValidCalendarDate('2025-02-29'), false);
    assert.equal(isValidCalendarDate('2025-02-30'), false);
    assert.equal(isValidCalendarDate('2026-13-01'), false);
    assert.equal(isValidCalendarDate('unknown'), false);
    assert.equal(isValidCalendarDate(''), false);
    assert.equal(isValidCalendarDate(undefined), false);
  });

  it('adds calendar months with month-end and leap-day clamping without UTC shifts', () => {
    assert.equal(addCalendarMonths('2024-02-29', 24), '2026-02-28');
    assert.equal(addCalendarMonths('2024-02-29', 48), '2028-02-29');
    assert.equal(addCalendarMonths('2025-01-31', 1), '2025-02-28');
    assert.equal(addCalendarMonths('2025-01-31', 2), '2025-03-31');
    assert.equal(addCalendarMonths('2025-08-31', 6), '2026-02-28');
    assert.equal(addCalendarMonths('2025-11-02', 6), '2026-05-02'); // across DST boundary
  });

  it('adds exact calendar days across leap years and DST boundaries', () => {
    assert.equal(addCalendarDays('2026-01-01', 90), '2026-04-01');
    assert.equal(addCalendarDays('2024-01-01', 90), '2024-03-31'); // leap year
    assert.equal(addCalendarDays('2026-03-01', 90), '2026-05-30'); // across spring DST
  });

  it('computes whole local months elapsed safely', () => {
    assert.equal(localMonthsSince('2026-06-15', '2026-12-15'), 6);
    assert.equal(localMonthsSince('2026-06-15', '2026-12-14'), 5);
    assert.equal(localMonthsSince('invalid', '2026-12-15'), undefined);
  });
});

describe('Chase rules', () => {
  const rule524 = getRule('chase-5-24');

  it('computes next eligible date at 5/24 and transitions on exact anniversary', () => {
    const cards = [
      makeCard('chase-sapphire-preferred', '2025-01-15'),
      makeCard('chase-freedom-unlimited', '2025-03-10'),
      makeCard('amex-gold', '2025-06-01'),
      makeCard('citi-custom-cash', '2025-09-20'),
      makeCard('capital-one-venture', '2026-02-01'),
    ];

    const blocked = evaluateChurningRule(rule524, cards, '2026-12-03');
    assert.equal(blocked.status, 'restricted');
    assert.equal(blocked.currentCount, 5);
    assert.equal(blocked.nextEligibleDate, '2027-01-15');
    assert.match(blocked.eligibilityNote ?? '', /Jan 15, 2027/);

    // One day before nextEligibleDate: still blocked
    const dayBefore = evaluateChurningRule(rule524, cards, '2027-01-14');
    assert.equal(dayBefore.status, 'restricted');
    assert.equal(dayBefore.currentCount, 5);

    // On exact nextEligibleDate: eligible
    const onDate = evaluateChurningRule(rule524, cards, '2027-01-15');
    assert.equal(onDate.status, 'eligible');
    assert.equal(onDate.currentCount, 4);
  });

  it('requires 2 cards to drop off when at 6/24', () => {
    const cards = [
      makeCard('chase-sapphire-preferred', '2025-01-10'),
      makeCard('chase-freedom-unlimited', '2025-04-20'),
      makeCard('amex-gold', '2025-06-01'),
      makeCard('citi-custom-cash', '2025-09-20'),
      makeCard('capital-one-venture', '2026-02-01'),
      makeCard('bilt-blue', '2026-05-05'),
    ];

    const res = evaluateChurningRule(rule524, cards, '2026-12-03');
    assert.equal(res.status, 'restricted');
    assert.equal(res.currentCount, 6);
    // 2nd oldest card (2025-04-20) must also drop off -> 2027-04-20
    assert.equal(res.nextEligibleDate, '2027-04-20');
    assert.equal(evaluateChase524(cards, '2027-04-19').blocked, true);
    assert.equal(evaluateChase524(cards, '2027-04-20').blocked, false);
  });

  it('handles multiple cards opened on the same date at 6/24', () => {
    const cards = [
      makeCard('chase-sapphire-preferred', '2025-02-10'),
      makeCard('chase-freedom-unlimited', '2025-02-10'),
      makeCard('amex-gold', '2025-06-01'),
      makeCard('citi-custom-cash', '2025-09-20'),
      makeCard('capital-one-venture', '2026-02-01'),
      makeCard('bilt-blue', '2026-05-05'),
    ];

    const res = evaluateChurningRule(rule524, cards, '2026-12-03');
    assert.equal(res.nextEligibleDate, '2027-02-10');
    assert.equal(evaluateChase524(cards, '2027-02-10').count, 4);
  });

  it('excludes business and product-changed cards, includes closed cards, and clamps leap day', () => {
    const cards = [
      makeCard('chase-sapphire-preferred', '2024-02-29', { status: 'closed', closedDate: '2025-05-01' }),
      makeCard('chase-freedom-unlimited', '2025-01-01'),
      makeCard('amex-gold', '2025-02-01'),
      makeCard('citi-custom-cash', '2025-03-01'),
      makeCard('capital-one-venture', '2025-04-01'),
      makeCard('chase-ink-cash', '2025-05-01'), // business - excluded
      makeCard('chase-freedom', '2025-01-01', { status: 'product-changed' }), // PC - excluded
    ];

    const res = evaluateChurningRule(rule524, cards, '2026-02-27');
    assert.equal(res.status, 'restricted');
    assert.equal(res.nextEligibleDate, '2026-02-28');

    const cleared = evaluateChurningRule(rule524, cards, '2026-02-28');
    assert.equal(cleared.status, 'eligible');
    assert.equal(cleared.currentCount, 4);
  });

  it('shows fallback instead of inaccurate date when a qualifying card has a missing opening date', () => {
    const cards = [
      makeCard('chase-sapphire-preferred', '2025-01-15'),
      makeCard('chase-freedom-unlimited', '2025-03-10'),
      makeCard('amex-gold', '2025-06-01'),
      makeCard('citi-custom-cash', '2025-09-20'),
      makeCard('capital-one-venture', '2026-02-01'),
      makeCard('bilt-blue', ''),
    ];

    const res = evaluateChurningRule(rule524, cards, '2026-12-03');
    assert.equal(res.status, 'restricted');
    assert.equal(res.nextEligibleDate, undefined);
    assert.doesNotMatch(res.eligibilityNote ?? '', /Invalid Date/);
    assert.match(res.eligibilityNote ?? '', /missing opening dates/i);
  });

  it('handles Sapphire lifetime, United family, and Marriott family non-date fallbacks', () => {
    const sapphireRule = getRule('chase-sapphire-lifetime');
    const oneHeld = evaluateChurningRule(sapphireRule, [makeCard('chase-sapphire-preferred', '2025-01-01')], '2026-12-03');
    assert.equal(oneHeld.status, 'advisory');
    assert.equal(oneHeld.nextEligibleDate, undefined);
    assert.match(oneHeld.eligibilityNote ?? '', /Chase Sapphire Reserve/);

    const bothHeld = evaluateChurningRule(
      sapphireRule,
      [makeCard('chase-sapphire-preferred', '2025-01-01'), makeCard('chase-sapphire-reserve', '2026-01-01')],
      '2026-12-03',
    );
    assert.equal(bothHeld.status, 'restricted');
    assert.equal(bothHeld.nextEligibleDate, undefined);
    assert.match(bothHeld.eligibilityNote ?? '', /no calendar reset date/i);

    const united = evaluateChurningRule(getRule('chase-united-family'), [makeCard('chase-united-explorer', '2025-01-01')], '2026-12-03');
    assert.equal(united.status, 'advisory');
    assert.equal(united.nextEligibleDate, undefined);

    const marriott = evaluateChurningRule(getRule('chase-marriott-family'), [makeCard('chase-marriott-boundless', '2025-01-01')], '2026-12-03');
    assert.equal(marriott.status, 'advisory');
    assert.equal(marriott.nextEligibleDate, undefined);
  });
});

describe('Amex rules', () => {
  it('evaluates 2/90 with exact 90-day math including 3 cards over limit', () => {
    const rule = getRule('amex-2-90');
    const twoCards = [
      makeCard('amex-blue-cash-everyday', '2026-10-01'),
      makeCard('amex-hilton-honors', '2026-11-10'),
    ];
    const res2 = evaluateChurningRule(rule, twoCards, '2026-12-03');
    assert.equal(res2.status, 'restricted');
    assert.equal(res2.nextEligibleDate, '2026-12-30'); // 2026-10-01 + 90 days
    assert.equal(evaluateChurningRule(rule, twoCards, '2026-12-29').status, 'restricted');
    assert.equal(evaluateChurningRule(rule, twoCards, '2026-12-30').status, 'eligible');

    const threeCards = [
      ...twoCards,
      makeCard('amex-delta-gold', '2026-11-20'),
    ];
    const res3 = evaluateChurningRule(rule, threeCards, '2026-12-03');
    assert.equal(res3.nextEligibleDate, '2027-02-08'); // 2026-11-10 + 90 days
  });

  it('evaluates 1/5 concurrent active card cap with non-date fallback', () => {
    const rule = getRule('amex-1-5');
    const fiveActive = [
      makeCard('amex-blue-cash-everyday', '2020-01-01'),
      makeCard('amex-blue-cash-preferred', '2021-01-01'),
      makeCard('amex-hilton-honors', '2022-01-01'),
      makeCard('amex-hilton-surpass', '2023-01-01'),
      makeCard('amex-delta-gold', '2024-01-01'),
    ];
    const res = evaluateChurningRule(rule, fiveActive, '2026-12-03');
    assert.equal(res.status, 'restricted');
    assert.equal(res.nextEligibleDate, undefined);
    assert.match(res.eligibilityNote ?? '', /Close 1 Amex card/i);

    // Closed Amex card does not count toward active cap
    const fourActiveOneClosed = [
      ...fiveActive.slice(0, 4),
      makeCard('amex-delta-gold', '2024-01-01', { status: 'closed', closedDate: '2025-01-01' }),
    ];
    assert.equal(evaluateChurningRule(rule, fourActiveOneClosed, '2026-12-03').status, 'eligible');
  });

  it('evaluates Amex once-per-lifetime as non-date advisory', () => {
    const rule = getRule('amex-lifetime');
    const res = evaluateChurningRule(rule, [makeCard('amex-gold', '2025-01-01')], '2026-12-03');
    assert.equal(res.status, 'advisory');
    assert.equal(res.nextEligibleDate, undefined);
    assert.match(res.eligibilityNote ?? '', /no guaranteed reset date/i);
  });
});

describe('Capital One, Citi, Bilt, and U.S. Bank rules', () => {
  it('evaluates Capital One 1/6 including month-end clamping and 2 cards in 6 months', () => {
    const rule = getRule('capital-one-1-6');
    const oneCard = [makeCard('capital-one-venture', '2025-08-31')];
    const res = evaluateChurningRule(rule, oneCard, '2026-01-15');
    assert.equal(res.status, 'restricted');
    assert.equal(res.nextEligibleDate, '2026-02-28');
    assert.equal(evaluateChurningRule(rule, oneCard, '2026-02-27').status, 'restricted');
    assert.equal(evaluateChurningRule(rule, oneCard, '2026-02-28').status, 'eligible');

    const twoCards = [
      makeCard('capital-one-venture', '2026-08-01'),
      makeCard('capital-one-venture-x', '2026-10-15'),
    ];
    const res2 = evaluateChurningRule(rule, twoCards, '2026-12-03');
    // Must wait until BOTH drop off -> newest + 6 months
    assert.equal(res2.nextEligibleDate, '2027-04-15');
  });

  it('evaluates Capital One 48-month Venture/Venture X bonus rule', () => {
    const rule = getRule('capital-one-48');
    const res = evaluateChurningRule(
      rule,
      [makeCard('capital-one-venture-x', '2025-03-15')],
      '2026-12-03',
    );
    assert.equal(res.status, 'restricted');
    assert.equal(res.nextEligibleDate, '2029-03-15');
    assert.match(res.eligibilityNote ?? '', /Mar 15, 2029/);
  });

  it('evaluates Citi 48-month rule and Strata Premier exception', () => {
    const rule = getRule('citi-48');
    const regular = evaluateChurningRule(rule, [makeCard('citi-custom-cash', '2025-05-01')], '2026-12-03');
    assert.equal(regular.status, 'restricted');
    assert.equal(regular.nextEligibleDate, '2029-05-01');

    const strataOnly = evaluateChurningRule(rule, [makeCard('citi-strata-premier', '2020-01-01')], '2026-12-03');
    assert.equal(strataOnly.status, 'restricted');
    assert.equal(strataOnly.nextEligibleDate, undefined);
    assert.match(strataOnly.eligibilityNote ?? '', /no calendar reset date/i);

    const both = evaluateChurningRule(
      rule,
      [makeCard('citi-strata-premier', '2020-01-01'), makeCard('citi-double-cash', '2025-07-04')],
      '2026-12-03',
    );
    assert.equal(both.status, 'restricted');
    assert.equal(both.nextEligibleDate, '2029-07-04');
    assert.match(both.eligibilityNote ?? '', /Strata Premier has no reset date/i);
  });

  it('evaluates Bilt Card 2.0 and U.S. Bank SKYPASS non-date lifetime/family rules', () => {
    const bilt = evaluateChurningRule(getRule('bilt-card-2-lifetime'), [makeCard('bilt-blue', '2026-01-01')], '2026-12-03');
    assert.equal(bilt.status, 'restricted');
    assert.equal(bilt.nextEligibleDate, undefined);

    const skypass = evaluateChurningRule(getRule('usbank-skypass-family'), [makeCard('usbank-skypass-skyblue', '2026-01-01')], '2026-12-03');
    assert.equal(skypass.status, 'restricted');
    assert.equal(skypass.nextEligibleDate, undefined);
    assert.equal(summarizeIssuerEligibility('U.S. Bank', [skypass]).badgeText, 'SKYPASS bonus ineligible');
  });
});

describe('Bank of America rules', () => {
  it('evaluates multi-window 2/3/4 and picks the latest binding date across blocking sub-windows', () => {
    const rule = getRule('boa-reported-2-3-4');
    // Blocking BOTH 2/2 (Nov 1 -> Jan 1, 2027) AND 3/12 (Mar 1 -> Mar 1, 2027)
    const cards = [
      makeCard('boa-atmos-ascent', '2026-03-01'),
      makeCard('boa-atmos-summit', '2026-11-01'),
      makeCard('boa-atmos-ascent', '2026-11-15'),
    ];
    const res = evaluateChurningRule(rule, cards, '2026-12-03');
    assert.equal(res.status, 'restricted');
    // Binding window is 3/12 (2027-03-01 > 2027-01-01)
    assert.equal(res.nextEligibleDate, '2027-03-01');
    assert.equal(evaluateChurningRule(rule, cards, '2027-02-28').status, 'restricted');
    assert.equal(evaluateChurningRule(rule, cards, '2027-03-01').status, 'eligible');
  });

  it('evaluates 4/24 window and excludes BoA business cards from 2/3/4', () => {
    const rule = getRule('boa-reported-2-3-4');
    const cards = [
      makeCard('boa-atmos-ascent', '2025-02-10'),
      makeCard('boa-atmos-summit', '2025-05-10'),
      makeCard('boa-atmos-ascent', '2026-01-10'),
      makeCard('boa-atmos-summit', '2026-06-10'),
      makeCard('boa-atmos-business', '2026-11-20'), // business - excluded from 2/3/4
    ];
    const res = evaluateChurningRule(rule, cards, '2026-12-03');
    assert.equal(res.status, 'restricted');
    assert.equal(res.nextEligibleDate, '2027-02-10');
  });

  it('evaluates Atmos Ascent, Atmos Summit, and Atmos Business rules', () => {
    const ascentRule = getRule('boa-atmos-ascent-history');
    const ascentClosed = evaluateChurningRule(
      ascentRule,
      [makeCard('boa-atmos-ascent', '2020-01-01', { status: 'closed', closedDate: '2024-02-29' })],
      '2026-02-27',
    );
    assert.equal(ascentClosed.status, 'restricted');
    assert.equal(ascentClosed.nextEligibleDate, '2026-02-28');
    assert.equal(ascentClosed.badgeText, 'Ascent lookback ends Feb 28, 2026');

    const bizRule = getRule('boa-atmos-business-offer');
    const bizClosed = evaluateChurningRule(
      bizRule,
      [makeCard('boa-atmos-business', '2024-01-01', { status: 'closed', closedDate: '2025-06-15' })],
      '2026-12-03',
    );
    assert.equal(bizClosed.status, 'restricted');
    assert.equal(bizClosed.nextEligibleDate, '2027-06-15');

    const bizActive = evaluateChurningRule(
      bizRule,
      [makeCard('boa-atmos-business', '2025-01-01')],
      '2026-12-03',
    );
    assert.equal(bizActive.status, 'restricted');
    assert.equal(bizActive.nextEligibleDate, undefined);

    const summit = evaluateChurningRule(
      getRule('boa-atmos-summit-offer'),
      [makeCard('boa-atmos-summit', '2025-01-01')],
      '2026-12-03',
    );
    assert.equal(summit.status, 'advisory');
    assert.equal(summit.nextEligibleDate, undefined);
  });
});

describe('summarizeIssuerEligibility', () => {
  it('prefers non-date fallback when an issuer has both a non-date blocker and a dated blocker', () => {
    const cards = [
      makeCard('amex-blue-cash-everyday', '2020-01-01'),
      makeCard('amex-blue-cash-preferred', '2021-01-01'),
      makeCard('amex-hilton-honors', '2022-01-01'),
      makeCard('amex-hilton-surpass', '2026-10-01'),
      makeCard('amex-delta-gold', '2026-11-10'),
    ];
    const amexRules = churningRules.filter(r => r.issuer === 'Amex');
    const results = amexRules.map(r => evaluateChurningRule(r, cards, '2026-12-03'));
    const summary = summarizeIssuerEligibility('Amex', results);
    assert.equal(summary.eligible, false);
    assert.equal(summary.nextEligibleDate, undefined);
    assert.match(summary.fallbackNote ?? '', /Close 1 Amex card/i);
  });
});
