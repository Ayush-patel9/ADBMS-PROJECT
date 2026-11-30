import { useEffect, useMemo, useState } from 'react';
import CalcitePanel from './components/CalcitePanel';
import PgPanel from './components/PgPanel';
import PlanComparison from './components/PlanComparison';
import { aliases, calcitePlan, postgresPlan, relationColors, RelationColors, tableAliases } from './state/plans';
import type { Result, RunMessage } from './types';

type Example = { id: string; label: string; sql: string };

function QueryIcon() {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path d="M7 5h10M7 12h10M7 19h10M5 5h.01M5 12h.01M5 19h.01" strokeLinecap="round"/>
    <circle cx="15" cy="5" r="2" fill="currentColor"/><circle cx="10" cy="12" r="2" fill="currentColor"/><circle cx="15" cy="19" r="2" fill="currentColor"/>
  </svg>;
}

export default function App() {
  const [sql, setSql] = useState('');
  const [examples, setExamples] = useState<Example[]>([]);
  const [example, setExample] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submittedSql, setSubmittedSql] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/examples', { signal: controller.signal }).then(response => response.json()).then((items: Example[]) => {
      setExamples(items);
      const firstExample = items[0];
      if (firstExample) {
        setSql(current => current || firstExample.sql);
        setExample(current => current || firstExample.id);
      }
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  const fakerExamples = examples.filter(item => !item.id.startsWith('job_'));
  const jobExamples = examples.filter(item => item.id.startsWith('job_'));

  const pgPlan = useMemo(() => result?.pg_plan ? postgresPlan(result.pg_plan) : null, [result?.pg_plan]);
  const calciteTree = useMemo(() => result?.calcite_plan ? calcitePlan(result.calcite_plan,
    result.pg_plan ? tableAliases(result.pg_plan) : new Map()) : null, [result?.calcite_plan, result?.pg_plan]);
  const colors = useMemo(() => relationColors([
    ...(result?.pg_events.filter(event => event.level === 1).flatMap(event => aliases(event.relation_set)) ?? []),
    ...(pgPlan?.relations ?? []),
    ...(result?.calcite_events.filter(event => event.level === 1).flatMap(event => aliases(event.set_id)) ?? []),
    ...(calciteTree?.relations ?? []),
  ]), [pgPlan, calciteTree, result]);

  async function run() {
    setBusy(true);
    setError('');
    setResult(null);
    setSubmittedSql(sql);
    try {
      const response = await fetch('/optimize/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sql }),
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(typeof data.detail === 'string' ? data.detail : 'Optimization failed.');
      }
      const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
      if (!reader) throw new Error('The live planner stream is unavailable.');
      let buffer = '';
      let complete = false;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          const lines = (buffer + chunk.value).split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (!line) continue;
            const message: RunMessage = JSON.parse(line);
            if (message.type === 'error') throw new Error(message.detail);
            if (message.type === 'complete') complete = true;
            setResult(current => applyRunMessage(current, message));
          }
        }
        if (!complete) throw new Error('The planner stream closed before the final plans arrived.');
      } finally {
        await reader.cancel().catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Optimization failed.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <header className="site-header">
      <div className="site-header-inner">
        <a href="./" className="brand"><span className="brand-mark"><QueryIcon/></span>Optimizer Studio</a>
        <div className="site-status"><i/>Live planner traces</div>
      </div>
    </header>
    <main>
      <section className="query-card" aria-labelledby="query-title">
        <div className="query-head">
          <div><h1 id="query-title">Query optimizer explorer</h1>
            <p>See what PostgreSQL prunes and which plans Calcite explores.</p></div>
          <div className="query-actions">
            <select aria-label="Example query" value={example} onChange={event => {
              const item = examples.find(value => value.id === event.target.value);
              if (item) {
                setExample(item.id);
                setSql(item.sql);
              }
            }}>
              <option value="" disabled>Choose an example</option>
              {fakerExamples.length > 0 && <optgroup label="Faker demos">
                {fakerExamples.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </optgroup>}
              {jobExamples.length > 0 && <optgroup label="Join Order Benchmark (JOB)">
                {jobExamples.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </optgroup>}
            </select>
            <button type="button" className="run-button" disabled={busy || !sql.trim()} onClick={run}>
              {busy ? 'Planning…' : '▶  Run query'}
            </button>
          </div>
        </div>
        <label className="sql-label" htmlFor="query">SQL query</label>
        <textarea id="query" value={sql} onChange={event => {
          setSql(event.target.value);
          setExample('');
        }} spellCheck={false} placeholder="Enter a SELECT query"/>
        {error && <p className="error" role="alert">{error}</p>}
        {busy && <p className="run-status" role="status">{pgPlan ? 'Calcite is planning…' : 'PostgreSQL is planning…'}</p>}
        {result?.truncated && <p className="run-status" role="status">The trace reached its capture limit. Search counts and replay cover the captured portion.</p>}
        {!busy && pgPlan && calciteTree && <a className="summary-link" href="#final-summary">Jump to final summary ↓</a>}
      </section>

      {result && <RelationColors.Provider value={colors}><div className="results" key={result.run_id} data-run-id={result.run_id}>
        <div className="engine-comparison">
          <PgPanel events={result.pg_events} plan={pgPlan} running={busy && !pgPlan}/>
          <CalcitePanel events={result.calcite_events} plan={calciteTree} running={busy && !result.calcite_plan}/>
        </div>
        {!busy && pgPlan && calciteTree && <PlanComparison pg={pgPlan} calcite={calciteTree} result={result} sql={submittedSql}/>}
      </div></RelationColors.Provider>}
    </main>
  </>;
}

function applyRunMessage(current: Result | null, message: RunMessage): Result | null {
  if (message.type === 'start') {
    return { run_id: message.run_id, pg_events: [], calcite_events: [], pg_plan: null, calcite_plan: '', truncated: false };
  }
  if (!current) return null;
  switch (message.type) {
    case 'pg_events': return { ...current, pg_events: [...current.pg_events, ...message.events] };
    case 'calcite_events': return { ...current, calcite_events: [...current.calcite_events, ...message.events] };
    case 'pg_plan': return { ...current, pg_plan: message.plan };
    case 'complete': return { ...current, calcite_plan: message.calcite_plan, truncated: message.truncated,
      schema: message.schema, calcite_rowcount_provider_called: message.calcite_rowcount_provider_called,
      recorded_matching_rows: message.recorded_matching_rows,
      pg_lab_eligible: message.pg_lab_eligible, pg_lab_configured: message.pg_lab_configured };
    default: return current;
  }
}
