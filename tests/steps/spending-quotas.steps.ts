import { Given, When, Then } from '@cucumber/cucumber';
import { expect } from '@playwright/test';
import type { db } from '../../src/db/database';

Given(
  'my wallet has two Chase Freedom cards nicknamed {string} \\({int}\\) and {string} \\({int}\\)',
  async function (nick1: string, last4a: number, nick2: string, last4b: number) {
    await this.page.goto(`${this.baseUrl}`);
    await this.page.waitForLoadState('networkidle');
    await this.page.evaluate(
      async ({ n1, l1, n2, l2 }) => {
        const database = (window as unknown as { db: typeof db }).db;
        await database.cards.add({
          cardTemplateId: 'chase-freedom',
          nickname: n1,
          lastFourDigits: String(l1),
          openedDate: '2024-01-01',
          annualFeeDate: '2027-01-01',
          status: 'active',
        });
        await database.cards.add({
          cardTemplateId: 'chase-freedom',
          nickname: n2,
          lastFourDigits: String(l2),
          openedDate: '2024-06-01',
          annualFeeDate: '2027-06-01',
          status: 'active',
        });
      },
      { n1: nick1, l1: last4a, n2: nick2, l2: last4b },
    );
  },
);

Then(
  'the {string} recommendation should show inline quota progress {string}',
  async function (category: string, expectedText: string) {
    const item = this.page.locator(`.best-card-item[data-category-item="${category}"]`);
    await expect(item.getByTestId('best-card-quota-bar')).toContainText(expectedText, { timeout: 10000 });
  },
);

When(
  'I click {string} on the {string} inline quota',
  async function (buttonText: string, category: string) {
    const item = this.page.locator(`.best-card-item[data-category-item="${category}"]`);
    const btn = item.getByTestId('best-card-quota-bar').getByRole('button', { name: buttonText });
    await btn.click();
  },
);

Then(
  'the {string} recommendation should show the cap-full note for {string}',
  async function (category: string, cardLabel: string) {
    const item = this.page.locator(`.best-card-item[data-category-item="${category}"]`);
    const note = item.getByTestId('capped-bypass-note');
    await expect(note).toBeVisible({ timeout: 10000 });
    await expect(note).toContainText(`Cap full on ${cardLabel}`);
  },
);

When('I click the {string} recommendation row', async function (category: string) {
  const row = this.page.locator(`.best-card-row[data-category="${category}"]`);
  await row.click();
  await this.page.waitForURL(/\/card\/\d+/);
});

Then('I should be on the card detail page for {string}', async function (expectedName: string) {
  const detail = this.page.getByTestId('card-detail-pane');
  await expect(detail).toBeVisible({ timeout: 10000 });
  await expect(detail).toContainText(expectedName);
});

When('I mark the {string} quota full on the card detail page', async function (capGroup: string) {
  const btn = this.page.getByTestId(`quota-mark-full-${capGroup}`);
  await btn.click();
  const pool = this.page.locator(`[data-testid="quota-pool-item"][data-cap-group="${capGroup}"]`);
  await expect(pool.getByTestId('quota-full-badge')).toBeVisible({ timeout: 5000 });
});

Then(
  'I should see the earning quotas section with pool {string} showing {string}',
  async function (capGroup: string, expectedProgress: string) {
    const section = this.page.getByTestId('spending-quotas-section');
    await expect(section).toBeVisible({ timeout: 10000 });
    const pool = section.locator(`[data-testid="quota-pool-item"][data-cap-group="${capGroup}"]`);
    await expect(pool.getByTestId('quota-progress-text')).toHaveText(expectedProgress);
  },
);

When('I enter {string} for the {string} quota and save', async function (amount: string, capGroup: string) {
  const input = this.page.getByTestId(`quota-input-${capGroup}`);
  await input.fill(amount);
  const saveBtn = this.page.getByTestId(`quota-save-${capGroup}`);
  await saveBtn.click();
});

Then(
  'the {string} quota should show the {string} badge',
  async function (capGroup: string, badgeText: string) {
    const pool = this.page.locator(`[data-testid="quota-pool-item"][data-cap-group="${capGroup}"]`);
    await expect(pool.getByTestId('quota-full-badge')).toHaveText(badgeText, { timeout: 5000 });
  },
);

Then(
  'the {string} card tile should show quota badge {string}',
  async function (cardName: string, badgeText: string) {
    const tile = this.page.locator('.card-tile').filter({ hasText: cardName }).first();
    await expect(tile.getByTestId('card-tile-quota-badge')).toHaveText(badgeText, { timeout: 5000 });
  },
);

When(
  'I open the inline quota editor on {string} and type {string} without saving',
  async function (category: string, draftValue: string) {
    const item = this.page.locator(`.best-card-item[data-category-item="${category}"]`);
    await item.getByTestId('inline-quota-edit').click();
    const input = item.getByTestId('inline-quota-input');
    await expect(input).toBeVisible({ timeout: 5000 });
    await input.fill(draftValue);
  },
);

Then('the inline quota editor on {string} should be closed', async function (category: string) {
  const item = this.page.locator(`.best-card-item[data-category-item="${category}"]`);
  await expect(item.getByTestId('inline-quota-input')).toHaveCount(0);
});

When('I select {string} as the Bilt Obsidian 3x bonus category', async function (choice: string) {
  const testId = choice.toLowerCase() === 'grocery' ? 'select-bonus-grocery' : 'select-bonus-dining';
  await this.page.getByTestId(testId).click();
});

