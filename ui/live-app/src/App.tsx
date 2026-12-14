import { useEffect, useMemo, useState } from 'react';
import CalcitePanel from './components/CalcitePanel';
import ExperimentLibrary from './components/ExperimentLibrary';
import PgPanel from './components/PgPanel';
import PlanComparison from './components/PlanComparison';
import StudioResults from './components/StudioResults';
import TraceExplorer from './components/TraceExplorer';
import { aliases, calcitePlan, postgresPlan, relationColors, RelationColors, tableAliases } from './state/plans';
import { loadRun, modeLabels, readJson, workloadLabel } from './state/studio';
import type { Example, JoinMethod, PlannerMode, PlannerSettings, Result, RunMessage, RunMetadata, StudioSettings } from './types';

function QueryIcon() {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path d="M7 5h10M7 12h10M7 19h10M5 5h.01M5 12h.01M5 19h.01" strokeLinecap="round"/>
    <circle cx="15" cy="5" r="2" fill="currentColor"/><circle cx="10" cy="12" r="2" fill="currentColor"/><circle cx="15" cy="19" r="2" fill="currentColor"/>
  </svg>;
}

function setRunUrl(key: 'run' | 'baseline', runId: string | null) {
  const url = new URL(window.location.href);
  if (runId) url.searchParams.set(key, runId);
  else url.searchParams.delete(key);
  if (key === 'run') url.hash = '';
  window.history.replaceState(null, '', url);
}

