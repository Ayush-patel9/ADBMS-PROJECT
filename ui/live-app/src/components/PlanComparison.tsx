import { useState, type ReactNode } from 'react';
import type { DisplayTree, PlanNode, Result } from '../types';
import { planAgreement, planOperators, pgLabHints, searchSummary } from '../state/comparison';
import { formatNumber } from '../state/plans';

function ComparisonTable({ label, pg = 'PostgreSQL', calcite = 'Apache Calcite', rows }: {
  label: string; pg?: string; calcite?: string; rows: [string, ReactNode, ReactNode][];
}) {
  return <div className="comparison-scroll" tabIndex={0} aria-label={label}>
    <table className="comparison-table" aria-label={label}>
      <thead><tr><th scope="col">Measure</th><th scope="col">{pg}</th><th scope="col">{calcite}</th></tr></thead>
      <tbody>{rows.map(([metric, native, candidate]) => <tr key={metric}>
        <th scope="row">{metric}</th><td>{native}</td><td>{candidate}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

type PgLabMeasurement = {
  cost: number;
  median_ms: number;
  min_ms: number;
  max_ms: number;
  join_order: string;
  shape: string;
};

type PgLabBenchmark = {
  runs: number;
  native: PgLabMeasurement;
  hinted: PgLabMeasurement;
};

const executionRange = (item: PgLabMeasurement) =>
  formatNumber(item.min_ms) + '–' + formatNumber(item.max_ms) + ' ms';

function PgLabExecution({ result, hints, sql }: { result: Result; hints: string | null; sql: string }) {
  const [benchmark, setBenchmark] = useState<PgLabBenchmark | null>(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);

  async function runBenchmark() {
    setRunning(true);
    setError('');
    setBenchmark(null);
    try {
      const response = await fetch('/benchmarks/pg-lab/' + result.run_id, { method: 'POST' });
      const payload = await response.json();
      if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Benchmark failed.');
      setBenchmark(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Benchmark failed.');
    } finally {
      setRunning(false);
    }
  }

  return <details className="comparison-detail">
    <summary>pg_lab plan forcing</summary>
    <p className="comparison-note">Run the native and Calcite-shaped plans on the same PostgreSQL server.
      The benchmark checks join order, join methods, scans and result rows.</p>
    {hints && <a className="quiet-button" download="calcite-pg-lab.sql"
      href={'data:text/plain;charset=utf-8,' + encodeURIComponent(hints + '\n' + sql.trim() + '\n')}>Download pg_lab SQL</a>}
    {result.pg_lab_configured && result.pg_lab_eligible
      ? <button className="quiet-button" type="button" disabled={running} onClick={runBenchmark}>
        {running ? 'Benchmark running…' : 'Run pg_lab benchmark'}
      </button>
      : <p className="comparison-note">{!result.pg_lab_configured
        ? 'Connect a pg_lab benchmark server to enable execution.'
        : 'Execution is available for supported built-in JOB and Faker queries.'}</p>}
    {!hints && <p className="comparison-note">SQL export requires supported inner joins and uniquely identified table aliases.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {benchmark && <>
      <p className="comparison-note" role="status">Verified join order, join methods, scans and matching result rows.
        Median of {benchmark.runs} measured runs after one warm-up per plan.</p>
      <ComparisonTable label="Live pg_lab execution benchmark" pg="Native PostgreSQL" calcite="Calcite-shaped PostgreSQL"
        rows={[
          ['Estimated cost', formatNumber(benchmark.native.cost), formatNumber(benchmark.hinted.cost)],
          ['Median execution time', formatNumber(benchmark.native.median_ms) + ' ms', formatNumber(benchmark.hinted.median_ms) + ' ms'],
          ['Execution time range', executionRange(benchmark.native), executionRange(benchmark.hinted)],
          ['Join order', <code>{benchmark.native.join_order}</code>, <code>{benchmark.hinted.join_order}</code>],
          ['Measured plan', <code>{benchmark.native.shape}</code>, <code>{benchmark.hinted.shape}</code>],
        ]}/>
    </>}
  </details>;
}

function compactMethods(methods: string[]) {
  const counts = new Map<string, number>();
  for (const method of methods) if (method) counts.set(method, (counts.get(method) ?? 0) + 1);
  return [...counts].map(([method, count]) => method + (count > 1 ? ' × ' + count : '')).join(' · ') || '—';
}

function operatorCell(node?: DisplayTree) {
  if (!node) return '—';
  return <>{node.name}{node.rows !== null && <small>{formatNumber(node.rows)} estimated rows</small>}</>;
}

function OperatorDetails({ pg, calcite }: { pg: DisplayTree; calcite: DisplayTree }) {
  const native = planOperators(pg);
  const candidate = planOperators(calcite);
  const scans = [...new Set([...native.scans.keys(), ...candidate.scans.keys()])].sort();
  const joins = [...new Set([...native.joins.keys(), ...candidate.joins.keys()])].sort((a, b) =>
    a.split(', ').length - b.split(', ').length || a.localeCompare(b));
  const rows: [string, ReactNode, ReactNode][] = [
    ...scans.map((key): [string, ReactNode, ReactNode] =>
      ['Scan ' + key, operatorCell(native.scans.get(key)), operatorCell(candidate.scans.get(key))]),
    ...joins.map((key): [string, ReactNode, ReactNode] =>
      ['Join {' + key + '}', operatorCell(native.joins.get(key)), operatorCell(candidate.joins.get(key))]),
  ];
  return <details className="comparison-detail">
    <summary>Compare operators by relation set</summary>
    {rows.length ? <ComparisonTable label="Matched scans and joins" rows={rows}/>
      : <p className="comparison-note">No scans or joins to compare.</p>}
  </details>;
}

const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const recordedShare = (pruned: number, generated: number) => generated ? percent.format(pruned / generated) : '—';

function planInput(node?: PlanNode) {
  const inputs = node?.Plans?.filter(child => !['InitPlan', 'SubPlan'].includes(child['Parent Relationship'] ?? ''));
  return inputs?.length === 1 ? inputs[0] : undefined;
}

function postgresMatchingRows(plan: PlanNode | null) {
  if (plan?.['Node Type'] !== 'Aggregate') {
    return { estimate: plan?.['Plan Rows'] ?? null, label: 'Estimated at query output' };
  }
  if (plan['Partial Mode'] !== 'Finalize') {
    return { estimate: planInput(plan)?.['Plan Rows'] ?? null, label: 'Estimated before aggregation' };
  }
  // Gather above a partial aggregate counts the partial results, not the matching input rows.
  let partial = planInput(plan);
  while (partial && partial['Node Type'] !== 'Aggregate') partial = planInput(partial);
  return {
    estimate: partial?.['Partial Mode'] === 'Partial' ? planInput(partial)?.['Plan Rows'] ?? null : null,
    label: 'Estimated per parallel participant before aggregation',
  };
}

export default function PlanComparison({ pg, calcite, result, sql }: {
  pg: DisplayTree; calcite: DisplayTree; result: Result; sql: string;
}) {
  const plans = planAgreement(pg, calcite);
  const search = searchSummary(result);
  const pgReasons = [...search.pg.reasons].sort((a, b) => b[1] - a[1]);
  const difference = search.pg.generated && search.calcite.generated
    ? search.pg.pruned / search.pg.generated - search.calcite.pruned / search.calcite.generated : null;
  const higherShare = result.truncated || difference === null ? null : difference > 0 ? 'PostgreSQL' : difference < 0 ? 'Calcite' : null;
  const hints = pgLabHints(pg, calcite);
  const sameRows = pg.rows !== null && calcite.rows !== null && pg.rows === calcite.rows;
  const pgMatching = postgresMatchingRows(result.pg_plan);
  const calciteAggregates = calcite.name === 'Aggregate';
  const rows: [string, ReactNode, ReactNode][] = [
    ['Search strategy', 'System-R dynamic programming over relation sets', 'Rule-driven exploration of equivalent expressions in a memo'],
    ['Join order', plans.pgMethods.length ? <code>{plans.pgOrder || 'Unavailable'}</code> : 'No joins',
      plans.calciteMethods.length ? <code>{plans.calciteOrder || 'Unavailable'}</code> : 'No joins'],
    ['Join methods', compactMethods(plans.pgMethods), compactMethods(plans.calciteMethods)],
    ['Root estimated rows', <>{formatNumber(pg.rows)}{pg.name === 'Aggregate' && <small>Aggregate output</small>}</>,
      <>{formatNumber(calcite.rows)}{calciteAggregates && <small>Aggregate output</small>}</>],
    ['Matching rows', <>{formatNumber(pgMatching.estimate)}<small>{pgMatching.label}</small>
      {result.recorded_matching_rows != null && <small>Recorded actual total · {formatNumber(result.recorded_matching_rows)}</small>}</>,
      <>{formatNumber(calciteAggregates ? calcite.children[0]?.rows ?? null : calcite.rows)}
        <small>{calciteAggregates ? 'Estimated before aggregation' : 'Estimated at query output'}</small></>],
    ['Root estimated cost', <>{formatNumber(pg.cost)}<small>PostgreSQL cost</small></>,
      <>{formatNumber(calcite.cost)}<small>PostgreSQL-derived Calcite cost</small></>],
    ['Generated', <>{formatNumber(search.pg.generated)}<small>Candidate paths</small></>,
      <>{formatNumber(search.calcite.generated)}<small>{formatNumber(search.calcite.registered)} registered expressions plus rejected productions</small></>],
    ['Retained', <>{formatNumber(search.pg.retained)}<small>Surviving paths in relation pathlists</small></>,
      <>{formatNumber(search.calcite.retained)}<small>{search.calcite.retentionLabel}</small></>],
    ['Pruned', <>{formatNumber(search.pg.pruned)}<small>Paths rejected or later removed</small></>,
      <>{formatNumber(search.calcite.pruned)}<small>Duplicate or cost-bound productions</small></>],
    ['Why pruned', pgReasons.length ? pgReasons.map(([reason, count]) => <small key={reason}>{reason} · {formatNumber(count)}</small>) : 'No pruning recorded',
      <><small>Duplicate productions · {formatNumber(search.calcite.duplicates)}</small><small>Recorded cost bounds · {formatNumber(search.calcite.costBounds)}</small></>],
    ['Recorded prune share', recordedShare(search.pg.pruned, search.pg.generated), recordedShare(search.calcite.pruned, search.calcite.generated)],
  ];

  return <section className="comparison" id="final-summary" aria-labelledby="comparison-title">
    <div className="comparison-heading">
      <h2 id="comparison-title">Final optimizer summary</h2>
      <div className="comparison-tags">{[...plans.matches, ...(sameRows ? ['Same root row estimate'] : [])].map(match =>
        <span key={match}>{match}</span>)}</div>
    </div>
    <ComparisonTable label="Final optimizer comparison" rows={rows}/>
    <p className="comparison-note">
      {higherShare && <strong>{higherShare} recorded the higher pruning share for this query. </strong>}
      {result.truncated && <strong>Search event counts cover the captured portion of the trace. </strong>}
      Each share uses its engine’s candidate definition. Calcite’s summary includes internal expressions and earlier memo sets.
    </p>
    <OperatorDetails pg={pg} calcite={calcite}/>
    <details className="comparison-detail">
      <summary>Shared statistics, costs, and comparison limits</summary>
      <p className="comparison-note">Calcite uses the PostgreSQL statistics snapshot{result.schema ? ' for ' + result.schema : ''} and PostgreSQL cost parameters.
        {result.calcite_rowcount_provider_called ? ' The trace confirmed that Calcite used matching PostgreSQL row estimates.' : ' PostgreSQL row estimate reuse was unconfirmed for this query.'}
        {' '}Unmatched estimates fall back to Calcite metadata. The partial model omits PostgreSQL index paths, parallel overhead, and spill behavior. Use PostgreSQL execution measurements to compare runtime.</p>
    </details>
    <PgLabExecution key={result.run_id} result={result} hints={hints} sql={sql}/>
  </section>;
}
