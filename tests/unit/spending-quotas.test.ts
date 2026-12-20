import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { cardTemplates } from '../../src/db/seed-data';
import { resolveEarningRates } from '../../src/db/quarterly-rewards';
import { getBestCardPerCategory, type CardRewardInput } from '../../src/utils/rewards';
import {
  extractCardCapPools,
  formatPeriodLabel,
  getPeriodKey,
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
  test('computes period keys and formatted labels accurately', () => {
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

  test('Bilt Obsidian caps Grocery at $25,000/yr while keeping Dining uncapped at 3x', () => {
    const now = new Date(2026, 5, 15, 12, 0, 0);
    const obsidian = getTemplate('bilt-obsidian');
    const pools = extractCardCapPools(obsidian, [], now);
    assert.equal(pools.length, 1);
    assert.equal(pools[0].capGroup, 'grocery');
    assert.equal(pools[0].capAmount, 25000);

    const results = getBestCardPerCategory([
      {
        template: obsidian,
        userCardId: 20,
        spendingQuotas: [makeQuota(20, 'grocery', 'annual', '2026', 25000, 25000)],
      },
    ], now);

    assert.equal(results.find(r => r.category === 'Groceries')?.multiplier, 1);
    assert.equal(results.find(r => r.category === 'Groceries')?.cappedBypass?.multiplier, 3);
    assert.equal(results.find(r => r.category === 'Dining')?.multiplier, 3);
    assert.equal(results.find(r => r.category === 'Dining')?.cappedBypass, undefined);
  });

  test('Marriott Bonvoy Boundless shares a single $6,000/yr pool across Gas, Grocery, and Dining', () => {
    const now = new Date(2026, 5, 15, 12, 0, 0);
    const boundless = getTemplate('chase-marriott-boundless');
    const results = getBestCardPerCategory([
      {
        template: boundless,
        userCardId: 30,
        spendingQuotas: [makeQuota(30, 'gas-grocery-dining', 'annual', '2026', 6000, 6000)],
      },
    ], now);

    for (const cat of ['Gas', 'Groceries', 'Dining']) {
      assert.equal(results.find(r => r.category === cat)?.multiplier, 2);
      assert.equal(results.find(r => r.category === cat)?.cappedBypass?.multiplier, 3);
    }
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

  test('Period rollovers automatically reset quarterly, monthly, and annual caps without deleting prior rows', () => {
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

    // Monthly (Citi Custom Cash)
    const customCash = getTemplate('citi-custom-cash');
    const mQuota = [makeQuota(2, 'top-category', 'monthly', '2026-12', 500, 500)];
    assert.equal(
      getBestCardPerCategory([{ template: customCash, userCardId: 2, spendingQuotas: mQuota }], dec31)
        .find(r => r.category === 'Dining')?.multiplier,
      1,
    );
    assert.equal(
      getBestCardPerCategory([{ template: customCash, userCardId: 2, spendingQuotas: mQuota }], jan1)
        .find(r => r.category === 'Dining')?.multiplier,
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

  test('accepts legacy BACKUP_VERSION = 1 JSON without spendingQuotas', () => {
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

  test('round-trips spendingQuotas through JSON and CSV backups', () => {
    const backup: DataBackup = {
      format: 'credit-card-rewards-backup',
      version: BACKUP_VERSION,
      exportedAt: '2026-12-20T12:00:00.000Z',
      data: {
        cards: [sampleCard],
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
        ],
      },
    };

    const jsonParsed = parseBackup(JSON.stringify(backup), 'backup.json');
    assert.equal(jsonParsed.data.spendingQuotas?.length, 1);
    assert.equal(jsonParsed.data.spendingQuotas?.[0].spentAmount, 900);

    const csv = backupToCsv(backup);
    const csvParsed = parseBackup(csv, 'backup.csv');
    assert.equal(csvParsed.data.spendingQuotas?.length, 1);
    assert.equal(csvParsed.data.spendingQuotas?.[0].capGroup, 'rotating-quarterly');
    assert.equal(csvParsed.data.spendingQuotas?.[0].spentAmount, 900);
  });

  test('rejects invalid spendingQuotas records', () => {
    const makeBackup = (quotas: unknown[]) => JSON.stringify({
      format: 'credit-card-rewards-backup',
      version: BACKUP_VERSION,
      exportedAt: '2026-12-20T12:00:00.000Z',
      data: {
        cards: [sampleCard],
        signupBonuses: [],
        perks: [],
        spendingQuotas: quotas,
      },
    });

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
