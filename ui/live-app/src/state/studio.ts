import { joinMethods, joinOrder } from './plans';
import { searchSummary } from './comparison';
import type { DisplayTree, Example, PlannerMode, PlanNode, Result, RunMetadata } from '../types';

export const modeLabels: Record<PlannerMode, string> = { bottomup: 'Bottom-up', topdown: 'Top-down' };

export function workloadLabel(workload: string) {
  if (workload === 'job') return 'Join Order Benchmark';
  if (workload === 'simulation') return 'Faker dataset';
  return workload.replace(/[_-]/g, ' ');
}

export function replayId(example: Example, mode: PlannerMode) {
  return 'archive/' + example.id + '/' + mode;
}

export function runLabel(metadata: RunMetadata) {
  const mode = modeLabels[metadata.settings.calcite_mode];
  const changed = metadata.settings.disabled_pg_joins?.length
    ? ' · ' + metadata.settings.disabled_pg_joins.map(method => method === 'nestloop' ? 'nested loop' : method).join(', ') + ' discouraged' : '';
  const time = metadata.created_at ? ' · ' + new Date(metadata.created_at).toLocaleString() : '';
  return metadata.label + ' · ' + mode + changed + time;
}

export async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) {
    const detail = typeof body.detail === 'string' ? body.detail
      : Array.isArray(body.detail) ? body.detail.map((item: { msg: string }) => item.msg).join(' ') : null;
    throw new Error(detail ?? 'Studio request failed (' + response.status + ').');
  }
  return body;
}

export async function loadRun(runId: string, signal?: AbortSignal) {
  const replay = runId.match(/^archive\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)\/(bottomup|topdown)$/);
  const url = replay ? '/studio/replays/' + replay.slice(1).join('/') : '/studio/runs/' + encodeURIComponent(runId);
  return readJson<Result>(await fetch(url, { signal }));
}

export function planMeasurements(root: PlanNode | null) {
  const measurements: { id: string; name: string; relation: string; estimate: number; actual: number;
    loops: number; error: number }[] = [];
  function visit(node: PlanNode, path: string) {
    const estimate = node['Plan Rows'];
    const actual = node['Actual Rows'];
    const loops = node['Actual Loops'];
    if (typeof estimate === 'number' && typeof actual === 'number' && typeof loops === 'number' && loops > 0) {
      const error = actual === estimate ? 1 : (Math.min(actual, estimate) === 0
        ? Infinity : Math.max(actual, estimate) / Math.min(actual, estimate));
      measurements.push({ id: path, name: node['Node Type'] ?? 'Operator', relation: node.Alias ?? node['Relation Name'] ?? '',
        estimate, actual, loops, error });
    }
    node.Plans?.forEach((child, index) => visit(child, path + '.' + (index + 1)));
  }
  if (root) visit(root, '1');
  return measurements.sort((a, b) => a.error === b.error ? 0 : b.error > a.error ? 1 : -1);
}

export function compareMeasures(result: Result, pg: DisplayTree | null, calcite: DisplayTree | null) {
  const search = searchSummary(result);
  return {
    pg: { ...search.pg, generated: result.capture_limits?.pg || !result.pg_events.length ? null : search.pg.generated,
      pruned: result.capture_limits?.pg || !result.pg_events.length ? null : search.pg.pruned,
      order: pg ? joinOrder(pg) : '', methods: pg ? joinMethods(pg) : [], cost: pg?.cost ?? null, rows: pg?.rows ?? null },
    calcite: { ...search.calcite, generated: result.capture_limits?.calcite || !result.calcite_events.length ? null : search.calcite.generated,
      pruned: result.capture_limits?.calcite || !result.calcite_events.length ? null : search.calcite.pruned,
      order: calcite ? joinOrder(calcite) : '', methods: calcite ? joinMethods(calcite) : [], cost: calcite?.cost ?? null,
      rows: calcite?.rows ?? null },
  };
}
