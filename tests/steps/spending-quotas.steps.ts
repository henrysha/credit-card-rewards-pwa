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
