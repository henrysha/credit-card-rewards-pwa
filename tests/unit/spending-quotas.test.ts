import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { cardTemplates } from '../../src/db/seed-data';
import { resolveEarningRates } from '../../src/db/quarterly-rewards';
import { getBestCardPerCategory, type CardRewardInput } from '../../src/utils/rewards';
import {
  extractCardCapPools,
  formatPeriodLabel,
  getAnniversaryPeriodMigrations,
  getPeriodKey,
  isValidPeriodKey,
  parseCapAmountFromLimit,
} from '../../src/utils/spending-quotas';
import { BACKUP_VERSION, backupToCsv, parseBackup, type DataBackup } from '../../src/db/data-transfer';
import type { SpendingQuota } from '../../src/db/types';

function getTemplate(id: string) {
  const tpl = cardTemplates.find(t => t.id === id);
  assert.ok(tpl, `Expected card template ${id}`);
  return tpl;
}

function makeQuota(
  cardId: number,
  capGroup: string,
  capPeriod: 'quarterly' | 'monthly' | 'annual',
  periodKey: string,
  capAmount: number,
  spentAmount: number,
): SpendingQuota {
  return {
    cardId,
    capGroup,
    capPeriod,
    periodKey,
    capAmount,
    spentAmount,
    updatedAt: '2026-12-20T12:00:00.000Z',
  };
}

describe('Structured cap metadata & period helpers', () => {
  test('computes period keys and formatted labels accurately across calendar, anniversary, and manual bases', () => {
    const dec2026 = new Date(2026, 11, 31, 12, 0, 0);
    const jan2027 = new Date(2027, 0, 1, 12, 0, 0);

    assert.equal(getPeriodKey('quarterly', dec2026), '2026-Q4');
    assert.equal(getPeriodKey('quarterly', jan2027), '2027-Q1');
    assert.equal(formatPeriodLabel('quarterly', '2026-Q4'), 'Q4 2026');

    assert.equal(getPeriodKey('monthly', dec2026), '2026-12');
    assert.equal(getPeriodKey('monthly', jan2027), '2027-01');
    assert.equal(formatPeriodLabel('monthly', '2026-12'), 'Dec 2026');

    assert.equal(getPeriodKey('annual', dec2026), '2026');
    assert.equal(getPeriodKey('annual', jan2027), '2027');
    assert.equal(formatPeriodLabel('annual', '2026'), '2026');

    // Manual reset keys remain stable across boundaries
    assert.equal(getPeriodKey('monthly', dec2026, { capResetBasis: 'manual' }), 'manual-cycle');
    assert.equal(getPeriodKey('monthly', jan2027, { capResetBasis: 'manual' }), 'manual-cycle');
    assert.equal(getPeriodKey('annual', dec2026, { capResetBasis: 'manual' }), 'manual-year');
    assert.equal(getPeriodKey('annual', jan2027, { capResetBasis: 'manual' }), 'manual-year');

    // Anniversary reset keys clamp leap-day Feb 29 cleanly
    assert.equal(
      getPeriodKey('annual', new Date(2026, 1, 27, 12, 0, 0), { capResetBasis: 'anniversary', openedDate: '2024-02-29' }),
      'anniv-2025-02-28',
    );
    assert.equal(
      getPeriodKey('annual', new Date(2026, 1, 28, 12, 0, 0), { capResetBasis: 'anniversary', openedDate: '2024-02-29' }),
      'anniv-2026-02-28',
    );
    assert.equal(
      getPeriodKey('annual', new Date(2028, 1, 29, 12, 0, 0), { capResetBasis: 'anniversary', openedDate: '2024-02-29' }),
      'anniv-2028-02-29',
    );

    assert.equal(isValidPeriodKey('monthly', 'manual-cycle'), true);
    assert.equal(isValidPeriodKey('annual', 'manual-year'), true);
    assert.equal(isValidPeriodKey('annual', 'manual-anniversary'), true);
    assert.equal(isValidPeriodKey('annual', 'anniv-2026-07-15'), true);
    assert.equal(isValidPeriodKey('annual', 'anniv-2026-02-30'), false);

    // Missing or unparseable anniversary openedDate falls back to manual-anniversary (never Jan 1 calendar reset)
    assert.equal(
      getPeriodKey('annual', dec2026, { capResetBasis: 'anniversary', openedDate: 'not-a-date' }),
      'manual-anniversary',
    );
    assert.equal(
      getPeriodKey('annual', jan2027, { capResetBasis: 'anniversary', openedDate: '' }),
      'manual-anniversary',
    );
    assert.equal(formatPeriodLabel('annual', 'manual-anniversary'), 'Account anniversary (manual reset)');
  });

  test('parses dollar cap amounts from human-readable limit strings', () => {
    assert.equal(parseCapAmountFromLimit('Up to $1,500/quarter'), 1500);
    assert.equal(parseCapAmountFromLimit('First $25K/yr'), 25000);
    assert.equal(parseCapAmountFromLimit('$500/billing cycle'), 500);
    assert.equal(parseCapAmountFromLimit('Up to $500K/calendar year'), 500000);
    assert.equal(parseCapAmountFromLimit('Through 9/30/2027'), undefined);
    assert.equal(parseCapAmountFromLimit(''), undefined);
  });

  test('resolveEarningRates propagates structured cap metadata onto expanded Freedom rates', () => {
    const q4 = new Date(2026, 10, 15, 12, 0, 0);
    for (const id of ['chase-freedom', 'chase-freedom-flex']) {
      const rates = resolveEarningRates(getTemplate(id).earningRates, q4);
      const quarterlyRates = rates.filter(r => r.recommendationCategory);
      assert.equal(quarterlyRates.length, 3);
      for (const r of quarterlyRates) {
        assert.equal(r.capAmount, 1500);
        assert.equal(r.capPeriod, 'quarterly');
        assert.equal(r.capGroup, 'rotating-quarterly');
        assert.ok(r.capLabel);
      }
    }
  });
});