When('I delete the {string} card and attempt a stale quota write for it', async function (cardName: string) {
  const deletedCardId = await this.page.evaluate(async (name: string) => {
    const w = window as unknown as {
      db: typeof db;
      upsertSpendingQuota: (params: {
        cardId: number;
        capGroup: string;
        capPeriod: 'quarterly' | 'monthly' | 'annual';
        capAmount: number;
        spentAmount: number;
      }) => Promise<number | undefined>;
    };
    const cards = await w.db.cards.toArray();
    const target = cards.find(c =>
      name.toLowerCase().includes('freedom') ? c.cardTemplateId === 'chase-freedom' : c.cardTemplateId === name,
    );
    if (!target?.id) throw new Error(`Could not find card ${name}`);
    const id = target.id;
    await w.db.transaction(
      'rw',
      [w.db.cards, w.db.signupBonuses, w.db.perks, w.db.quarterlyRewards, w.db.spendingQuotas],
      async () => {
        await w.db.spendingQuotas.where('cardId').equals(id).delete();
        await w.db.quarterlyRewards.where('cardId').equals(id).delete();
        await w.db.perks.where('cardId').equals(id).delete();
        await w.db.signupBonuses.where('cardId').equals(id).delete();
        await w.db.cards.delete(id);
      },
    );
    await w.upsertSpendingQuota({
      cardId: id,
      capGroup: 'rotating-quarterly',
      capPeriod: 'quarterly',
      capAmount: 1500,
      spentAmount: 750,
    });
    return id;
  }, cardName);
  expect(deletedCardId).toBeGreaterThan(0);
});

Then('the database should have {int} spending quotas', async function (expectedCount: number) {
  const count = await this.page.evaluate(async () => {
    const database = (window as unknown as { db: typeof db }).db;
    return database.spendingQuotas.count();
  });
  expect(count).toBe(expectedCount);
});

When('I update the {string} opening date to {string}', async function (cardName: string, newOpenedDate: string) {
  await this.page.evaluate(
    async ({ name, openedDate }) => {
      const w = window as unknown as {
        db: typeof db;
        updateCard: (cardId: number, updates: { openedDate?: string }) => Promise<void>;
      };
      const cards = await w.db.cards.toArray();
      const target = cards.find(c =>
        name.toLowerCase().includes('ink business cash') ? c.cardTemplateId === 'chase-ink-cash' : c.cardTemplateId === name,
      );
      if (!target?.id) throw new Error(`Could not find card ${name}`);
      await w.updateCard(target.id, { openedDate });
    },
    { name: cardName, openedDate: newOpenedDate },
  );
});

Given(
  'the {string} card has a maxed {string} quota in period {string}',
  async function (cardName: string, capGroup: string, periodKey: string) {
    await this.page.evaluate(
      async ({ name, group, key }) => {
        const database = (window as unknown as { db: typeof db }).db;
        const cards = await database.cards.toArray();
        const target = cards.find(c =>
          name.toLowerCase().includes('ink business cash') ? c.cardTemplateId === 'chase-ink-cash' : c.cardTemplateId === name,
        );
        if (!target?.id) throw new Error(`Could not find card ${name}`);
        await database.spendingQuotas.add({
          cardId: target.id,
          capGroup: group,
          capPeriod: 'annual',
          periodKey: key,
          capAmount: 25000,
          spentAmount: 25000,
          updatedAt: '2027-07-14T12:00:00.000Z',
        });
      },
      { name: cardName, group: capGroup, key: periodKey },
    );
  },
);

Then(
  'writing a quota for {string} with stale periodKey {string} should fail without saving',
  async function (cardName: string, stalePeriodKey: string) {
    const result = await this.page.evaluate(
      async ({ name, key }) => {
        const w = window as unknown as {
          db: typeof db;
          upsertSpendingQuota: (params: {
            cardId: number;
            capGroup: string;
            capPeriod: 'quarterly' | 'monthly' | 'annual';
            capAmount: number;
            spentAmount: number;
            periodKey?: string;
          }) => Promise<number | undefined>;
        };
        const cards = await w.db.cards.toArray();
        const target = cards.find(c =>
          name.toLowerCase().includes('freedom') ? c.cardTemplateId === 'chase-freedom' : c.cardTemplateId === name,
        );
        if (!target?.id) throw new Error(`Could not find card ${name}`);
        let errorMessage = '';
        try {
          await w.upsertSpendingQuota({
            cardId: target.id,
            capGroup: 'rotating-quarterly',
            capPeriod: 'quarterly',
            capAmount: 1500,
            spentAmount: 1200,
            periodKey: key,
          });
        } catch (err) {
          errorMessage = err instanceof Error ? err.message : String(err);
        }
        const count = await w.db.spendingQuotas.count();
        return { errorMessage, count };
      },
      { name: cardName, key: stalePeriodKey },
    );
    expect(result.errorMessage).toContain('Quota period changed');
    expect(result.count).toBe(0);
  },
);

When(
  'the underlying effective date advances to {string} without re-rendering',
  async function (nextDate: string) {
    await this.page.evaluate((dateStr: string) => {
      const [y, m, d] = dateStr.split('-').map(Number);
      (window as unknown as { __mockDate?: Date }).__mockDate = new Date(y, m - 1, d, 0, 0, 5);
      sessionStorage.setItem('mock_date', dateStr);
    }, nextDate);
  },
);

Then('I should see the toast message {string}', async function (expectedText: string) {
  await expect(this.page.locator('.toast')).toContainText(expectedText, { timeout: 5000 });
});
