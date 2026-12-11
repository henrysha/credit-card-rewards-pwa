import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { expect, type Page } from '@playwright/test';
import type { db } from '../../src/db/database';
import type { UserCard } from '../../src/db/types';

const overview = (page: Page) => page.getByRole('region', { name: 'Annual Fees', exact: true });

Given('the following accounts are saved for the annual fee overview:', async function (table: DataTable) {
  const cards = table.hashes().map(row => ({
    cardTemplateId: row.template,
    nickname: row.nickname,
    status: row.status as UserCard['status'],
    annualFeeDate: row['fee date'],
    openedDate: '2024-01-01',
  }));
  await this.page.evaluate(async rows => {
    const database = (window as unknown as { db: typeof db }).db;
    await database.cards.bulkAdd(rows);
  }, cards);
});

Then('the annual fee overview should show {string}', async function (text: string) {
  await expect(overview(this.page).getByText(text, { exact: true })).toBeVisible();
});

Then('the annual fee overview should show {string} and {string}', async function (first: string, second: string) {
  await expect(overview(this.page)).toContainText(first);
  await expect(overview(this.page).getByText(second, { exact: true })).toBeVisible();
});

When('I expand the annual fee timeline', async function () {
  await overview(this.page).getByText('Fee timeline & card breakdown', { exact: true }).click();
});

Then('the fee timeline should show {string}', async function (text: string) {
  const timeline = overview(this.page).getByRole('list', { name: /expected fees by month/i });
  await expect(timeline.getByRole('listitem').filter({ hasText: text })).toBeVisible();
});

Then('the fee breakdown should list {string} with {string} and {string}', async function (name: string, amount: string, date: string) {
  const card = overview(this.page).getByRole('listitem').filter({ has: this.page.getByRole('link', { name, exact: true }) });
  await expect(card.getByText(amount, { exact: true })).toBeVisible();
  await expect(card.getByText(date, { exact: true })).toBeVisible();
});

Then('the fee breakdown should exclude {string} and {string}', async function (first: string, second: string) {
  await expect(overview(this.page).getByRole('link', { name: first, exact: true })).toHaveCount(0);
  await expect(overview(this.page).getByRole('link', { name: second, exact: true })).toHaveCount(0);
});
