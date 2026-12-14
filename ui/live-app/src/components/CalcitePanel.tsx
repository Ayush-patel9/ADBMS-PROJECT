import { useMemo, useState } from 'react';
import type { CalciteEvent, DisplayTree } from '../types';
import { formatNumber, operatorName } from '../state/plans';
import { calciteBuild, calciteReplay, calciteTree, reduceCalcite } from '../state/reducer';
import OperatorBuild from './OperatorBuild';
import SearchGraph from './SearchGraph';
import Timeline, { useReplay } from './Timeline';
import TreeGraph from './TreeGraph';

const pageSize = 8;

export default function CalcitePanel({ events, plan, running }: { events: CalciteEvent[]; plan: DisplayTree | null; running: boolean }) {
  const [selection, setSelection] = useState<string | null>(null);
  const [expression, setExpression] = useState<string | null>(null);
  const [limit, setLimit] = useState(pageSize);
  const [allDependencies, setAllDependencies] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const points = useMemo(() => calciteReplay(events), [events]);
  const replay = useReplay(points, running);
  const complete = useMemo(() => reduceCalcite(events, events.length, true), [events]);
  const history = useMemo(() => reduceCalcite(events, events.length), [events]);
  const source = replay.final ? complete : history;
  const nodes = useMemo(() => [...source.sets.values()].map(group => group.graph), [source]);
  const groupedByRelation = nodes.length > 0 && nodes.every(node => node.id.startsWith('aliases:'));
  const state = useMemo(() => replay.final ? complete : running ? history : reduceCalcite(events, replay.frame?.index ?? 0),
    [complete, events, history, running, replay.final, replay.frame]);
  const branches = useMemo(() => replay.final ? [] : calciteBuild(state, replay.frame, replay.scope),
    [state, replay.final, replay.frame, replay.scope]);
  const activeId = selection ?? replay.frame?.focus ?? null;
  const active = activeId ? state.sets.get(activeId) : undefined;
  const best = new Set([...state.best.values()].map(event => event.node_id));
  const expressions = [...(active?.expressions.values() ?? [])].sort((a, b) =>
    Number(state.chosen.has(b.node_id!)) - Number(state.chosen.has(a.node_id!)) ||
    Number(best.has(b.node_id)) - Number(best.has(a.node_id)) || a.seq - b.seq);
  const preview = expression ? active?.expressions.get(expression) : undefined;
  const trees = preview ? calciteTree(preview, state) : [];
  const all = [...state.sets.values()];
  const registered = new Set(all.flatMap(group => [...group.expressions.keys()])).size;
  const duplicates = all.reduce((total, group) => total + group.rejected.filter(event => event.type === 'duplicate_dropped').length, 0);
  const duplicateOps = new Map<string, number>();
  for (const event of active?.rejected ?? []) {
    const label = (event.type === 'pruned' ? 'Cost bound · ' : 'Duplicate · ') + operatorName(event.op);
    duplicateOps.set(label, (duplicateOps.get(label) ?? 0) + 1);
  }

  function select(id: string | null) {
    setSelection(id);
    setExpression(null);
    setLimit(pageSize);
  }

  const dependencyControls = <>
    {selection && <button type="button" className="quiet-button" onClick={() => select(null)}>Clear selection</button>}
    {!activeId && <button type="button" className="quiet-button" aria-pressed={allDependencies}
      onClick={() => setAllDependencies(!allDependencies)}>All dependencies</button>}
  </>;

  return <section className="engine-panel" aria-labelledby="calcite-title">
    <header className="engine-heading">
      <div className="engine-symbol calcite-symbol" aria-hidden="true">Ca</div>
      <div><div className="engine-name">Apache Calcite</div><h2 id="calcite-title">Volcano exploration</h2></div>
      <div className="engine-method">Memo-based search</div>
    </header>

    <div className="metrics">
      <div><b>{all.length.toLocaleString()}</b><span>{groupedByRelation ? 'Relation groups' : 'RelSets'}</span></div>
      <div><b>{registered.toLocaleString()}</b><span>Expressions shown</span></div>
      <div className="pruned"><b>{duplicates.toLocaleString()}</b><span>Duplicates in shown sets</span></div>
    </div>

    <Timeline replay={replay} planId="calcite-plan" scopeLabel={replay.scope ? history.sets.get(replay.scope)?.graph.label : undefined}/>
    {replay.final ? <section id="calcite-plan" className="final-plan calc-final-tree">
      <div className="plan-heading"><h3>Final join and scan tree</h3>{plan && <span>Full plan cost {formatNumber(plan.cost)}</span>}</div>
      {plan ? <TreeGraph plan={plan}/> : <p>Calcite did not return a plan tree.</p>}
    </section> : <OperatorBuild branches={branches} status={running ? 'Live planner trace' : replay.frame?.label}/>}
    <div className="graph-caption">
      <div><h3>{groupedByRelation ? 'Relation-group graph' : 'RelSet graph'}</h3><p>{groupedByRelation
        ? 'Browse expressions grouped by their relations. Dependencies come from recorded join orders.'
        : 'Select a set to inspect its alternatives. Dashed arrows stay in the same column.'}</p></div>
      <div className="graph-controls">
        {dependencyControls}
        <button type="button" className="quiet-button" aria-haspopup="dialog" disabled={!all.length}
          onClick={() => setFullscreen(true)}>Fullscreen</button>
      </div>
    </div>
    <SearchGraph nodes={nodes} visible={new Map(all.map(group => [group.graph.id, group.graph]))}
      links={state.links} selection={activeId} onSelect={select} memo allDependencies={allDependencies}
      fullscreen={{ open: fullscreen, onClose: () => setFullscreen(false), controls: dependencyControls }}/>

    {active && <div className="set-inspector">
      <div className="inspector-heading">
        <div><h3>{active.graph.label}{!activeId?.startsWith('aliases:') ? ' · RelSet #' + activeId : ''}</h3>
          <p>{expressions.length} expressions · {active.rejected.length} dropped</p></div>
        {!running && replay.scope !== activeId && <button type="button" className="quiet-button" onClick={() => {
          select(null);
          replay.replaySet(activeId);
        }}>Replay this set</button>}
      </div>
      <div className="choice-columns">
        <div><h4>Plan alternatives</h4>
          {expressions.slice(0, limit).map(event => <button type="button" key={event.node_id} className="choice-row"
            aria-pressed={event.node_id === expression} onClick={() => setExpression(event.node_id)}>
            <strong>{operatorName(event.op)}</strong>
            <span>{state.chosen.has(event.node_id!) ? 'In final plan' : best.has(event.node_id) ? 'Best in subset' : event.join_order || 'Alternative'}</span>
            <small>{formatNumber(event.cost)}</small>
          </button>)}
          {expressions.length > limit && <button type="button" className="quiet-button"
            onClick={() => setLimit(limit + pageSize)}>Show more alternatives</button>}
        </div>
        <div><h4>Dropped alternatives</h4>
          {!duplicateOps.size && <p>No drops recorded for this set.</p>}
          {[...duplicateOps].slice(0, limit).map(([label, count]) =>
            <div key={label} className="reason-row"><span>{label}</span><b>{count}</b></div>)}
          {duplicateOps.size > limit && <button type="button" className="quiet-button"
            onClick={() => setLimit(limit + pageSize)}>Show more reasons</button>}
        </div>
      </div>
      {trees.length > 0 && <div className="plan-preview">
        <div className="plan-heading"><h4>Expression tree</h4></div>
        {trees.map(tree => <TreeGraph key={tree.id} plan={tree}/>)}
      </div>}
    </div>}

  </section>;
}
