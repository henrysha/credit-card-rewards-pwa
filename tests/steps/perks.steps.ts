import { Given, When, Then } from '@cucumber/cucumber';
import { expect } from '@playwright/test';

Given('the saved Venture card was opened on {string} with the stays credit', async function (openedDate: string) {
  // Simulate a card added before the $300 stays credit retired: backdate the
  // opening date and insert the perk row addCard would have created then.
  await this.page.evaluate(async (opened: string) => {
    const db = (window as unknown as { db: {
      cards: { toArray: () => Promise<{ id?: number; cardTemplateId: string; status: string }[]>; update: (id: number, data: Record<string, unknown>) => Promise<void> };
      perks: { toArray: () => Promise<{ perkTemplateId: string }[]>; add: (data: Record<string, unknown>) => Promise<unknown> };
    } }).db;
    if (!db) throw new Error('Database not found on window');
    const cards = await db.cards.toArray();
    const card = cards.find(c => c.cardTemplateId === 'capital-one-venture' && c.status === 'active');
    if (!card?.id) throw new Error('No active Capital One Venture card found');
    await db.cards.update(card.id, { openedDate: opened });
    const existing = await db.perks.toArray();
    if (!existing.some(p => p.perkTemplateId === 'cov-travel-credit')) {
      await db.perks.add({
        cardId: card.id,
        perkTemplateId: 'cov-travel-credit',
        perkName: '$300 Capital One Travel "Stays" Credit',
        category: 'travel-credit',
        used: false,
        active: true,
        currentPeriodStart: opened,
        currentPeriodEnd: '9999-12-31',
        renewalPeriod: 'one-time',
        annualValue: 300,
      });
    }
  }, openedDate);
});

When('I toggle the {string} perk', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await perkItem.locator('.perk-checkbox').click();
  await this.page.waitForTimeout(300);
});

Then('the {string} perk should have an Activate button', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await expect(perkItem.getByRole('button', { name: 'Activate', exact: true })).toBeVisible({ timeout: 5000 });
});

When('I activate the {string} perk', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await perkItem.getByRole('button', { name: 'Activate', exact: true }).click();
  await this.page.waitForTimeout(300);
});

Then('the {string} perk should not have an Activate button', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await expect(perkItem.getByRole('button', { name: 'Activate', exact: true })).toHaveCount(0, { timeout: 5000 });
});

Then('the {string} perk should have a Deactivate button', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await expect(perkItem.getByRole('button', { name: 'Deactivate', exact: true })).toBeVisible({ timeout: 5000 });
});

When('I deactivate the {string} perk', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await perkItem.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await this.page.waitForTimeout(300);
});

When('the saved {string} perk is inactive', async function (perkName: string) {
  const updated = await this.page.evaluate(async (name: string) => {
    const { db } = window as unknown as { db: typeof import('../../src/db/database').db };
    return db.perks.filter(perk => perk.perkName === name).modify({ active: false });
  }, perkName);
  expect(updated).toBe(1);
});

Then('the {string} perk should not have a Deactivate button', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await expect(perkItem.getByRole('button', { name: 'Deactivate', exact: true })).toHaveCount(0, { timeout: 5000 });
});

Then('the {string} perk should be marked as used', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await expect(perkItem.locator('.perk-checkbox.checked')).toBeVisible({ timeout: 5000 });
});

Then('I should see an unclaimed value badge', async function () {
  await expect(this.page.getByText(/\$\d+.*unclaimed/, { exact: false })).toBeVisible({ timeout: 5000 });
});

Then('I should see {string} on the perks page', async function (text: string) {
  await expect(this.page.getByText(text, { exact: false }).first()).toBeVisible({ timeout: 5000 });
});

Then('I should see an unclaimed total value', async function () {
  await expect(this.page.getByText(/\$\d+.*unclaimed/i, { exact: false })).toBeVisible({ timeout: 5000 });
});

Then('I should see no perks listed', async function () {
  const perkItems = this.page.locator('.perk-item');
  const count = await perkItems.count();
  if (count > 0) {
    const noPerkMsg = this.page.getByText(/no perks|no cards|add a card/i);
    const msgCount = await noPerkMsg.count();
    expect(count === 0 || msgCount > 0).toBeTruthy();
  }
});

