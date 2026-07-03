import { test, expect } from '@playwright/test';

// Honest e2e (ROADMAP 1.8): data-testid selectors only — immune to copy/language
// changes (the F-23 spec asserted English strings a Vietnamese UI never rendered).
// Requires the dev stack (redis + lobby + zombie worker + portal on :3001):
//   E2E_STACK=1 pnpm exec playwright test
const stackUp = !!process.env.E2E_STACK;

test.describe('lobby → create → play smoke', () => {
  test.skip(!stackUp, 'set E2E_STACK=1 with the dev stack running');

  test('host creates a zombie room, starts it, and the canvas renders', async ({ page }) => {
    await page.goto('/lobby/zombie-invasion');
    await page.waitForFunction(() =>
      (document.querySelector('input[type="text"]') as HTMLInputElement)?.value?.length > 0);
    await page.fill('input[type="text"]', 'E2E_Host');
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/play\/[A-Z0-9]+/, { waitUntil: 'commit' });

    await expect(page.getByTestId('lobby-roster')).toBeVisible();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('phase-banner')).toContainText('ĐANG TRONG TRẬN', { timeout: 8000 });

    const painted = await page.evaluate(() => {
      const canvas = document.querySelector('[data-testid="game-canvas"]') as HTMLCanvasElement;
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 40 || data[i + 1] > 40 || data[i + 2] > 40) n++;
      return n;
    });
    expect(painted).toBeGreaterThan(100);
  });
});
