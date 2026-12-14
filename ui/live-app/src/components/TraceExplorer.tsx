import { useMemo, useState } from 'react';
import { formatNumber, operatorName } from '../state/plans';
import type { Result } from '../types';

const PAGE_SIZE = 30;

export default function TraceExplorer({ result }: { result: Result }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="comparison trace-explorer" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>Search trace events</summary>
    {expanded && <TraceTable result={result}/>}
  </details>;
}

function TraceTable({ result }: { result: Result }) {
  const [engine, setEngine] = useState<'pg' | 'calcite'>('pg');
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const items = useMemo(() => engine === 'pg' ? result.pg_events.map(event => ({
    seq: event.seq, kind: event.status ?? event.type, operator: operatorName(event.op), set: event.relation_set,
    detail: event.reason === 'not_pruned' ? null : event.reason, rows: event.rows, cost: event.total_cost,
  })) : result.calcite_events.map(event => ({
    seq: event.seq, kind: event.type, operator: operatorName(event.op), set: event.set_id,
    detail: event.producing_rule ?? (event.reason === 'not_pruned' ? null : event.reason), rows: event.rows, cost: event.cost,
  })), [engine, result.pg_events, result.calcite_events]);
  const kinds = useMemo(() => [...new Set(items.map(item => item.kind))].sort(), [items]);
  const matches = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return items.filter(item => (!kind || item.kind === kind) &&
      (!keyword || [item.operator, item.set, item.detail].some(field => field?.toLowerCase().includes(keyword))));
  }, [items, kind, search]);
  const start = page * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, matches.length);

  return <>
    <div className="trace-controls">
      <label>Engine<select value={engine} onChange={event => {
        setEngine(event.target.value === 'pg' ? 'pg' : 'calcite');
        setKind('');
        setPage(0);
      }}><option value="pg">PostgreSQL</option><option value="calcite">Apache Calcite</option></select></label>
      <label>Decision<select aria-label="Trace decision" value={kind} onChange={event => {
        setKind(event.target.value);
        setPage(0);
      }}><option value="">All decisions</option>{kinds.map(value => <option value={value} key={value}>
        {value.replace(/_/g, ' ')}</option>)}</select></label>
      <label>Operator, set, or reason<input type="search" value={search} onChange={event => {
        setSearch(event.target.value);
        setPage(0);
      }}/></label>
    </div>
    <p className="comparison-note" role="status">{matches.length ? (start + 1).toLocaleString() + '–' + end.toLocaleString() +
      ' of ' + matches.length.toLocaleString() + ' matching events' : 'No matching events'}
      {result.capture_limits?.[engine] && ' · This trace reached its capture limit.'}</p>
    {matches.length > 0 && <div className="comparison-scroll" tabIndex={0} aria-label="Matching trace events">
      <table className="comparison-table trace-table" aria-label="Matching trace events">
        <thead><tr><th scope="col">Event</th><th scope="col">Decision</th><th scope="col">Operator</th><th scope="col">Set</th>
          <th scope="col">Rule or reason</th><th scope="col">Rows</th><th scope="col">Cost</th></tr></thead>
        <tbody>{matches.slice(start, end).map(item => <tr key={item.seq}>
          <th scope="row">{item.seq}</th><td>{item.kind.replace(/_/g, ' ')}</td><td>{item.operator}</td>
          <td>{item.set}</td><td>{item.detail ?? '—'}</td><td>{formatNumber(item.rows)}</td><td>{formatNumber(item.cost)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    <div className="library-actions"><button type="button" className="quiet-button" disabled={page === 0}
      onClick={() => setPage(value => value - 1)}>Previous events</button>
      <button type="button" className="quiet-button" disabled={end === matches.length}
        onClick={() => setPage(value => value + 1)}>Next events</button></div>
  </>;
}
