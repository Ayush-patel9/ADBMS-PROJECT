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
  await page.locator('.derivation-node').first().waitFor({ timeout: 10_000 });
  await page.locator('.memo-set-node').first().waitFor({ timeout: 10_000 });
  if (!(await page.locator('.memo-graph .memo-edge').count())) throw new Error('Calcite graph has no resolved input-set edges');
  const pgSetIndex = await page.locator('.derivation-node').evaluateAll(nodes => {
    const demoSet = nodes.findIndex(node => node.querySelector('.set-label')?.textContent?.replace(/\s/g, '') === '{e,s}');
    if (demoSet >= 0) return demoSet;
    return nodes.reduce((best, node, i) => {
    const count = node.querySelector('.set-label')?.textContent?.split(',').length ?? 0;
    const bestCount = nodes[best]?.querySelector('.set-label')?.textContent?.split(',').length ?? 0;
    return count > bestCount ? i : best;
    }, 0);
  });
  await page.locator('.derivation-node').nth(pgSetIndex).click();
  await page.locator('.candidate-list .candidate-row').first().waitFor({ timeout: 5000 });
  await page.locator('.method-summary').waitFor({ timeout: 5000 });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(figs, 'live-tree-replay-midpoint.png'), fullPage: true, animations: 'disabled' });

  await page.getByRole('button', { name: 'Skip to end' }).click();
  await page.getByText('Final planner states').waitFor({ timeout: 10_000 });
  await page.locator('.pg-final-tree .tree-graph').waitFor({ timeout: 10_000 });
  await page.locator('.calc-final-tree .tree-graph').waitFor({ timeout: 10_000 });
  await page.locator('.memo-set-node').first().waitFor({ timeout: 10_000 });

  const previousRun = (await page.locator('.query-meta').innerText()).match(/Run ([a-f0-9]+)/)?.[1];
  await page.locator('select').selectOption('job_1a');
  const jobResponse = page.waitForResponse(r => r.url().endsWith('/optimize') && r.request().method() === 'POST', { timeout: 60_000 });
  await page.getByRole('button', { name: /Run query/ }).click();
  const jobRun = await jobResponse;
  if (!jobRun.ok()) throw new Error(`JOB 1a failed with HTTP ${jobRun.status()}`);
  await page.waitForFunction((oldRun) => {
    const match = document.querySelector('.query-meta')?.textContent?.match(/Run ([a-f0-9]+)/);
    return Boolean(match && match[1] !== oldRun);
  }, previousRun, { timeout: 30_000 });
  const jobMeta = await page.locator('.query-meta').innerText();
  const counts = jobMeta.match(/PostgreSQL ([\d,]+) events · Calcite ([\d,]+) events/);
  if (!counts) throw new Error(`JOB 1a displayed no event counts: ${jobMeta}`);
  await page.getByRole('button', { name: 'Skip to end' }).click();
  await page.getByText('Final planner states').waitFor({ timeout: 10_000 });
  await page.locator('.pg-final-tree .tree-graph').waitFor({ timeout: 10_000 });
  await page.locator('.calc-final-tree .tree-graph').waitFor({ timeout: 10_000 });
  const calciteSetIndex = await page.locator('.memo-set-node').evaluateAll(nodes => nodes.reduce((best, node, i) => {
    const count = node.querySelector('.memo-set-name')?.textContent?.split(',').length ?? 0;
    const bestCount = nodes[best]?.querySelector('.memo-set-name')?.textContent?.split(',').length ?? 0;
    return count > bestCount ? i : best;
  }, 0));
  await page.locator('.memo-set-node').nth(calciteSetIndex).click();
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(figs, 'live-job1a-final-comparison.png'), fullPage: true, animations: 'disabled' });
  console.log(`JOB 1a verified: ${counts[1]} PG events, ${counts[2]} Calcite events`);
  console.log(`saved ${path.join(figs, 'live-tree-replay-midpoint.png')}`);
  console.log(`saved ${path.join(figs, 'live-job1a-final-comparison.png')}`);
} finally {
  await browser.close();
}
