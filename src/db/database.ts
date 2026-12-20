import Dexie, { type EntityTable } from 'dexie';
import type { UserCard, SignupBonus, UserPerk, QuarterlyReward, SpendingQuota } from './types';

const getDbName = () => {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    let testDb = params.get('test_db');
    if (testDb) {
      sessionStorage.setItem('test_db', testDb);
    } else {
      testDb = sessionStorage.getItem('test_db');
    }
    if (testDb) return `CCRewards_Test_${testDb}`;
  }
  return 'CreditCardRewardsDB';
};

const db = new Dexie(getDbName()) as Dexie & {
  cards: EntityTable<UserCard, 'id'>;
  signupBonuses: EntityTable<SignupBonus, 'id'>;
  perks: EntityTable<UserPerk, 'id'>;
  quarterlyRewards: EntityTable<QuarterlyReward, 'id'>;
  spendingQuotas: EntityTable<SpendingQuota, 'id'>;
};

db.version(1).stores({
  cards: '++id, cardTemplateId, status, openedDate',
  signupBonuses: '++id, cardId, cardTemplateId, completed',
  perks: '++id, cardId, perkTemplateId, used, currentPeriodEnd',
});

db.version(2).stores({
  cards: '++id, cardTemplateId, status, openedDate',
  signupBonuses: '++id, cardId, cardTemplateId, completed',
  perks: '++id, cardId, perkTemplateId, used, currentPeriodEnd',
  quarterlyRewards: '++id, cardId, status, quarter, year, startDate, endDate',
});

db.version(3).stores({
  cards: '++id, cardTemplateId, status, openedDate',
  signupBonuses: '++id, cardId, cardTemplateId, completed',
  perks: '++id, cardId, perkTemplateId, used, currentPeriodEnd',
  quarterlyRewards: '++id, cardId, status, quarter, year, startDate, endDate',
  spendingQuotas: '++id, [cardId+capGroup+periodKey], cardId, capGroup, periodKey',
});

// Expose to window for BDD testing
if (typeof window !== 'undefined') {
  (window as unknown as { db: typeof db }).db = db;
}

export { db };
