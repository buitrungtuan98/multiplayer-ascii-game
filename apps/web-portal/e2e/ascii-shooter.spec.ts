import { test, expect } from '@playwright/test';

// ASCII Shooter (chicken-invaders) 4B features, data-testid only (ROADMAP 4B).
// RAM stats are seeded through the lobby API; the UI is asserted from that state.
// Requires the dev stack (redis + lobby + chicken worker + portal on :3001):
//   E2E_STACK=1 pnpm exec playwright test
const stackUp = !!process.env.E2E_STACK;
const LOBBY = process.env.E2E_LOBBY_URL || 'http://localhost:8080';

test.describe('ASCII Shooter — mobile controls', () => {
  test.skip(!stackUp, 'set E2E_STACK=1 with the dev stack running');
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test('touch device shows the joystick + missile button; page does not scroll', async ({ page }) => {
    const creds = await (await page.request.post(`${LOBBY}/api/create-room`, {
      data: { gameId: 'chicken-invaders', hostName: 'E2E_Mobile', visibility: 'PRIVATE' },
    })).json();
    await page.addInitScript((c) => {
      sessionStorage.setItem(`asciigame:${c.roomId}`, JSON.stringify(c));
    }, creds);
    await page.goto(`/play/${creds.roomId}`);
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('phase-banner')).toContainText('ĐANG TRONG TRẬN', { timeout: 10000 });

    await expect(page.getByTestId('joystick-base')).toBeVisible();
    await expect(page.getByTestId('touch-btn-m')).toBeVisible(); // missile; no BẮN button
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test.describe('ASCII Shooter — RAM stats UI', () => {
  test.skip(!stackUp, 'set E2E_STACK=1 with the dev stack running');

  test('lobby renders the leaderboard panel with period tabs', async ({ page }) => {
    await page.goto('/lobby/chicken-invaders');
    await expect(page.getByTestId('leaderboard-panel')).toBeVisible();
    await expect(page.getByTestId('lb-tab-day')).toBeVisible();
    await expect(page.getByTestId('lb-tab-week')).toBeVisible();
    await expect(page.getByTestId('lb-tab-month')).toBeVisible();
    // Header shows the display title, not the raw gameId.
    await expect(page.locator('h2')).toContainText('ASCII Shooter');
  });

  test('settings panel toggles sound channels', async ({ page }) => {
    await page.goto('/lobby/chicken-invaders'); // any page with GameShell? settings live in-shell
    // Settings are in the play shell; drive a quick room to reach it.
    const creds = await (await page.request.post(`${LOBBY}/api/create-room`, {
      data: { gameId: 'chicken-invaders', hostName: 'E2E_Sound', visibility: 'PRIVATE' },
    })).json();
    await page.addInitScript((c) => sessionStorage.setItem(`asciigame:${c.roomId}`, JSON.stringify(c)), creds);
    await page.goto(`/play/${creds.roomId}`);
    await page.getByTestId('toggle-settings').click();
    await expect(page.getByTestId('settings-panel')).toBeVisible();
    await expect(page.getByTestId('sound-master')).toBeVisible();
    for (const ch of ['MUSIC', 'GUN', 'ENEMY', 'BOSS', 'UI']) {
      await expect(page.getByTestId(`sound-toggle-${ch}`)).toBeVisible();
    }
  });
});
