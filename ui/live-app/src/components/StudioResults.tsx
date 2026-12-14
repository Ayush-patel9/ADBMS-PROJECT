import { useMemo, useState } from 'react';
import { calcitePlan, formatNumber, postgresPlan, tableAliases } from '../state/plans';
import { compareMeasures, modeLabels, planMeasurements, runLabel, workloadLabel } from '../state/studio';
import type { DisplayTree, Result } from '../types';

function writeEvidence(current: Result, baseline: Result | null) {
  const file = new Blob([JSON.stringify({ version: 1, current, ...(baseline && { baseline }) }, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'optimizer-' + current.run_id.replace(/\//g, '-') + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function signedDifference(current: number | null, baseline: number | null) {
  if (current === null || baseline === null) return '—';
  const diff = current - baseline;
  return new Intl.NumberFormat(undefined, { signDisplay: 'exceptZero', maximumFractionDigits: 2 }).format(diff);
}

function methods(values: string[]) {
  return values.join(' → ') || '—';
}

type Measure = Pick<ReturnType<typeof compareMeasures>['pg'], NumericMeasure | 'order' | 'methods'>;
type NumericMeasure = 'generated' | 'pruned' | 'rows' | 'cost';

function ExperimentDiff({ current, baseline, pg, calcite }: {
  current: Result; baseline: Result; pg: DisplayTree; calcite: DisplayTree;
}) {
  const currentMeasures = useMemo(() => compareMeasures(current, pg, calcite), [current, pg, calcite]);
  const baselineMeasures = useMemo(() => compareMeasures(baseline,
    baseline.pg_plan ? postgresPlan(baseline.pg_plan) : null,
    calcitePlan(baseline.calcite_plan, baseline.pg_plan ? tableAliases(baseline.pg_plan) : new Map())), [baseline]);
  const sameSql = !!current.metadata && current.metadata.query_fingerprint === baseline.metadata?.query_fingerprint;
  const sameSource = current.metadata?.source === baseline.metadata?.source;
  const sameSchema = current.metadata?.schema === baseline.metadata?.schema;
  const row = (engine: string, label: string, now: string, previous: string, delta = '—') => (
    <tr key={engine + label}><th scope="row">{label}</th><td>{previous}</td><td>{now}</td><td>{delta}</td></tr>
  );
  function engineRows(engine: string, currentPlan: Measure, baselinePlan: Measure) {
    const numericRows: [string, NumericMeasure][] = [
      ['Root estimated cost', 'cost'], ['Root estimated rows', 'rows'], ['Search candidates', 'generated'], ['Pruned candidates', 'pruned'],
    ];
    return <tbody key={engine}>
      <tr className="experiment-engine"><th scope="rowgroup" colSpan={4}>{engine}</th></tr>
      {row(engine, 'Join order', currentPlan.order || '—', baselinePlan.order || '—')}
      {row(engine, 'Join methods', methods(currentPlan.methods), methods(baselinePlan.methods))}
      {numericRows.map(([label, key]) => row(engine, label, formatNumber(currentPlan[key]), formatNumber(baselinePlan[key]),
        sameSql && sameSource && sameSchema ? signedDifference(currentPlan[key], baselinePlan[key]) : '—'))}
    </tbody>;
  }

  return <div className="experiment-diff">
    <div className="comparison-heading"><h3>Baseline versus current</h3>
      <span className="experiment-tag">{sameSql ? 'Same SQL fingerprint' : 'Different SQL fingerprints'}</span></div>
    <div className="comparison-scroll" tabIndex={0} aria-label="Experiment comparison">
      <table className="comparison-table experiment-table" aria-label="Experiment comparison">
        <thead><tr><th scope="col">Measure</th><th scope="col">Baseline</th><th scope="col">Current</th><th scope="col">Change</th></tr></thead>
        {engineRows('PostgreSQL', currentMeasures.pg, baselineMeasures.pg)}
        {engineRows('Apache Calcite', currentMeasures.calcite, baselineMeasures.calcite)}
      </table>
    </div>
    <p className="comparison-note">Change is current minus baseline for matching SQL, capture sources, and schemas.
      Search counts require a complete capture. Compare estimated costs within each engine.</p>
  </div>;
}

function EstimateDiagnostics({ result }: { result: Result }) {
  const rows = useMemo(() => planMeasurements(result.pg_plan), [result.pg_plan]);
  const [onlyMismatches, setOnlyMismatches] = useState(false);
  const [visible, setVisible] = useState(12);
  if (!rows.length) return null;
  const matches = onlyMismatches ? rows.filter(row => row.error > 1) : rows;
  return <section className="comparison evidence-card" aria-labelledby="estimate-title">
    <div className="comparison-heading"><h2 id="estimate-title">PostgreSQL cardinality diagnostics</h2>
      <label className="check-label"><input type="checkbox" checked={onlyMismatches}
        onChange={event => { setOnlyMismatches(event.target.checked); setVisible(12); }}/>Only mismatches</label></div>
    <p className="comparison-note">Ranked by q-error, the larger of estimated ÷ actual and actual ÷ estimated.
      Actual rows are reported per loop. Nodes with zero executions are omitted.</p>
    <div className="estimate-stats">
      <span>{rows.filter(row => row.error > 1).length} of {rows.length} nodes differ</span>
      {result.pg_execution?.['Planning Time'] != null && <span>Captured planning {formatNumber(result.pg_execution['Planning Time'])} ms</span>}
      {result.pg_execution?.['Execution Time'] != null && <span>Captured execution {formatNumber(result.pg_execution['Execution Time'])} ms</span>}
    </div>
    <div className="comparison-scroll" tabIndex={0} aria-label="PostgreSQL row estimates">
      <table className="comparison-table estimate-table" aria-label="PostgreSQL row estimates">
        <thead><tr><th scope="col">Plan node</th><th scope="col">Estimated rows</th><th scope="col">Actual rows</th>
          <th scope="col">Loops</th><th scope="col">Q-error</th></tr></thead>
        <tbody>{matches.slice(0, visible).map(row => <tr key={row.id}>
          <th scope="row">{row.name}{row.relation && ' · ' + row.relation}<small>Node {row.id}</small></th>
          <td>{formatNumber(row.estimate)}</td><td>{formatNumber(row.actual)}</td><td>{formatNumber(row.loops)}</td>
          <td>{Number.isFinite(row.error) ? formatNumber(row.error) + '×' : '∞ · zero on one side'}</td>
        </tr>)}
        {!matches.length && <tr><td colSpan={5}>All observed nodes matched their estimated rows.</td></tr>}</tbody>
      </table>
    </div>
    {matches.length > visible && <button type="button" className="quiet-button evidence-more"
      onClick={() => setVisible(count => count + 12)}>Show more nodes</button>}
  </section>;
}

export default function StudioResults({ result, baseline, pg, calcite, clearBaseline }: {
  result: Result; baseline: Result | null; pg: DisplayTree; calcite: DisplayTree; clearBaseline: () => void;
}) {
  const metadata = result.metadata;
  if (!metadata) return null;
  const disabled = metadata.settings.disabled_pg_joins;
  return <>
    <section className="comparison evidence-card" aria-labelledby="experiment-title">
      <div className="comparison-heading"><div>
        <h2 id="experiment-title">Experiment evidence</h2>
        <p className="comparison-note">{metadata.source === 'archive' ? 'Archived capture' : 'Saved live run'}
          {metadata.workload && ' · ' + workloadLabel(metadata.workload)}
          {' · Calcite ' + modeLabels[metadata.settings.calcite_mode].toLowerCase()}
          {metadata.schema && ' · Schema ' + metadata.schema}</p>
      </div><button className="quiet-button" type="button" onClick={() => writeEvidence(result, baseline)}>Download evidence JSON</button></div>
      {disabled && <p className="comparison-note">{disabled.length
        ? 'PostgreSQL discouraged ' + disabled.map(method => method === 'nestloop' ? 'nested loop' : method + ' join').join(', ') + '.'
        : 'All PostgreSQL join methods enabled.'}</p>}
      {metadata.pg_settings && <p className="comparison-note">Captured PostgreSQL settings · {
        Object.entries(metadata.pg_settings).map(([key, value]) => key + ' = ' + value).join(' · ')
      }</p>}
      {baseline && <><div className="evidence-baseline"><p>Baseline · {baseline.metadata ? runLabel(baseline.metadata) : baseline.run_id}</p>
        <button className="quiet-button" type="button" onClick={clearBaseline}>Clear baseline</button></div>
        <ExperimentDiff current={result} baseline={baseline} pg={pg} calcite={calcite}/></>}
    </section>
    <EstimateDiagnostics key={result.run_id} result={result}/>
  </>;
}