export default function App() {
  const [sql, setSql] = useState('');
  const [examples, setExamples] = useState<Example[]>([]);
  const [example, setExample] = useState('');
  const [config, setConfig] = useState<StudioSettings | null>(null);
  const [settings, setSettings] = useState<PlannerSettings | null>(null);
  const [savedRuns, setSavedRuns] = useState<RunMetadata[]>([]);
  const [baseline, setBaseline] = useState<Result | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [status, setStatus] = useState<'plan' | 'load' | null>(null);
  const [queryError, setQueryError] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const busy = status !== null;

  useEffect(() => {
    const controller = new AbortController();
    const request = { signal: controller.signal };
    fetch('/examples', request).then(readJson<Example[]>).then(items => {
      setExamples(items);
      const first = items.find(item => item.workload === 'simulation' && item.replay_modes.length) ?? items[0];
      if (first) {
        setSql(current => current || first.sql);
        setExample(current => current || first.id);
      }
    }).catch(error => { if (!controller.signal.aborted) setQueryError(error.message); });
    fetch('/studio/settings', request).then(readJson<StudioSettings>).then(value => {
      setConfig(value);
      setSettings(value.defaults);
    }).catch(error => { if (!controller.signal.aborted) setQueryError(error.message); });
    fetch('/studio/runs', request).then(readJson<RunMetadata[]>).then(setSavedRuns)
      .catch(error => { if (!controller.signal.aborted) setLibraryError(error.message); });
    const params = new URLSearchParams(window.location.search);
    const initial = params.get('run');
    const initialBaseline = params.get('baseline');
    if (initial || initialBaseline) {
      setStatus('load');
      const loads = [
        ...(initial ? [loadRun(initial, controller.signal).then(setResult)] : []),
        ...(initialBaseline ? [loadRun(initialBaseline, controller.signal).then(setBaseline)] : []),
      ];
      Promise.allSettled(loads).then(results => {
        if (controller.signal.aborted) return;
        const error = results.find(item => item.status === 'rejected');
        if (error?.status === 'rejected') setLibraryError(error.reason.message);
        setStatus(null);
      });
    }
    return () => controller.abort();
  }, []);

  const workloads = useMemo(() => [...new Set(examples.map(item => item.workload))], [examples]);
  const pgPlan = useMemo(() => result?.pg_plan ? postgresPlan(result.pg_plan) : null, [result?.pg_plan]);
  const calciteTree = useMemo(() => result?.calcite_plan ? calcitePlan(result.calcite_plan,
    result.pg_plan ? tableAliases(result.pg_plan) : new Map()) : null, [result?.calcite_plan, result?.pg_plan]);
  const colors = useMemo(() => relationColors([
    ...(result?.pg_events.filter(event => event.level === 1).flatMap(event => aliases(event.relation_set)) ?? []),
    ...(pgPlan?.relations ?? []),
    ...(result?.calcite_events.filter(event => event.level === 1).flatMap(event => aliases(event.set_id)) ?? []),
    ...(calciteTree?.relations ?? []),
  ]), [pgPlan, calciteTree, result]);

  async function openRun(id: string, asBaseline: boolean) {
    setStatus('load');
    setLibraryError('');
    try {
      const loaded = await loadRun(id);
      if (asBaseline) setBaseline(loaded);
      else setResult(loaded);
      setRunUrl(asBaseline ? 'baseline' : 'run', loaded.run_id);
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : 'Could not open this capture.');
    } finally {
      setStatus(null);
    }
  }

  function clearBaseline() {
    setBaseline(null);
    setRunUrl('baseline', null);
  }

  async function run() {
    setStatus('plan');
    setQueryError('');
    setResult(null);
    setRunUrl('run', null);
    try {
      const response = await fetch('/optimize/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sql, settings }),
      });
      if (!response.ok) await readJson(response);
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
            if (message.type === 'complete') {
              complete = true;
              setRunUrl('run', message.run_id);
              if (message.metadata) {
                const metadata = message.metadata;
                setSavedRuns(current => [metadata, ...current].slice(0, 100));
              }
            }
            setResult(current => applyRunMessage(current, message));
          }
        }
        if (!complete) throw new Error('The planner stream closed before the final plans arrived.');
      } finally {
        await reader.cancel().catch(() => {});
      }
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : 'Optimization failed.');
    } finally {
      setStatus(null);
    }
  }

  function toggleJoinMethod(method: JoinMethod) {
    setSettings(current => current && ({ ...current, disabled_pg_joins: current.disabled_pg_joins.includes(method)
      ? current.disabled_pg_joins.filter(value => value !== method) : [...current.disabled_pg_joins, method] }));
  }

  return <>
    <header className="site-header">
      <div className="site-header-inner">
        <a href="./" className="brand"><span className="brand-mark"><QueryIcon/></span>Optimizer Studio</a>
        <div className="site-status"><i/>{config?.live_enabled === false ? 'Archive mode' : 'Planner workspace'}</div>
      </div>
    </header>
    <main>
      <section className="query-card" aria-labelledby="query-title">
        <div className="query-head">
          <div><h1 id="query-title">Query optimizer explorer</h1>
            <p>See what PostgreSQL prunes and which plans Calcite explores.</p></div>
          <div className="query-actions">
            <select aria-label="Example query" value={example} disabled={busy} onChange={event => {
              const item = examples.find(value => value.id === event.target.value);
              if (item) {
                setExample(item.id);
                setSql(item.sql);
              }
            }}>
              <option value="" disabled>Choose an example</option>
              {workloads.map(workload => <optgroup key={workload} label={workloadLabel(workload)}>
                {examples.filter(item => item.workload === workload).map(item =>
                  <option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>)}
            </select>
            <button type="button" className="run-button" disabled={busy || !sql.trim() || !config?.live_enabled || !settings} onClick={run}>
              {status === 'plan' ? 'Planning…' : '▶  Run query'}
            </button>
          </div>
        </div>
        <label className="sql-label" htmlFor="query">SQL query</label>
        <textarea id="query" value={sql} onChange={event => {
          setSql(event.target.value);
          setExample('');
        }} spellCheck={false} placeholder="Enter a SELECT query"/>
        {config?.live_enabled === false && <p className="run-status">Archive mode is active. Replay a capture from the experiment library.</p>}
        {settings && config?.live_enabled && <details className="planner-settings">
          <summary>Planner settings</summary>
          <div className="planner-fields">
            <label>Calcite search<select aria-label="Live Calcite search" value={settings.calcite_mode} disabled={busy} onChange={event => {
              const mode = event.target.value as PlannerMode;
              setSettings(current => current && ({ ...current, calcite_mode: mode }));
            }}>
              {Object.entries(modeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <fieldset disabled={busy}>
              <legend>Discourage PostgreSQL join methods</legend>
              {(Object.entries(config.join_methods) as [JoinMethod, string][]).map(([key, label]) =>
                <label className="check-label" key={key}><input type="checkbox" checked={settings.disabled_pg_joins.includes(key)}
                  disabled={!settings.disabled_pg_joins.includes(key) &&
                    settings.disabled_pg_joins.length === Object.keys(config.join_methods).length - 1}
                  onChange={() => toggleJoinMethod(key)}/>{label}</label>)}
            </fieldset>
            <button className="quiet-button" type="button" disabled={busy} onClick={() => setSettings(config.defaults)}>Reset settings</button>
          </div>
        </details>}
        {queryError && <p className="error" role="alert">{queryError}</p>}
        {status === 'plan' && <p className="run-status" role="status">{pgPlan ? 'Calcite is planning…' : 'PostgreSQL is planning…'}</p>}
        {status === 'load' && <p className="run-status" role="status">Loading capture…</p>}
        {result?.truncated && <p className="run-status" role="status">The trace reached its capture limit. Search counts and replay cover the captured portion.</p>}
        {!busy && pgPlan && calciteTree && <a className="summary-link" href="#final-summary">Jump to final summary ↓</a>}
      </section>

      <ExperimentLibrary examples={examples} runs={savedRuns} busy={busy} error={libraryError} onLoad={openRun}/>
      {baseline && <p className="baseline-status" role="status">Baseline selected · {baseline.metadata?.label ?? baseline.run_id}
        <button className="quiet-button" type="button" onClick={clearBaseline}>Remove baseline</button></p>}

      {result && <RelationColors.Provider value={colors}><div className="results" key={result.run_id} data-run-id={result.run_id}>
        {result.sql && <details className="query-card inspected-sql"><summary>SQL for this capture</summary><pre>{result.sql}</pre>
          <button type="button" className="quiet-button" disabled={busy} onClick={() => {
            setSql(result.sql ?? '');
            setExample('');
            document.getElementById('query')?.focus();
          }}>Copy to editor</button></details>}
        <div className="engine-comparison">
          <PgPanel events={result.pg_events} plan={pgPlan} running={status === 'plan' && !pgPlan}/>
          <CalcitePanel events={result.calcite_events} plan={calciteTree} running={status === 'plan' && !result.calcite_plan}/>
        </div>
        {status !== 'plan' && pgPlan && calciteTree && <>
          <PlanComparison pg={pgPlan} calcite={calciteTree} result={result} sql={result.sql ?? ''}/>
          <TraceExplorer result={result}/>
          <StudioResults result={result} baseline={baseline} pg={pgPlan} calcite={calciteTree} clearBaseline={clearBaseline}/>
        </>}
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
    case 'complete': {
      const { type, ...completed } = message;
      return { ...current, ...completed };
    }
    default: return current;
  }
}
