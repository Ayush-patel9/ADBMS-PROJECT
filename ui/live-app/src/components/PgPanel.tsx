import { useMemo, useState } from 'react';
import type { Derivation, DisplayTree, PgEvent } from '../types';
import { aliases, formatNumber, operatorName } from '../state/plans';
import { pgBuild, pgInputs, pgReason, pgReplay, pgTree, pruned, reducePg } from '../state/reducer';
import OperatorBuild from './OperatorBuild';
import SearchGraph from './SearchGraph';
import Timeline, { useReplay } from './Timeline';
import TreeGraph from './TreeGraph';

const pageSize = 8;

function pathOrder(event: PgEvent) {
  const order = event.join_order.trim();
  const relations = aliases(event.relation_set);
  if (order && order !== '?' && !order.startsWith('{')) return order;
  return relations.length === 1 ? relations[0] : 'Join order not recorded';
}

function Candidate({ event, onClick, note, active }: {
  event: PgEvent; onClick?: () => void; note?: string; active?: boolean;
}) {
  const content = <><strong>{operatorName(event.op)}</strong><span className="path-detail">{note ?? pathOrder(event)}</span>
    <small>{formatNumber(event.total_cost)}</small></>;
  return onClick
    ? <button type="button" className="choice-row" aria-pressed={active} onClick={onClick}>{content}</button>
    : <div className="choice-row">{content}</div>;
}

