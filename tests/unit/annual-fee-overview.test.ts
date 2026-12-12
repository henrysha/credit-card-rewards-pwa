import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UserCard } from '../../src/db/types';
import { buildAnnualFeeOverview, getNextAnnualFeeDate } from '../../src/utils/annual-fee-overview';

test('annual fee projection keeps a leap-day anchor, validates dates and honors future overrides', () => {
  assert.deepEqual(getNextAnnualFeeDate('2027-02-28', '2024-02-29', '2027-03-01'), {
    date: '2028-02-29', anchor: '2024-02-29',
  });
  assert.deepEqual(getNextAnnualFeeDate('2028-03-05', undefined, '2026-12-01'), {
    date: '2028-03-05', anchor: '2028-03-05',
  });
  assert.equal(getNextAnnualFeeDate('2027-02-30', undefined, '2026-12-01'), undefined);
});

test('the remaining-month chart does not invent charges for unknown or farther-out dates', () => {
  const card = (id: number, cardTemplateId: string, annualFeeDate: string): UserCard => ({
    id, cardTemplateId, annualFeeDate, openedDate: '2024-01-01', status: 'active',
  });
  const summary = buildAnnualFeeOverview(
    [card(1, 'paid', '2027-01-02'), card(2, 'paid', '2028-02-01'), card(3, 'unknown', '2026-12-11')],
    id => id === 'paid' ? { name: 'Paid', annualFee: 95 } : undefined,
    '2026-12-11',
  );
  assert.equal(summary.yearlyTotal, 190);
  assert.equal(summary.unknownFees, 1);
  assert.equal(summary.next?.daysAway, 22);
  assert.equal(summary.months[0].key, '2026-12');
  assert.equal(summary.months.at(-1)?.key, '2027-11');
  assert.deepEqual(summary.months.filter(bucket => bucket.amount > 0), [{ key: '2027-01', amount: 95 }]);
});
