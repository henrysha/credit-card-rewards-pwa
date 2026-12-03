import { Given, When, Then } from '@cucumber/cucumber';
import { expect } from '@playwright/test';
import type { db } from '../../src/db/database';

Given('my wallet has a {string} opened on {string}', async function (cardName: string, openedDate: string) {
  await this.page.evaluate(async ({ name, opened }) => {
    const templates = (window as unknown as { cardTemplates: Array<{ id: string; name: string }> }).cardTemplates;
    const template = templates.find(t => t.name === name);
    if (!template) throw new Error(`Template not found: ${name}`);
    const database = (window as unknown as { db: typeof db }).db;
    await database.cards.add({
      cardTemplateId: template.id,
      openedDate: opened,
      annualFeeDate: '2027-12-31',
      status: 'active',
    });
  }, { name: cardName, opened: openedDate });
});

Given('my wallet has a completed welcome bonus for {string} on {string}', async function (cardName: string, completedDate: string) {
  await this.page.evaluate(async ({ name, completed }) => {
    const templates = (window as unknown as { cardTemplates: Array<{ id: string; name: string }> }).cardTemplates;
    const template = templates.find(t => t.name === name);
    if (!template) throw new Error(`Template not found: ${name}`);
    const database = (window as unknown as { db: typeof db }).db;
    const cards = await database.cards.where('cardTemplateId').equals(template.id).toArray();
    const cardId = cards[cards.length - 1]?.id ?? 1;
    await database.signupBonuses.add({
      cardId,
      cardTemplateId: template.id,
      targetSpend: 4000,
      currentSpend: 4000,
      deadline: completed,
      bonusPoints: 75000,
      bonusUnit: 'points',
      completed: true,
      completedDate: completed,
    });
  }, { name: cardName, completed: completedDate });
});

When('I check bonus eligibility for {string}', async function (cardName: string) {
  const result = await this.page.evaluate(async (name: string) => {
    const templates = (window as unknown as { cardTemplates: Array<{ id: string; name: string }> }).cardTemplates;
    const template = templates.find(t => t.name === name);
    if (!template) throw new Error(`Template not found: ${name}`);
    return (window as unknown as { getSignupBonusEligibility: (id: string) => Promise<{ eligible: boolean; history: Array<{ cardTemplateId: string }> }> }).getSignupBonusEligibility(template.id);
  }, cardName);
  (this as unknown as { bonusEligibility: typeof result }).bonusEligibility = result;
});

Then('the SKYPASS bonus should be marked ineligible', async function () {
  expect((this as unknown as { bonusEligibility: { eligible: boolean } }).bonusEligibility.eligible).toBe(false);
});

Then('the tracked offer eligibility should be {string}', function (status: string) {
  expect((this as unknown as { bonusEligibility: { eligible: boolean } }).bonusEligibility.eligible).toBe(status === 'clear');
});

Then('the SKYPASS family history should include {string}', async function (cardName: string) {
  const result = (this as unknown as { bonusEligibility: { history: Array<{ cardTemplateId: string }> } }).bonusEligibility;
  const names = await this.page.evaluate((history: Array<{ cardTemplateId: string }>) => {
    const templates = (window as unknown as { cardTemplates: Array<{ id: string; name: string }> }).cardTemplates;
    return history.map(card => templates.find(t => t.id === card.cardTemplateId)?.name);
  }, result.history);
  expect(names).toContain(cardName);
});

Then(/^I should see "([^"]*)" as the 5\/24 count$/, async function (count: string) {
  // The churning page shows the count as a large number + /5 as text-muted
  await expect(this.page.getByText(count, { exact: false }).first()).toBeVisible({ timeout: 5000 });
});

Then('I should see {string} issuer section', async function (issuer: string) {
  // Each issuer is rendered as an h3 within a glass-card
  await expect(this.page.locator('h3').filter({ hasText: issuer })).toBeVisible({ timeout: 5000 });
});

Then('I should see {string} for Chase', async function (status: string) {
  // The Chase issuer section is a glass-card that contains "Chase" heading and an "Eligible"/"Ineligible" badge
  const chaseSection = this.page.locator('.glass-card').filter({ hasText: 'Chase' }).first();
  await expect(chaseSection.getByText(status, { exact: false })).toBeVisible({ timeout: 5000 });
});

Then('I should see {string} for U.S. Bank', async function (status: string) {
  const bankSection = this.page.locator('.glass-card').filter({ hasText: 'U.S. Bank' }).first();
  await expect(bankSection.getByText(status, { exact: true })).toBeVisible({ timeout: 5000 });
});

Then('I should see {string} rule', async function (rule: string) {
  // Rule names are shown in .rule-name elements
  await expect(this.page.getByText(rule, { exact: false }).first()).toBeVisible({ timeout: 5000 });
});

Then('the 5\\/24 section should show {string}', async function (text: string) {
  const hero = this.page.locator('.churning-hero-card');
  await expect(hero.getByText(text, { exact: false })).toBeVisible({ timeout: 5000 });
});

Then('the 5\\/24 section should not show {string}', async function (text: string) {
  const hero = this.page.locator('.churning-hero-card');
  await expect(hero.getByText(text, { exact: false })).toHaveCount(0);
});

Then('the {string} issuer badge should be {string}', async function (issuer: string, badgeText: string) {
  const issuerSection = this.page.locator('.glass-card').filter({ has: this.page.locator('h3', { hasText: issuer }) }).first();
  const headerBadge = issuerSection.locator('> div').first().locator('.badge');
  await expect(headerBadge).toHaveText(badgeText, { timeout: 5000 });
});

Then('the {string} issuer badge should not be {string}', async function (issuer: string, badgeText: string) {
  const issuerSection = this.page.locator('.glass-card').filter({ has: this.page.locator('h3', { hasText: issuer }) }).first();
  const headerBadge = issuerSection.locator('> div').first().locator('.badge');
  await expect(headerBadge).not.toHaveText(badgeText);
});

Then('the {string} rule should show {string}', async function (ruleName: string, text: string) {
  const ruleCard = this.page.locator('.rule-card').filter({ has: this.page.locator('.rule-name', { hasText: ruleName }) }).first();
  await expect(ruleCard.getByText(text, { exact: false })).toBeVisible({ timeout: 5000 });
});

Then('the {string} rule in {string} should show {string}', async function (ruleName: string, issuer: string, text: string) {
  const issuerSection = this.page.locator('.glass-card').filter({ has: this.page.locator('h3', { hasText: issuer }) }).first();
  const ruleCard = issuerSection.locator('.rule-card').filter({ has: this.page.locator('.rule-name', { hasText: ruleName }) }).first();
  await expect(ruleCard.getByText(text, { exact: false })).toBeVisible({ timeout: 5000 });
});

Then('the {string} rule in {string} should not show {string}', async function (ruleName: string, issuer: string, text: string) {
  const issuerSection = this.page.locator('.glass-card').filter({ has: this.page.locator('h3', { hasText: issuer }) }).first();
  const ruleCard = issuerSection.locator('.rule-card').filter({ has: this.page.locator('.rule-name', { hasText: ruleName }) }).first();
  await expect(ruleCard.getByText(text, { exact: false })).toHaveCount(0);
});