describe('Shared vs. independent cap pools & Rewards fallback', () => {
  test('Chase Freedom Flex Q4 7x Dining falls back to uncapped 3x Dining when $1,500 quarterly cap is full', () => {
    const q4 = new Date(2026, 10, 15, 12, 0, 0);
    const flex = getTemplate('chase-freedom-flex');

    const beforeFull = getBestCardPerCategory([
      { template: flex, userCardId: 1, spendingQuotas: [] },
    ], q4);
    assert.equal(beforeFull.find(r => r.category === 'Dining')?.multiplier, 7);
    assert.equal(beforeFull.find(r => r.category === 'Groceries')?.multiplier, 5);

    const afterFull = getBestCardPerCategory([
      {
        template: flex,
        userCardId: 1,
        spendingQuotas: [makeQuota(1, 'rotating-quarterly', 'quarterly', '2026-Q4', 1500, 1500)],
      },
    ], q4);

    const dining = afterFull.find(r => r.category === 'Dining')!;
    assert.equal(dining.multiplier, 3);
    assert.equal(dining.cardTemplateId, 'chase-freedom-flex');
    assert.equal(dining.cappedBypass?.multiplier, 7);

    const groceries = afterFull.find(r => r.category === 'Groceries')!;
    assert.equal(groceries.multiplier, 1);
    assert.equal(groceries.cappedBypass?.multiplier, 5);

    // Uncapped 3x Drugstores remains unaffected
    const drugstores = afterFull.find(r => r.category === 'Drugstores')!;
    assert.equal(drugstores.multiplier, 3);
    assert.equal(drugstores.cappedBypass, undefined);
  });

  test('Amex Blue Cash Everyday tracks three independent $6,000 annual pools', () => {
    const now = new Date(2026, 5, 15, 12, 0, 0);
    const bce = getTemplate('amex-blue-cash-everyday');
    const pools = extractCardCapPools(bce, [], now);
    assert.deepEqual(pools.map(p => p.capGroup), ['us-supermarkets', 'us-online-retail', 'us-gas-stations']);

    const results = getBestCardPerCategory([
      {
        template: bce,
        userCardId: 10,
        spendingQuotas: [makeQuota(10, 'us-supermarkets', 'annual', '2026', 6000, 6000)],
      },
    ], now);

    // Supermarkets drops to 1x, while Online Shopping and Gas stay 3x
    assert.equal(results.find(r => r.category === 'Groceries')?.multiplier, 1);
    assert.equal(results.find(r => r.category === 'Groceries')?.cappedBypass?.multiplier, 3);
    assert.equal(results.find(r => r.category === 'Online Shopping')?.multiplier, 3);
    assert.equal(results.find(r => r.category === 'Gas')?.multiplier, 3);
  });

  test('Bilt Obsidian scopes 3x rate exclusively to the selected bonus category (dining vs grocery)', () => {
    const now = new Date(2026, 5, 15, 12, 0, 0);
    const obsidian = getTemplate('bilt-obsidian');

    // Selection 1: Dining (uncapped) -> Dining is 3x, Grocery is 1x, no Grocery cap pool
    const diningPools = extractCardCapPools(obsidian, [], now, { selectedBonusCategory: 'dining' });
    assert.equal(diningPools.length, 0);

    const diningResults = getBestCardPerCategory([
      { template: obsidian, userCardId: 20, selectedBonusCategory: 'dining', spendingQuotas: [] },
    ], now);
    assert.equal(diningResults.find(r => r.category === 'Dining')?.multiplier, 3);
    assert.equal(diningResults.find(r => r.category === 'Groceries')?.multiplier, 1);

    // Selection 2: Grocery ($25K/yr cap) -> Grocery is 3x, Dining is 1x (never 3x!)
    const groceryPools = extractCardCapPools(obsidian, [], now, { selectedBonusCategory: 'grocery' });
    assert.equal(groceryPools.length, 1);
    assert.equal(groceryPools[0].capGroup, 'grocery');
    assert.equal(groceryPools[0].capAmount, 25000);

    const groceryBeforeFull = getBestCardPerCategory([
      { template: obsidian, userCardId: 21, selectedBonusCategory: 'grocery', spendingQuotas: [] },
    ], now);
    assert.equal(groceryBeforeFull.find(r => r.category === 'Groceries')?.multiplier, 3);
    assert.equal(groceryBeforeFull.find(r => r.category === 'Dining')?.multiplier, 1);

    // Maxing Grocery drops Grocery to 1x and MUST NOT promote Dining to 3x
    const groceryAfterFull = getBestCardPerCategory([
      {
        template: obsidian,
        userCardId: 21,
        selectedBonusCategory: 'grocery',
        spendingQuotas: [makeQuota(21, 'grocery', 'annual', '2026', 25000, 25000)],
      },
    ], now);
    assert.equal(groceryAfterFull.find(r => r.category === 'Groceries')?.multiplier, 1);
    assert.equal(groceryAfterFull.find(r => r.category === 'Groceries')?.cappedBypass?.multiplier, 3);
    assert.equal(groceryAfterFull.find(r => r.category === 'Dining')?.multiplier, 1);
    assert.equal(groceryAfterFull.find(r => r.category === 'Dining')?.cappedBypass, undefined);
  });

  test('Marriott Bonvoy Boundless shares a single $6,000 manual-reset pool across Gas, Grocery, and Dining', () => {
    const dec31 = new Date(2026, 11, 31, 12, 0, 0);
    const jan1 = new Date(2027, 0, 1, 12, 0, 0);
    const boundless = getTemplate('chase-marriott-boundless');
    const pools = extractCardCapPools(boundless, [], dec31);
    assert.equal(pools[0].periodKey, 'manual-year');
    assert.match(pools[0].periodLabel, /manual reset/i);

    const quota = [makeQuota(30, 'gas-grocery-dining', 'annual', 'manual-year', 6000, 6000)];
    // Stays full across Jan 1 until manually reset
    for (const date of [dec31, jan1]) {
      const results = getBestCardPerCategory([{ template: boundless, userCardId: 30, spendingQuotas: quota }], date);
      for (const cat of ['Gas', 'Groceries', 'Dining']) {
        assert.equal(results.find(r => r.category === cat)?.multiplier, 2);
        assert.equal(results.find(r => r.category === cat)?.cappedBypass?.multiplier, 3);
      }
    }
  });

  test('Chase Ink Cash opened in July stays full across Jan 1 and resets on its July anniversary', () => {
    const inkCash = getTemplate('chase-ink-cash');
    const openedDate = '2025-07-15';
    const dec31 = new Date(2026, 11, 31, 12, 0, 0);
    const jan1 = new Date(2027, 0, 1, 12, 0, 0);
    const jul14 = new Date(2027, 6, 14, 12, 0, 0);
    const jul15 = new Date(2027, 6, 15, 12, 0, 0);

    const quota = [makeQuota(35, 'gas-restaurants', 'annual', 'anniv-2026-07-15', 25000, 25000)];

    // Still full on Dec 31, Jan 1, and July 14 (day before anniversary)
    for (const date of [dec31, jan1, jul14]) {
      const res = getBestCardPerCategory(
        [{ template: inkCash, userCardId: 35, openedDate, spendingQuotas: quota }],
        date,
      );
      assert.equal(res.find(r => r.category === 'Gas')?.multiplier, 1);
    }

    // Resets on July 15 anniversary
    const afterAnniv = getBestCardPerCategory(
      [{ template: inkCash, userCardId: 35, openedDate, spendingQuotas: quota }],
      jul15,
    );
    assert.equal(afterAnniv.find(r => r.category === 'Gas')?.multiplier, 2);
    assert.equal(afterAnniv.find(r => r.category === 'Gas')?.quota?.periodKey, 'anniv-2027-07-15');
  });

  test('Anniversary card with unparseable openedDate uses manual-anniversary, stays full across Jan 1, and reconciles when fixed', () => {
    const inkCash = getTemplate('chase-ink-cash');
    const dec20 = new Date(2026, 11, 20, 12, 0, 0);
    const jan1 = new Date(2027, 0, 1, 12, 0, 0);

    const pools = extractCardCapPools(inkCash, [], dec20, { openedDate: '07/15/2025' });
    assert.equal(pools.length, 2);
    assert.equal(pools[0].periodKey, 'manual-anniversary');
    assert.equal(pools[0].periodLabel, 'Account anniversary (manual reset)');

    const manualQuota = [makeQuota(36, 'gas-restaurants', 'annual', 'manual-anniversary', 25000, 25000)];
    for (const date of [dec20, jan1]) {
      const res = getBestCardPerCategory(
        [{ template: inkCash, userCardId: 36, openedDate: '07/15/2025', spendingQuotas: manualQuota }],
        date,
      );
      assert.equal(res.find(r => r.category === 'Gas')?.multiplier, 1);
    }

    // Reconciling unparseable openedDate -> valid ISO date migrates manual-anniversary -> anniv-2026-07-15
    const fixMigrations = getAnniversaryPeriodMigrations(inkCash, '07/15/2025', '2025-07-15', dec20);
    assert.deepEqual(fixMigrations, [
      { capGroup: 'office-internet-cable-phone', candidateOldPeriodKeys: ['manual-anniversary'], newPeriodKey: 'anniv-2026-07-15' },
      { capGroup: 'gas-restaurants', candidateOldPeriodKeys: ['manual-anniversary'], newPeriodKey: 'anniv-2026-07-15' },
    ]);

    // Correcting openedDate from July 15 to July 16 in December migrates anniv-2026-07-15 -> anniv-2026-07-16
    // without pulling in unrelated 2025 historical rows
    const shiftMigrations = getAnniversaryPeriodMigrations(inkCash, '2025-07-15', '2025-07-16', dec20);
    assert.deepEqual(shiftMigrations, [
      { capGroup: 'office-internet-cable-phone', candidateOldPeriodKeys: ['anniv-2026-07-15'], newPeriodKey: 'anniv-2026-07-16' },
      { capGroup: 'gas-restaurants', candidateOldPeriodKeys: ['anniv-2026-07-15'], newPeriodKey: 'anniv-2026-07-16' },
    ]);

    // After applying the migration, maxed spend remains active in Rewards under the new periodKey
    const migratedQuota = [makeQuota(36, 'gas-restaurants', 'annual', 'anniv-2026-07-16', 25000, 25000)];
    const afterMigration = getBestCardPerCategory(
      [{ template: inkCash, userCardId: 36, openedDate: '2025-07-16', spendingQuotas: migratedQuota }],
      dec20,
    );
    assert.equal(afterMigration.find(r => r.category === 'Gas')?.multiplier, 1);
    assert.equal(afterMigration.find(r => r.category === 'Gas')?.cappedBypass?.multiplier, 2);
  });

  test('Boundary-day openedDate correction reconciles overlapping prior anniversary row', () => {
    const inkCash = getTemplate('chase-ink-cash');
    const boundaryDay = new Date(2027, 6, 15, 12, 0, 0); // 2027-07-15

    // On 2027-07-15 with openedDate 2026-07-15, oldActive is anniv-2027-07-15 (empty),
    // while maxed spend lives in anniv-2026-07-15. Correcting openedDate to 2026-07-16
    // makes anniv-2026-07-16 active, which overlaps anniv-2026-07-15.
    const migrations = getAnniversaryPeriodMigrations(inkCash, '2026-07-15', '2026-07-16', boundaryDay);
    const gasMigration = migrations.find(m => m.capGroup === 'gas-restaurants')!;
    assert.equal(gasMigration.newPeriodKey, 'anniv-2026-07-16');
    assert.ok(gasMigration.candidateOldPeriodKeys.includes('anniv-2026-07-15'));

    // After migrating anniv-2026-07-15 -> anniv-2026-07-16, Rewards keeps Gas capped on 2027-07-15
    const reconciled = [makeQuota(37, 'gas-restaurants', 'annual', 'anniv-2026-07-16', 25000, 25000)];
    const results = getBestCardPerCategory(
      [{ template: inkCash, userCardId: 37, openedDate: '2026-07-16', spendingQuotas: reconciled }],
      boundaryDay,
    );
    assert.equal(results.find(r => r.category === 'Gas')?.multiplier, 1);
    assert.equal(results.find(r => r.category === 'Gas')?.cappedBypass?.multiplier, 2);
  });

  test('Citi Custom Cash stays full across calendar month boundaries until manually reset', () => {
    const dec31 = new Date(2026, 11, 31, 12, 0, 0);
    const jan1 = new Date(2027, 0, 1, 12, 0, 0);
    const customCash = getTemplate('citi-custom-cash');
    const pools = extractCardCapPools(customCash, [], dec31);
    assert.equal(pools[0].periodKey, 'manual-cycle');
    assert.match(pools[0].periodLabel, /Billing cycle \(manual reset\)/);

    const mQuota = [makeQuota(2, 'top-category', 'monthly', 'manual-cycle', 500, 500)];
    assert.equal(
      getBestCardPerCategory([{ template: customCash, userCardId: 2, spendingQuotas: mQuota }], dec31)
        .find(r => r.category === 'Dining')?.multiplier,
      1,
    );
    assert.equal(
      getBestCardPerCategory([{ template: customCash, userCardId: 2, spendingQuotas: mQuota }], jan1)
        .find(r => r.category === 'Dining')?.multiplier,
      1,
    );
  });

  test('Amex Blue Business Cash & Plus fall back from 2x All eligible purchases to 1x All Other when $50K cap is full', () => {
    const now = new Date(2026, 5, 15, 12, 0, 0);
    for (const id of ['amex-blue-business-cash', 'amex-blue-business-plus']) {
      const tpl = getTemplate(id);
      const before = getBestCardPerCategory([{ template: tpl, userCardId: 40, spendingQuotas: [] }], now);
      assert.equal(before.find(r => r.category === 'Everything Else')?.multiplier, 2);

      const after = getBestCardPerCategory([
        {
          template: tpl,
          userCardId: 40,
          spendingQuotas: [makeQuota(40, 'all-eligible', 'annual', '2026', 50000, 50000)],
        },
      ], now);
      const everythingElse = after.find(r => r.category === 'Everything Else')!;
      assert.equal(everythingElse.multiplier, 1);
      assert.equal(everythingElse.cappedBypass?.multiplier, 2);
    }
  });

  test('Multi-Freedom instance fallback switches from Freedom #1 to Freedom #2 with disambiguation, then to Amex Gold', () => {
    const q4 = new Date(2026, 10, 15, 12, 0, 0);
    const freedom = getTemplate('chase-freedom');
    const gold = getTemplate('amex-gold');

    const baseInputs = (q1Spent: number, q2Spent: number): CardRewardInput[] => [
      {
        template: freedom,
        userCardId: 101,
        nickname: 'Freedom #1',
        lastFourDigits: '1111',
        spendingQuotas: q1Spent > 0 ? [makeQuota(101, 'rotating-quarterly', 'quarterly', '2026-Q4', 1500, q1Spent)] : [],
      },
      {
        template: freedom,
        userCardId: 102,
        nickname: 'Freedom #2',
        lastFourDigits: '2222',
        spendingQuotas: q2Spent > 0 ? [makeQuota(102, 'rotating-quarterly', 'quarterly', '2026-Q4', 1500, q2Spent)] : [],
      },
      {
        template: gold,
        userCardId: 103,
        spendingQuotas: [],
      },
    ];

    // Step 1: Freedom #1 wins
    const step1 = getBestCardPerCategory(baseInputs(0, 0), q4).find(r => r.category === 'Groceries')!;
    assert.equal(step1.userCardId, 101);
    assert.equal(step1.multiplier, 5);
    assert.match(step1.cardName, /Freedom #1/);
    assert.match(step1.cardName, /1111/);
    assert.equal(step1.cappedBypass, undefined);

    // Step 2: Freedom #1 full -> switches to Freedom #2
    const step2 = getBestCardPerCategory(baseInputs(1500, 0), q4).find(r => r.category === 'Groceries')!;
    assert.equal(step2.userCardId, 102);
    assert.equal(step2.multiplier, 5);
    assert.match(step2.cardName, /Freedom #2/);
    assert.match(step2.cardName, /2222/);
    assert.ok(step2.cappedBypass);
    assert.match(step2.cappedBypass.cardName, /Freedom #1/);

    // Step 3: Both Freedoms full -> falls back to Amex Gold 4x
    const step3 = getBestCardPerCategory(baseInputs(1500, 1500), q4).find(r => r.category === 'Groceries')!;
    assert.equal(step3.userCardId, 103);
    assert.equal(step3.cardTemplateId, 'amex-gold');
    assert.equal(step3.multiplier, 4);
    assert.ok(step3.cappedBypass);
  });

  test('Prefers remaining same-template or same-family Freedom instance over unrelated equal-multiplier card', () => {
    const q4 = new Date(2026, 10, 15, 12, 0, 0);
    const freedom = getTemplate('chase-freedom');
    const flex = getTemplate('chase-freedom-flex');
    const customCash = getTemplate('citi-custom-cash');

    // Interleaved order: [Freedom #1 (full), Citi Custom Cash (5x), Freedom #2 (5x)]
    const interleaved: CardRewardInput[] = [
      {
        template: freedom,
        userCardId: 201,
        nickname: 'Freedom #1',
        spendingQuotas: [makeQuota(201, 'rotating-quarterly', 'quarterly', '2026-Q4', 1500, 1500)],
      },
      {
        template: customCash,
        userCardId: 202,
        spendingQuotas: [],
      },
      {
        template: freedom,
        userCardId: 203,
        nickname: 'Freedom #2',
        spendingQuotas: [],
      },
    ];
    const winner = getBestCardPerCategory(interleaved, q4).find(r => r.category === 'Groceries')!;
    assert.equal(winner.userCardId, 203);
    assert.equal(winner.multiplier, 5);
    assert.match(winner.cardName, /Freedom #2/);

    // Same-family fallback: [Freedom #1 (full), Citi Custom Cash (5x), Freedom Flex (5x)]
    const sameFamily: CardRewardInput[] = [
      {
        template: freedom,
        userCardId: 301,
        spendingQuotas: [makeQuota(301, 'rotating-quarterly', 'quarterly', '2026-Q4', 1500, 1500)],
      },
      {
        template: customCash,
        userCardId: 302,
        spendingQuotas: [],
      },
      {
        template: flex,
        userCardId: 303,
        spendingQuotas: [],
      },
    ];
    const familyWinner = getBestCardPerCategory(sameFamily, q4).find(r => r.category === 'Groceries')!;
    assert.equal(familyWinner.userCardId, 303);
    assert.equal(familyWinner.cardTemplateId, 'chase-freedom-flex');
    assert.equal(familyWinner.multiplier, 5);
  });

  test('Calendar quarterly and annual caps reset automatically on period rollovers without deleting prior rows', () => {
    const dec31 = new Date(2026, 11, 31, 12, 0, 0);
    const jan1 = new Date(2027, 0, 1, 12, 0, 0);

    // Quarterly (Chase Freedom)
    const freedom = getTemplate('chase-freedom');
    const qQuota = [makeQuota(1, 'rotating-quarterly', 'quarterly', '2026-Q4', 1500, 1500)];
    assert.equal(
      getBestCardPerCategory([{ template: freedom, userCardId: 1, spendingQuotas: qQuota }], dec31)
        .find(r => r.category === 'Groceries')?.multiplier,
      1,
    );
    assert.equal(
      getBestCardPerCategory([{ template: freedom, userCardId: 1, spendingQuotas: qQuota }], jan1)
        .find(r => r.category === 'Groceries')?.multiplier,
      5,
    );

    // Annual (Amex Blue Cash Preferred)
    const bcp = getTemplate('amex-blue-cash-preferred');
    const aQuota = [makeQuota(3, 'us-supermarkets', 'annual', '2026', 6000, 6000)];
    assert.equal(
      getBestCardPerCategory([{ template: bcp, userCardId: 3, spendingQuotas: aQuota }], dec31)
        .find(r => r.category === 'Groceries')?.multiplier,
      1,
    );
    assert.equal(
      getBestCardPerCategory([{ template: bcp, userCardId: 3, spendingQuotas: aQuota }], jan1)
        .find(r => r.category === 'Groceries')?.multiplier,
      6,
    );
  });
});

describe('Backup compatibility and spendingQuotas validation', () => {
  const sampleCard = {
    id: 1,
    cardTemplateId: 'chase-freedom',
    openedDate: '2025-01-01',
    annualFeeDate: '2027-01-01',
    status: 'active' as const,
  };

  test('accepts legacy BACKUP_VERSION = 1 JSON without spendingQuotas or selectedBonusCategory', () => {
    const legacy = {
      format: 'credit-card-rewards-backup',
      version: BACKUP_VERSION,
      exportedAt: '2026-12-01T00:00:00.000Z',
      data: {
        cards: [sampleCard],
        signupBonuses: [],
        perks: [],
      },
    };
    const parsed = parseBackup(JSON.stringify(legacy), 'legacy.json');
    assert.equal(parsed.data.cards.length, 1);
    assert.deepEqual(parsed.data.spendingQuotas, []);
  });

  test('round-trips spendingQuotas (calendar, anniversary, manual) and selectedBonusCategory through JSON and CSV backups', () => {
    const backup: DataBackup = {
      format: 'credit-card-rewards-backup',
      version: BACKUP_VERSION,
      exportedAt: '2026-12-20T12:00:00.000Z',
      data: {
        cards: [
          sampleCard,
          {
            id: 2,
            cardTemplateId: 'bilt-obsidian',
            openedDate: '2025-07-15',
            annualFeeDate: '2027-07-15',
            status: 'active',
            selectedBonusCategory: 'grocery',
          },
        ],
        signupBonuses: [],
        perks: [],
        quarterlyRewards: [],
        spendingQuotas: [
          {
            id: 7,
            cardId: 1,
            capGroup: 'rotating-quarterly',
            capPeriod: 'quarterly',
            periodKey: '2026-Q4',
            capAmount: 1500,
            spentAmount: 900,
            updatedAt: '2026-12-20T12:00:00.000Z',
          },
          {
            id: 8,
            cardId: 2,
            capGroup: 'gas-restaurants',
            capPeriod: 'annual',
            periodKey: 'anniv-2026-07-15',
            capAmount: 25000,
            spentAmount: 4000,
            updatedAt: '2026-12-20T12:00:00.000Z',
          },
          {
            id: 9,
            cardId: 1,
            capGroup: 'top-category',
            capPeriod: 'monthly',
            periodKey: 'manual-cycle',
            capAmount: 500,
            spentAmount: 250,
            updatedAt: '2026-12-20T12:00:00.000Z',
          },
        ],
      },
    };

    const jsonParsed = parseBackup(JSON.stringify(backup), 'backup.json');
    assert.equal(jsonParsed.data.spendingQuotas?.length, 3);
    assert.equal(jsonParsed.data.cards[1].selectedBonusCategory, 'grocery');

    const csv = backupToCsv(backup);
    const csvParsed = parseBackup(csv, 'backup.csv');
    assert.equal(csvParsed.data.spendingQuotas?.length, 3);
    assert.equal(csvParsed.data.spendingQuotas?.[1].periodKey, 'anniv-2026-07-15');
    assert.equal(csvParsed.data.spendingQuotas?.[2].periodKey, 'manual-cycle');
    assert.equal(csvParsed.data.cards[1].selectedBonusCategory, 'grocery');
  });

  test('rejects invalid spendingQuotas and invalid selectedBonusCategory', () => {
    const makeBackup = (quotas: unknown[], cardOverrides: Record<string, unknown> = {}) => JSON.stringify({
      format: 'credit-card-rewards-backup',
      version: BACKUP_VERSION,
      exportedAt: '2026-12-20T12:00:00.000Z',
      data: {
        cards: [{ ...sampleCard, ...cardOverrides }],
        signupBonuses: [],
        perks: [],
        spendingQuotas: quotas,
      },
    });

    assert.throws(
      () => parseBackup(makeBackup([], { selectedBonusCategory: 'travel' })),
      /invalid selectedBonusCategory/,
    );
    assert.throws(
      () => parseBackup(makeBackup([{ cardId: 999, capGroup: 'rotating-quarterly', capPeriod: 'quarterly', periodKey: '2026-Q4', capAmount: 1500, spentAmount: 100, updatedAt: '2026-12-20T00:00:00Z' }])),
      /missing card/,
    );
    assert.throws(
      () => parseBackup(makeBackup([{ cardId: 1, capGroup: 'rotating-quarterly', capPeriod: 'quarterly', periodKey: '2026-12', capAmount: 1500, spentAmount: 100, updatedAt: '2026-12-20T00:00:00Z' }])),
      /invalid periodKey/,
    );
    assert.throws(
      () => parseBackup(makeBackup([{ cardId: 1, capGroup: 'rotating-quarterly', capPeriod: 'quarterly', periodKey: '2026-Q4', capAmount: 1500, spentAmount: -50, updatedAt: '2026-12-20T00:00:00Z' }])),
      /invalid spentAmount/,
    );
    assert.throws(
      () => parseBackup(makeBackup([
        { cardId: 1, capGroup: 'rotating-quarterly', capPeriod: 'quarterly', periodKey: '2026-Q4', capAmount: 1500, spentAmount: 100, updatedAt: '2026-12-20T00:00:00Z' },
        { cardId: 1, capGroup: 'rotating-quarterly', capPeriod: 'quarterly', periodKey: '2026-Q4', capAmount: 1500, spentAmount: 200, updatedAt: '2026-12-20T00:00:00Z' },
      ])),
      /duplicates an existing card quota period/,
    );
  });
});
