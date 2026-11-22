import type { ReactNode } from 'react';
import type { DisplayTree, Result, SavedBenchmark } from '../types';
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

function SavedExecution({ benchmark }: { benchmark: SavedBenchmark }) {
  const { native, calcite_forced: forced } = benchmark;
  return <details className="comparison-detail">
    <summary>Saved execution benchmark · JOB {benchmark.query_id}</summary>
    <p className="comparison-note">Earlier PostgreSQL measurements using explicit join grouping and query-wide settings (GUC fallback). Median of {benchmark.runs} warm runs.
      {' '}{benchmark.match === 'yes' ? 'Join-level match reported.' : benchmark.match === 'partial' ? 'Partial operator match reported.' : 'Plan match unconfirmed.'}</p>
    <ComparisonTable label="Saved PostgreSQL execution benchmark" pg="Native PostgreSQL" calcite="Calcite-shaped PostgreSQL plan"
      rows={[
        ['PostgreSQL estimated cost', formatNumber(native.cost), formatNumber(forced.cost)],
        ['Median execution time', formatNumber(native.median_ms) + ' ms', formatNumber(forced.median_ms) + ' ms'],
        ['Execution time range', formatNumber(native.min_ms) + '–' + formatNumber(native.max_ms) + ' ms',
          formatNumber(forced.min_ms) + '–' + formatNumber(forced.max_ms) + ' ms'],
        ['Measured join order', <code>{native.join_order}</code>, <code>{forced.join_order}</code>],
        ['Measured join methods', compactMethods(native.operators), compactMethods(forced.operators)],
      ]}/>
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
  if (!scans.length && !joins.length) return null;
  return <details className="comparison-detail">
    <summary>Compare operators by relation set</summary>
    <ComparisonTable label="Matched scans and joins" rows={[
      ...scans.map((key): [string, ReactNode, ReactNode] =>
        ['Scan ' + key, operatorCell(native.scans.get(key)), operatorCell(candidate.scans.get(key))]),
      ...joins.map((key): [string, ReactNode, ReactNode] =>
        ['Join {' + key + '}', operatorCell(native.joins.get(key)), operatorCell(candidate.joins.get(key))]),
    ]}/>
  </details>;
}

const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const recordedShare = (pruned: number, generated: number) => generated ? percent.format(pruned / generated) : '—';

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
  const rows: [string, ReactNode, ReactNode][] = [
    ['Search strategy', 'System-R dynamic programming over relation sets', 'Rule-driven exploration of equivalent expressions in a memo'],
    ['Join order', plans.pgMethods.length ? <code>{plans.pgOrder || 'Unavailable'}</code> : 'No joins',
      plans.calciteMethods.length ? <code>{plans.calciteOrder || 'Unavailable'}</code> : 'No joins'],
    ['Join methods', compactMethods(plans.pgMethods), compactMethods(plans.calciteMethods)],
    ['Root estimated rows', formatNumber(pg.rows), formatNumber(calcite.rows)],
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
    {result.benchmark && <SavedExecution benchmark={result.benchmark}/>}
    <details className="comparison-detail">
      <summary>pg_lab plan forcing</summary>
      <p className="comparison-note">{result.benchmark
        ? 'The saved execution benchmark used the settings-based fallback. This live query run measured planning only.'
        : 'This live query run measured planning only.'}
        {' '}A pg_lab server is required to apply the hints. Verify join order, join methods, and scans in its EXPLAIN output before timing execution.</p>
      {hints ? <a className="quiet-button" download="calcite-pg-lab.sql"
        href={'data:text/plain;charset=utf-8,' + encodeURIComponent(hints + '\n' + sql.trim() + '\n')}>Download pg_lab SQL</a>
        : <p className="comparison-note">Hint export requires an inner-join tree with supported operators and uniquely matched table aliases.</p>}
    </details>
  </section>;
}
