import { test as base, expect, type Page, type Locator, type BrowserContext } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { resolve } from 'node:path';

declare global {
  // Foundry's runtime globals on `window`. Declared `any` — specs reach into them loosely
  // and the foundry-pf2e typings aren't on the e2e tsconfig's `types`.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, no-var
  var game: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, no-var
  var ui: any;
}

export const MODULE_ID = 'pf2e-creature-crispr';

/** Drive Foundry's /join screen to log this context in as a specific user. */
export async function joinAs(page: Page, userId: string, password = ''): Promise<void> {
  await page.goto('/join');
  // Foundry 14.371 renamed the join form's user field from `userid` to `userId`.
  await page.selectOption('select[name="userId"]', userId);
  if (password) await page.fill('input[name="password"]', password);
  await Promise.all([
    page.waitForURL(/\/game\b/, { timeout: 30_000 }),
    page.click('button[name="join"]'),
  ]);
  await waitForGameReady(page);
}

/**
 * Name the actual reason /join has no active world, instead of guessing. Three known causes,
 * each observed at least once: the license screen (hostname drift — 2026-07-19), a world that
 * needs migration (bounced to /setup), and a foreign harness holding the port
 * (reuseExistingServer can't tell whose Foundry answered — the sibling repos share this setup).
 */
async function diagnoseJoinFailure(page: Page, view: string | null): Promise<string> {
  // /join renders the same "no active game session" page whether the world merely didn't launch
  // or the server never got past licensing — /license is the discriminator: it shows the EULA/key
  // form when stuck and redirects away otherwise. Navigating is fine; we're aborting anyway.
  const licenseForm = page.locator('#eula-form, #eula-agree, input[name="licenseKey"]');
  let onLicenseScreen = (await licenseForm.count()) > 0;
  if (!onLicenseScreen) {
    try {
      await page.goto('/license', { waitUntil: 'domcontentloaded' });
      // The form is an ApplicationV2 render, not server HTML — give it a bounded beat to appear.
      await licenseForm.first().waitFor({ state: 'attached', timeout: 5_000 }).catch(() => {});
      onLicenseScreen = (await licenseForm.count()) > 0;
    } catch {
      /* unreachable server — fall through to the generic message */
    }
  }
  if (onLicenseScreen) {
    let signedHost: string | undefined;
    try {
      signedHost = JSON.parse(
        readFileSync(resolve('test/foundry-data/Config/license.json'), 'utf8'),
      ).host;
    } catch {
      /* diagnosis stays generic */
    }
    const current = hostname();
    if (signedHost && signedHost !== current) {
      return (
        `Foundry is stuck on its license screen: the license is signed for host "${signedHost}" but this ` +
        `machine currently reports "${current}" — macOS hostname drift (DHCP). ` +
        `Fix durably with \`sudo scutil --set HostName ${signedHost}\`, or open the harness's /license ` +
        `page and click Agree to re-sign for this boot.`
      );
    }
    return (
      'Foundry is stuck on its license screen — the copied license did not verify. Complete the /license ' +
      'page once (or launch the desktop Foundry to refresh Config/license.json), then re-run.'
    );
  }
  if (view === 'setup') {
    return (
      'Foundry bounced to /setup — the requested world did not auto-launch. It likely needs migration ' +
      '(older core/system than the running build); launch it once in your desktop Foundry, then re-run. ' +
      'Or set TEST_WORLD to a world already on the current core/system version.'
    );
  }
  return `No active world at this port (Foundry view: "${view}").`;
}

/** Join as the world's first GM (role ≥ 4). The test worlds use password-less users. */
export async function joinAsFirstGm(page: Page): Promise<void> {
  await page.goto('/join');
  await page.waitForLoadState('networkidle');
  const state = await page.evaluate(() => {
    const g = (window as any).game;
    return {
      view: g?.view ?? null,
      world: g?.world?.id ?? null,
      gmId: (Array.from(g?.users?.values?.() ?? []) as any[]).find((u) => u.role >= 4)?.id ?? null,
    };
  });
  if (state.view !== 'join' || !state.world) {
    throw new Error(await diagnoseJoinFailure(page, state.view));
  }
  const expectedWorld = process.env.TEST_WORLD ?? 'pf2e-tesbed';
  if (state.world !== expectedWorld) {
    throw new Error(
      `The Foundry on this port is serving world "${state.world}", not "${expectedWorld}" — probably ` +
        `another repo's harness holds the port (reuseExistingServer adopted it). Stop that instance or ` +
        `run this suite on its own TEST_FOUNDRY_PORT.`,
    );
  }
  if (!state.gmId) throw new Error(`World "${state.world}" has no password-less GM user (role ≥ 4) on /join`);
  await joinAs(page, state.gmId);
}