Then('the {string} perk should expire on {string}', async function (perkName: string, expectedDateStr: string) {
  const perkEnd = await this.page.evaluate(async (name: string) => {
    const db = (window as unknown as { db: { perks: { toArray: () => Promise<{ perkName: string; currentPeriodEnd: string }[]> } } }).db;
    const allPerks = await db.perks.toArray();
    const perk = allPerks.find((p: { perkName: string }) => p.perkName === name);
    return perk?.currentPeriodEnd;
  }, perkName);

  let expectedDate = expectedDateStr;
  const now = new Date();
  const fmt = (d: Date) => d.toISOString().split('T')[0];
  const lower = expectedDateStr.toLowerCase();
  if (lower.includes('end of the year') || lower.includes('end of year')) {
    expectedDate = fmt(new Date(now.getFullYear(), 11, 31));
  } else if (lower.includes('end of the current half') || lower.includes('end of half') || lower.includes('semi-annual')) {
    const h = now.getMonth() < 6 ? 5 : 11;
    expectedDate = fmt(new Date(now.getFullYear(), h + 1, 0));
  } else if (lower.includes('end of the current month') || lower.includes('end of month')) {
    expectedDate = fmt(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  } else if (lower.includes('end of the current quarter') || lower.includes('end of quarter')) {
    const q = Math.floor(now.getMonth() / 3) * 3 + 2;
    expectedDate = fmt(new Date(now.getFullYear(), q + 1, 0));
  }

  expect(perkEnd).toBe(expectedDate);
});

When('the renewal period for {string} expires', async function (perkName: string) {
  // Backdate the perk's currentPeriodEnd in IndexedDB so refreshExpiredPerks picks it up
  await this.page.evaluate(async (name: string) => {
    const db = (window as unknown as { db: { perks: { toArray: () => Promise<{ perkName: string; id?: number }[]>; update: (id: number, data: Record<string, unknown>) => Promise<void> } } }).db;
    if (!db) throw new Error('Database not found on window');
    const allPerks = await db.perks.toArray();
    const perk = allPerks.find((p: { perkName: string; id?: number }) => p.perkName === name);
    if (!perk?.id) throw new Error(`Perk "${name}" not found in DB`);
    // Set the period end to yesterday
    const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
    await db.perks.update(perk.id, { currentPeriodEnd: yesterday });
  }, perkName);
});

When('the app refreshes expired perks', async function () {
  await this.page.evaluate(async () => {
    const refreshExpiredPerks = (window as unknown as { refreshExpiredPerks: () => Promise<void> }).refreshExpiredPerks;
    if (!refreshExpiredPerks) throw new Error('refreshExpiredPerks not found on window');
    
    interface PerkData { perkTemplateId: string; perkName: string; used: boolean; currentPeriodEnd: string; }
    const db = (window as unknown as { db: { perks: { toArray: () => Promise<PerkData[]> } } }).db;
    if (!db) throw new Error('Database not found on window');

    const before = await db.perks.toArray();
    await refreshExpiredPerks();
    const after = await db.perks.toArray();
    
    return {
      before: before.filter((p: PerkData) => p.perkTemplateId === 'csr-travel-credit').map((p: PerkData) => ({ name: p.perkName, used: p.used, end: p.currentPeriodEnd })),
      after: after.filter((p: PerkData) => p.perkTemplateId === 'csr-travel-credit').map((p: PerkData) => ({ name: p.perkName, used: p.used, end: p.currentPeriodEnd }))
    };
  });
});

Then('the {string} perk should not be marked as used', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  // The checkbox should NOT have the 'checked' class
  await expect(perkItem.locator('.perk-checkbox:not(.checked)')).toBeVisible({ timeout: 5000 });
});

When('the master catalog\'s {string} is renamed to {string}', async function (oldName: string, newName: string) {
  await this.page.evaluate(async (args: { oldName: string, newName: string }) => {
    const templates = (window as unknown as { cardTemplates: { perks: { name: string }[] }[] }).cardTemplates;
    if (!templates) throw new Error('cardTemplates not found on window');
    let found = false;
    for (const t of templates) {
      const perk = t.perks.find((p: { name: string }) => p.name === args.oldName);
      if (perk) {
        perk.name = args.newName;
        found = true;
      }
    }
    if (!found) throw new Error(`Perk ${args.oldName} not found in catalog`);
  }, { oldName, newName });
});

When('a {string} perk is added to the {string} catalog template', async function (perkName: string, cardName: string) {
  await this.page.evaluate(async (args: { perkName: string, cardName: string }) => {
    const templates = (window as unknown as { cardTemplates: { name: string, perks: unknown[] }[] }).cardTemplates;
    if (!templates) throw new Error('cardTemplates not found on window');
    const card = templates.find((c: { name: string }) => c.name === args.cardName);
    if (!card) throw new Error(`Card ${args.cardName} not found`);
    card.perks.push({
      id: `fake-perk-${Date.now()}`,
      name: args.perkName,
      description: 'A fake perk for testing',
      category: 'other',
      annualValue: 50,
      renewalPeriod: 'annual',
    });
  }, { perkName, cardName });
});

