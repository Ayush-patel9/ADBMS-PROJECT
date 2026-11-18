import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const figs = path.join(root, 'report/figs');
const baseUrl = process.env.ADBMS_LIVE_URL ?? 'http://127.0.0.1:8000';
await mkdir(figs, { recursive: true });

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 1 });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Run query/ }).click();
  await page.locator('.query-meta').waitFor({ timeout: 30_000 });
  await page.locator('.plan-compare').waitFor({ timeout: 10_000 });

  const progress = page.locator('input[aria-label="Replay position"]');
  const maxText = await page.locator('.timeline-count').innerText();
  const total = Number(maxText.split('/')[1].replaceAll(',', '').trim());
  const midpoint = Math.floor(total * 0.52);
  await progress.evaluate((el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, midpoint);
  await page.waitForFunction((expected) => document.querySelector('.timeline-count')?.textContent?.includes(expected), String(midpoint));
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(figs, 'live-mid-run.png'), fullPage: true, animations: 'disabled' });

  await page.getByRole('button', { name: 'Skip to end' }).click();
  await page.getByText('Final planner states').waitFor({ timeout: 10_000 });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(figs, 'live-finished.png'), fullPage: true, animations: 'disabled' });
  console.log(`saved ${path.join(figs, 'live-mid-run.png')}`);
  console.log(`saved ${path.join(figs, 'live-finished.png')}`);
} finally {
  await browser.close();
}