/** Wait for `game.ready === true`. */
export async function waitForGameReady(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as any).game?.ready === true, undefined, { timeout: 30_000 });
}

/**
 * Wait for the module's public API to be live: `game.modules.get(MODULE_ID).api.open`, set in
 * the `ready` hook (src/index.ts). Vite-built bundles resolve fast, but give it headroom.
 */
export async function waitForCrisprReady(page: Page): Promise<void> {
  await page.waitForFunction(
    (id) => !!(window as any).game?.modules?.get(id)?.api?.open,
    MODULE_ID,
    { timeout: 60_000 },
  );
}

/** Stable element/instance id of the builder ApplicationV2 (CreatureCrisprApp DEFAULT_OPTIONS.id). */
export const BUILDER_ID = `${MODULE_ID}-builder`;

/**
 * Leave an open editor for the list view. Cancel raises a modal discard confirm when the edit is
 * dirty (CreatureEditor.handleCancel → editorStore.confirmDiscardIfDirty), so answer whichever of
 * the two outcomes the click actually produces.
 */
async function cancelActiveEditor(page: Page, win: Locator): Promise<void> {
  await win.locator('.editor-header .btn-secondary', { hasText: 'Cancel' }).click();
  const discard = page.locator('dialog.dialog button', { hasText: 'Discard' });
  const list = win.locator('.creature-list-view');
  await expect(discard.or(list).first()).toBeVisible();
  if (await discard.count()) await discard.click();
  await list.waitFor({ state: 'visible' });
}

/**
 * Open the builder via the public API and wait for the workspace to render. Closes any prior
 * instance first — `gmPage` is worker-scoped, so a window left open by an earlier test would
 * otherwise linger (and duplicate the fixed element id).
 */
export async function openBuilder(page: Page): Promise<void> {
  const win = page.locator(`#${BUILDER_ID}`);
  // CreatureCrisprApp.close() shares the editor's dirty guard, so closing a window a prior spec
  // left mid-edit parks the close() promise on a modal confirm that nothing here can answer while
  // it is awaited in-page. Clear the editor through the UI first, which also lets _preClose reset
  // the module-level editorStore (it outlives the app) so the reopened window shows the list.
  if (await win.locator('.editor-header').count()) await cancelActiveEditor(page, win);

  await page.evaluate(async (appId) => {
    const existing = (window as any).foundry?.applications?.instances?.get?.(appId);
    if (existing) await existing.close();
    const id = appId.replace(/-builder$/, '');
    (window as any).game.modules.get(id).api.open();
  }, BUILDER_ID);
  await win.locator('.creature-workspace').waitFor({ state: 'visible' });
  if (await win.locator('.editor-header').count()) await cancelActiveEditor(page, win);
}

type WorkerFixtures = {
  gmContext: BrowserContext;
  gmPage: Page;
};

/**
 * `gmPage` — a worker-scoped context logged into the test world as the first GM, with the
 * module's API ready. Worker scope means one login for the whole suite (workers: 1); per-test
 * isolation comes from each spec creating throwaway `__e2e_`-named actors and deleting them in
 * afterEach, not from tearing down the browser.
 */
export const test = base.extend<object, WorkerFixtures>({
  gmContext: [
    async ({ browser }, use) => {
      const ctx = await browser.newContext();
      await use(ctx);
      await ctx.close();
    },
    { scope: 'worker' },
  ],
  gmPage: [
    async ({ gmContext }, use) => {
      const page = await gmContext.newPage();
      await joinAsFirstGm(page);
      await waitForCrisprReady(page);
      // Foundry's permanent warning toast overlays the app's top bar and intercepts clicks on
      // Create New / Save. Each `.notification` sets `pointer-events: all`, so neutering the
      // container isn't enough — hide the stack outright. Notifications are informational in tests.
      await page.addStyleTag({ content: '#notifications { display: none !important; }' });
      await use(page);
    },
    { scope: 'worker' },
  ],
});

export { expect } from '@playwright/test';