When('the app syncs catalog perks', async function () {
  await this.page.evaluate(async () => {
    const syncCardPerks = (window as unknown as { syncCardPerks: () => Promise<void> }).syncCardPerks;
    if (!syncCardPerks) throw new Error('syncCardPerks not found on window');
    await syncCardPerks();
  });
});

Then('I should not see {string} in the perks list', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await expect(perkItem).toHaveCount(0, { timeout: 5000 });
});

When('I click the info icon for the {string} perk', async function (perkName: string) {
  const perkItem = this.page.locator('.perk-item').filter({ hasText: perkName });
  await perkItem.locator('.info-btn').click();
});

Then('I should see the perk details modal for {string}', async function (perkName: string) {
  const modal = this.page.locator('.modal-content');
  await expect(modal).toBeVisible({ timeout: 5000 });
  await expect(modal.locator('h3')).toHaveText(perkName);
});

Then('I should see {string} in the modal', async function (text: string) {
  const modal = this.page.locator('.modal-content');
  await expect(modal.getByText(text, { exact: false })).toBeVisible({ timeout: 5000 });
});

Then('I should see a link to {string} in the modal', async function (url: string) {
  const modal = this.page.locator('.modal-content');
  const link = modal.locator(`a[href="${url}"]`);
  await expect(link).toBeVisible({ timeout: 5000 });
});

When('I click the close button on the perk details modal', async function () {
  const modal = this.page.locator('.modal-content');
  await modal.getByRole('button', { name: 'Close' }).click();
});

Then('the perk details modal should be closed', async function () {
  const modal = this.page.locator('.modal-content');
  await expect(modal).not.toBeVisible({ timeout: 5000 });
});

When('the perk {string} has active set to undefined in DB', async function (name: string) {
  await this.page.evaluate(async (perkName: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (window as unknown as { db: any }).db;
    const allPerks = await db.perks.toArray();
    const perk = allPerks.find(p => p.perkName === perkName);
    if (!perk) throw new Error('Perk ' + perkName + ' not found');
    const p = await db.perks.get(perk.id);
    delete p.active;
    await db.perks.put(p);
  }, name);
});


Then('the perk {string} active status in DB should be {string}', async function (name: string, expected: string) {
  const active = await this.page.evaluate(async (perkName: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = (window as unknown as { db: any }).db;
    const allPerks = await db.perks.toArray();
    const perk = allPerks.find(p => p.perkName === perkName);
    return perk ? String(perk.active) : 'not found';
  }, name);
  expect(active).toBe(expected);
});

Given('the saved {string} card was opened on {string}', async function (cardName: string, openedDate: string) {
  await this.page.evaluate(async ({ name, opened }: { name: string; opened: string }) => {
    const w = window as unknown as {
      db: {
        cards: { toArray: () => Promise<{ id?: number; cardTemplateId: string; status: string }[]>; update: (id: number, data: Record<string, unknown>) => Promise<void> };
      };
      cardTemplates: { id: string; name: string }[];
    };
    const template = w.cardTemplates.find(c => c.name === name);
    if (!template) throw new Error(`No catalog card named ${name}`);
    const card = (await w.db.cards.toArray()).find(c => c.cardTemplateId === template.id && c.status === 'active');
    if (!card?.id) throw new Error(`No active saved ${name} card found`);
    await w.db.cards.update(card.id, { openedDate: opened });
  }, { name: cardName, opened: openedDate });
});

Given('the saved {string} perk is marked used', async function (perkId: string) {
  await this.page.evaluate(async (id: string) => {
    const db = (window as unknown as { db: { perks: { toArray: () => Promise<{ id?: number; perkTemplateId: string }[]>; update: (id: number, data: Record<string, unknown>) => Promise<void> } } }).db;
    const perk = (await db.perks.toArray()).find(p => p.perkTemplateId === id);
    if (!perk?.id) throw new Error(`Saved perk ${id} not found`);
    await db.perks.update(perk.id, { used: true, usedDate: new Date().toISOString().split('T')[0] });
  }, perkId);
});

Then('the saved {string} perk should be {string} with period {string} to {string}', async function (perkId: string, state: string, start: string, end: string) {
  await expect.poll(() => this.page.evaluate(async (id: string) => {
    const db = (window as unknown as { db: { perks: { toArray: () => Promise<{ perkTemplateId: string; used: boolean; currentPeriodStart: string; currentPeriodEnd: string }[]> } } }).db;
    const perk = (await db.perks.toArray()).find(p => p.perkTemplateId === id);
    return perk ? `${perk.used ? 'used' : 'unused'} ${perk.currentPeriodStart} ${perk.currentPeriodEnd}` : 'missing';
  }, perkId)).toBe(`${state} ${start} ${end}`);
});
