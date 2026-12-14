import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile } from 'node:fs/promises';

const here = path.dirname(fileURLToPath(import.meta.url));
const figures = process.env.ADBMS_SCREENSHOT_DIR ?? path.resolve(here, '../../../report/figs');
const baseUrl = process.env.ADBMS_LIVE_URL ?? 'http://127.0.0.1:8000';
await mkdir(figures, { recursive: true });

const browser = await chromium.launch({ headless: true, executablePath: process.env.ADBMS_CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await page.goto(baseUrl, { waitUntil: 'networkidle' });

  async function run({ example, sql }) {
    if (example) await page.getByRole('combobox', { name: 'Example query' }).selectOption(example);
    else await page.getByRole('textbox', { name: 'SQL query' }).fill(sql);
    const response = page.waitForResponse(r => r.url().endsWith('/optimize/stream') && r.request().method() === 'POST',
      { timeout: 45_000 });
    await page.getByRole('button', { name: 'Run query' }).click();
    const result = await response;
    assert.ok(result.ok(), await result.text());
    const messages = (await result.text()).trim().split('\n').map(line => JSON.parse(line));
    assert.equal(messages[0].type, 'start');
    assert.equal(messages.at(-1).type, 'complete', messages.at(-1).detail);
    const collect = type => messages.filter(message => message.type === type).flatMap(message => message.events);
    const pgPlanIndex = messages.findIndex(message => message.type === 'pg_plan');
    assert.ok(pgPlanIndex > messages.findIndex(message => message.type === 'pg_events'));
    assert.ok(messages.findIndex(message => message.type === 'calcite_events') > pgPlanIndex);
    const runId = messages[0].run_id;
    await page.locator('[data-run-id="' + runId + '"] .calc-final-tree .plan-node').first().waitFor();
    return { run_id: runId, pg_events: collect('pg_events'), calcite_events: collect('calcite_events') };
  }

  const demo = await run({ example: 'simulation/enrollment_path' });
  const pg = page.getByRole('region', { name: 'Join search & pruning' });
  const calcite = page.getByRole('region', { name: 'Volcano exploration' });
  const summary = page.getByRole('region', { name: 'Final optimizer summary' });
  assert.ok(await pg.locator('.pg-final-tree .plan-node').count() > 5);
  assert.ok(await calcite.locator('.calc-final-tree .plan-node').count() > 5);
  assert.doesNotMatch(await calcite.innerText(), /enumerable|jdbc|converter/i);
  const expectedGenerated = new Set(demo.pg_events.filter(event => event.relation_set !== '{}' && event.candidate_id)
    .map(event => event.candidate_id)).size;
  assert.equal(await pg.locator('.metrics b').first().innerText(), String(expectedGenerated));
  const memo = demo.calcite_events.find(event => event.type === 'memo_snapshot');
  assert.ok(Object.keys(memo.extra.memo_membership).length > 5);
  assert.ok(memo.extra.memo_best_rel_ids.length > 0);
  const finalTable = summary.getByRole('table', { name: 'Final optimizer comparison' });
  await finalTable.waitFor();
  const summaryCount = finalTable.getByRole('row', { name: /^Generated/ }).getByRole('cell').first();
  assert.match(await summaryCount.innerText(), new RegExp('^' + expectedGenerated + '\\b'));
  assert.match(await finalTable.getByRole('row', { name: /^Retained/ }).getByRole('cell').last().innerText(),
    new RegExp('^' + memo.extra.memo_best_rel_ids.length + '\\b'));
  await summary.getByText('Compare operators by relation set', { exact: true }).click();
  await summary.getByRole('table', { name: 'Matched scans and joins' }).getByRole('row', { name: /^Join \{e, s\}/ }).waitFor();
  await summary.getByText('pg_lab plan forcing', { exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    summary.getByRole('link', { name: 'Download pg_lab SQL' }).click(),
  ]);
  const hintedSql = await readFile(await download.path(), 'utf8');
  assert.match(hintedSql, /JoinOrder\(\(/);
  assert.match(hintedSql, /SeqScan\(c\)/);
  assert.match(hintedSql, /HashJoin\(/);
  assert.match(hintedSql, /SELECT/i);
  for (const engine of [pg, calcite]) {
    const scans = engine.locator('.final-plan .plan-node[data-base-scan]');
    assert.ok(await scans.count() >= 5);
    assert.ok(await scans.evaluateAll(nodes => nodes.every(node => getComputedStyle(node).backgroundImage === 'none')));
    assert.notEqual(await engine.locator('.final-plan .plan-node[data-operator="Hash Join"]').first()
      .evaluate(node => getComputedStyle(node).backgroundImage), 'none');
  }
  assert.ok(await calcite.locator('.memo-set-node').count() >= 20);
  assert.ok(await calcite.locator('path[data-source][data-target]').count() > 15);
  assert.ok(demo.calcite_events.some(event => event.type === 'subset_winner' && event.extra.root_subset));
  const baseColors = await pg.locator('.derivation-node').evaluateAll(nodes => nodes
    .filter(node => /^\{[^,]+\}$/.test(node.querySelector('strong').textContent))
    .map(node => node.style.getPropertyValue('--relation-color')));
  assert.equal(new Set(baseColors).size, baseColors.length);
  await page.waitForFunction(() => [...document.querySelectorAll('.final-plan .tree-scroll')]
    .every(tree => tree.scrollWidth <= tree.clientWidth));
  const simplifiedEdges = await calcite.locator('path[data-source][data-target]').count();
  await calcite.getByRole('button', { name: 'All dependencies' }).click();
  assert.ok(await calcite.locator('path[data-source][data-target]').count() > simplifiedEdges);
  await calcite.getByRole('button', { name: 'All dependencies' }).click();

  // Both input routes reach the join; base relations have no incoming route.
  const inputArrows = pg.locator('path[data-source][data-target="c,d"]');
  assert.deepEqual((await inputArrows.evaluateAll(edges => edges.map(edge => edge.dataset.source))).sort(), ['c', 'd']);
  assert.equal(await pg.locator('path[data-target="c"]').count(), 0);
  assert.equal(await pg.locator('.set-inspector').count(), 0);
  await pg.getByRole('button', { name: /^\{c, d\}/ }).click();
  await pg.getByRole('heading', { name: 'Pruning decisions' }).waitFor();
  assert.ok(await pg.locator('.reason-row').count());
  assert.ok(await pg.locator('.choice-row').count() > 0);
  const costs = await page.locator('.plan-node small, .choice-row small').allTextContents();
  assert.ok(costs.every(value => !/\.\d{4}/.test(value)));

  // Start a set replay, pause, and step from a real scan consideration to a decision.
  await pg.getByRole('button', { name: /^\{c\}/ }).click();
  await pg.getByRole('button', { name: 'Replay this set' }).click();
  await pg.getByRole('button', { name: 'Pause' }).click();
  const pgBuild = pg.getByRole('region', { name: 'Operator tree build' });
  await pgBuild.locator('.plan-node').first().waitFor();
  assert.match(await pgBuild.innerText(), /Seq Scan/);
  await pg.getByRole('button', { name: 'Next decision' }).click();
  assert.match(await pgBuild.innerText(), /kept/);
  await page.screenshot({ path: path.join(figures, 'live-tree-replay-midpoint.png'), fullPage: true });
  await pg.getByRole('button', { name: 'Final plan', exact: true }).click();

  await calcite.locator('.memo-set-node').filter({ hasText: '{e, s}' }).first().click();
  const alternatives = calcite.getByRole('heading', { name: 'Plan alternatives' });
  await alternatives.waitFor();
  await calcite.locator('button.choice-row').first().click();
  await calcite.locator('.plan-preview .plan-node').first().waitFor();

  await page.getByRole('combobox', { name: 'Archived query' }).selectOption('job/1a');
  const jobResponse = page.waitForResponse(response => response.url().endsWith('/studio/replays/job/1a/bottomup'));
  await page.getByRole('button', { name: 'Replay capture' }).click();
  const job = await (await jobResponse).json();
  assert.ok(job.pg_events.length > demo.pg_events.length);
  await page.locator('[data-run-id="' + job.run_id + '"] .calc-final-tree .plan-node').first().waitFor();
  assert.ok(await calcite.locator('.memo-set-node').count() > 0);
  assert.ok(await calcite.locator('path[data-source][data-target]').count() > 0);
  await page.getByRole('table', { name: 'PostgreSQL row estimates' }).waitFor();

  assert.ok(await pg.locator('.pg-final-tree .plan-node').count() > 5);
  assert.ok(await calcite.locator('.calc-final-tree .plan-node').count() > 5);
  assert.ok(await pg.locator('.final-plan [data-base-scan][data-operator="Index Scan"]').count() > 0);
  const jobArrows = pg.locator('path[data-source][data-target="ct,mc"]');
  assert.deepEqual((await jobArrows.evaluateAll(edges => edges.map(edge => edge.dataset.source))).sort(), ['ct', 'mc']);
  await page.waitForFunction(() => [...document.querySelectorAll('.final-plan .tree-scroll')]
    .every(tree => tree.scrollWidth <= tree.clientWidth));
  await page.screenshot({ path: path.join(figures, 'live-job1a-final-comparison.png'), fullPage: true });

  const adhoc = await run({ sql: `-- A custom join with a CTE and a filter
WITH filtered_course AS (SELECT course_id, department_id FROM adbms_sim.course WHERE course_id > 3)
SELECT d.department_name, COUNT(*) AS course_count FROM filtered_course c
JOIN adbms_sim.department d ON c.department_id = d.department_id GROUP BY d.department_name` });
  assert.notEqual(adhoc.run_id, job.run_id);
  assert.ok(adhoc.pg_events.some(event => event.op === 'SeqScan'));
  assert.ok(adhoc.calcite_events.some(event => /HashJoin$/.test(event.op)));

  for (const engine of [pg, calcite]) {
    const speed = engine.getByRole('combobox', { name: 'Replay speed' });
    await speed.selectOption('20');
    assert.equal(await speed.inputValue(), '20');
    const position = engine.getByRole('slider', { name: 'Replay position' });
    await position.press('Home');
    const build = engine.getByRole('region', { name: 'Operator tree build' });
    const next = engine.getByRole('button', { name: 'Next decision' });
    let sawIndependentScans = false;
    let sawBothInputsAtJoin = false;
    for (let step = 0; step < 50 && await next.isEnabled(); step++) {
      await next.click();
      const scans = build.locator('[data-operator$="Scan"]');
      const joinEdges = build.locator('path[data-output$="Join"], path[data-output="Nested Loop"]');
      if (await scans.count() === 2 && await joinEdges.count() === 0) sawIndependentScans = true;
      if (await joinEdges.count() === 2) {
        sawBothInputsAtJoin = true;
        break;
      }
    }
    assert.ok(sawIndependentScans, 'expected two independent scans before joining');
    assert.ok(sawBothInputsAtJoin, 'expected two paths into a join in the operator tree');
    await engine.getByRole('button', { name: 'Final plan', exact: true }).click();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log('Verified both live planners, 20× controls, and operator builds for the demo, JOB 1a, and an ad hoc CTE join.');
} finally {
  await browser.close();
}