export default function PgPanel({ events, plan, running }: { events: PgEvent[]; plan: DisplayTree | null; running: boolean }) {
  const [selection, setSelection] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<string | null>(null);
  const [limit, setLimit] = useState(pageSize);
  const points = useMemo(() => pgReplay(events), [events]);
  const replay = useReplay(points, running);
  const complete = useMemo(() => reducePg(events, events.length), [events]);
  const nodes = useMemo(() => [...complete.sets.values()].map(group => group.graph), [complete]);
  const state = useMemo(() => running || replay.final ? complete : reducePg(events, replay.frame?.index ?? 0),
    [complete, events, running, replay.final, replay.frame]);
  const branches = useMemo(() => replay.final ? [] : pgBuild(state, replay.frame, replay.scope),
    [state, replay.final, replay.frame, replay.scope]);
  const activeId = selection ?? replay.frame?.focus ?? null;
  const active = activeId ? state.sets.get(activeId) : undefined;
  const frameCandidate = replay.frame?.candidate ? state.paths.get(replay.frame.candidate) : undefined;
  const explicit = candidate ? state.paths.get(candidate) : undefined;
  const activeCandidate = explicit ?? (replay.frame?.focus === activeId ? frameCandidate : undefined);
  const preview = activeCandidate && (explicit || !pruned(activeCandidate))
    ? activeCandidate : active?.winner;
  const display = preview ? pgTree(preview, state.paths) : null;
  const groups = [...state.sets.values()];
  const totals = groups.reduce((sum, group) => ({
    generated: sum.generated + group.candidates.length,
    kept: sum.kept + group.survivors.length,
    pruned: sum.pruned + group.rejected.length,
  }), { generated: 0, kept: 0, pruned: 0 });
  const prunedShare = totals.generated ? Math.round(100 * totals.pruned / totals.generated) : 0;
  const links: Derivation[] = groups.flatMap(group => {
    const focusedPath = activeId === group.graph.id ? preview : undefined;
    const path = focusedPath ?? group.winner ?? group.candidates.find(item => item.child_candidate_ids.length);
    const inputs = pgInputs(path, state.paths).filter(input => input !== group.graph.id && state.sets.has(input));
    return inputs.length ? [{ target: group.graph.id, inputs: [...new Set(inputs)] }] : [];
  });
  const reasons = new Map<string, number>();
  for (const event of active?.rejected ?? []) {
    const reason = pgReason(event);
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  const dominator = activeCandidate?.dominated_by_candidate_id
    ? state.paths.get(activeCandidate.dominated_by_candidate_id) : undefined;

  function select(id: string | null) {
    setSelection(id);
    setCandidate(null);
    setLimit(pageSize);
  }

  return <section className="engine-panel" aria-labelledby="pg-title">
    <header className="engine-heading">
      <div className="engine-symbol pg-symbol" aria-hidden="true">Pg</div>
      <div><div className="engine-name">PostgreSQL</div><h2 id="pg-title">Join search & pruning</h2></div>
      <div className="engine-method">Dynamic programming</div>
    </header>

    <div className="pruning-overview">
      <div className="metrics">
        <div><b>{totals.generated.toLocaleString()}</b><span>Generated</span></div>
        <div className="kept"><b>{totals.kept.toLocaleString()}</b><span>Kept</span></div>
        <div className="pruned"><b>{totals.pruned.toLocaleString()}</b><span>Pruned</span></div>
      </div>
      <div className="pruning-meter">
        <strong>{prunedShare}% pruned</strong>
        <div className="meter-track" aria-hidden="true"><span style={{ width: prunedShare + '%' }}/></div>
      </div>
    </div>

    <Timeline replay={replay} planId="postgresql-plan" scopeLabel={replay.scope ? complete.sets.get(replay.scope)?.graph.label : undefined}/>
    {replay.final ? <section id="postgresql-plan" className="final-plan pg-final-tree">
      <div className="plan-heading"><h3>Final join and scan tree</h3>{plan && <span>Full plan cost {formatNumber(plan.cost)}</span>}</div>
      {plan ? <TreeGraph plan={plan}/> : <p>PostgreSQL did not return a plan tree.</p>}
    </section> : <OperatorBuild branches={branches} status={running ? 'Live planner trace' : replay.frame?.label}/>}
    <div className="graph-caption">
      <div><h3>Join derivations</h3><p>Select a set to see what survived and why.</p></div>
      {selection && <button type="button" className="quiet-button" onClick={() => select(null)}>Clear selection</button>}
    </div>
    <SearchGraph nodes={nodes} visible={new Map(groups.map(group => [group.graph.id, group.graph]))}
      links={links} selection={activeId} onSelect={select}/>

    {active && <div className="set-inspector">
      <div className="inspector-heading">
        <div><h3>{active.graph.label}</h3><p>{active.survivors.length} kept · {active.rejected.length} pruned{active.pending.length > 0 && ' · ' + active.pending.length + ' pending'}</p></div>
        {!running && replay.scope !== activeId && <button type="button" className="quiet-button" onClick={() => {
          select(null);
          replay.replaySet(activeId);
        }}>Replay this set</button>}
      </div>
      <div className="choice-columns">
        <div><h4>Kept paths</h4>
          {active.survivors.slice(0, limit).map(event => <Candidate key={event.seq} event={event}
            active={candidate === event.candidate_id} onClick={() => setCandidate(event.candidate_id)}/>)}
          {!active.survivors.length && <p>No path kept yet.</p>}
        </div>
        <div><h4>Pruning decisions</h4>
          {[...reasons].map(([reason, count]) => <div key={reason} className="reason-row"><span>{reason}</span><b>{count}</b></div>)}
          {active.rejected.length === 0 && <p>No paths pruned yet.</p>}
          {active.rejected.length > 0 && <details>
            <summary>Inspect pruned paths</summary>
            {active.rejected.slice(0, limit).map(event => <Candidate key={event.seq} event={event}
              active={candidate === event.candidate_id} note={pgReason(event)} onClick={() => setCandidate(event.candidate_id)}/>)}
          </details>}
        </div>
      </div>
      {Math.max(active.rejected.length, active.survivors.length) > limit &&
        <button type="button" className="quiet-button" onClick={() => setLimit(limit + pageSize)}>Show more paths</button>}
      {(explicit || activeCandidate && pruned(activeCandidate)) && <div className="plan-preview">
        {explicit && <div className="plan-heading"><h4>Candidate path</h4><span>{pathOrder(explicit)}</span></div>}
        {activeCandidate && pruned(activeCandidate) && <p className="decision-note">
          {pgReason(activeCandidate)}{dominator ? ' · ' + operatorName(dominator.op) + ' at ' + formatNumber(dominator.total_cost) : ''}
          {!explicit && display ? ' · Continuing with a surviving path' : ''}
        </p>}
        {explicit && display && <TreeGraph plan={display}/>}
      </div>}
    </div>}

  </section>;
}
