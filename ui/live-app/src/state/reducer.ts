import type { CalciteEvent, Derivation, DisplayTree, GraphNode, PgEvent, ReplayPoint } from '../types';
import { aliases, isInternal, operatorName, setLabel } from './plans';

const kept = (event: PgEvent) => event.status === 'accepted' || event.status === 'final';
export const pruned = (event: PgEvent) => event.status === 'rejected' || event.status === 'removed';
const pgKey = (event: PgEvent) => aliases(event.relation_set).join(',');
const memoKey = (event: CalciteEvent) => event.extra.memo_set_id ??
  (aliases(event.set_id).length ? 'aliases:' + aliases(event.set_id).join(',') : '');
const byCost = (a: PgEvent, b: PgEvent) =>
  (a.total_cost ?? Infinity) - (b.total_cost ?? Infinity) || a.seq - b.seq;

export function pgReason(event: PgEvent) {
  if (event.reason === 'precheck_reject') return 'Cost bound at precheck';
  if (event.reason === 'dominated_by_cheaper') return 'Dominated on cost';
  if (event.reason === 'dominated_by_pathkeys') return 'Dominated on ordering';
  return 'Dominated in path comparison';
}

export function reducePg(events: PgEvent[], count: number) {
  const paths = new Map<string, PgEvent>();
  for (let i = 0; i < count; i++) {
    const event = events[i];
    if (event.candidate_id && event.type === 'path_event') {
      const previous = paths.get(event.candidate_id);
      // Pathlist snapshots confirm survival but omit the original input pointers.
      paths.set(event.candidate_id, previous ? {
        ...event,
        child_candidate_ids: event.child_candidate_ids.length ? event.child_candidate_ids : previous.child_candidate_ids,
        extra: { ...previous.extra, ...event.extra },
      } : event);
    }
  }
  const groups = new Map<string, PgEvent[]>();
  for (const path of paths.values()) {
    const key = pgKey(path);
    if (!key) continue;
    let items = groups.get(key);
    if (!items) groups.set(key, items = []);
    items.push(path);
  }
  const sets = new Map([...groups].map(([id, candidates]) => {
    const relations = aliases(candidates[0].relation_set);
    const survivors = candidates.filter(kept).sort(byCost);
    const rejected = candidates.filter(pruned).sort(byCost);
    const pending = candidates.filter(candidate => candidate.status === 'generated');
    const winner = survivors.find(path => !path.extra.required_outer || path.extra.required_outer === '(b)') ?? survivors[0];
    const graph: GraphNode = {
      id, relations, level: relations.length,
      label: setLabel(relations),
      detail: 'Kept ' + survivors.length + ' / generated ' + candidates.length,
    };
    return [id, { graph, candidates, survivors, rejected, pending, winner }] as const;
  }));
  return { paths, sets };
}

export function pgInputs(candidate: PgEvent | undefined, paths: Map<string, PgEvent>) {
  if (!candidate) return [];
  const order = joinInputs(candidate.join_order);
  const childIds = candidate.child_candidate_ids.length === 2 ? candidate.child_candidate_ids : [];
  return [0, 1].flatMap(index => {
    const id = childIds[index];
    const path = id ? paths.get(id) : undefined;
    const relations = path ? pgKey(path) : order[index]?.join(',');
    return relations ? [relations] : [];
  });
}

function joinInputs(order: string): string[][] {
  if (!order.startsWith('(') || !order.endsWith(')')) return [];
  let depth = 0;
  for (let i = 1; i < order.length - 1; i++) {
    if (order[i] === '(' || order[i] === '{') depth++;
    if (order[i] === ')' || order[i] === '}') depth--;
    if (depth === 0 && order[i] === ',') {
      return [order.slice(1, i), order.slice(i + 1, -1)]
        .map(input => input.replace(/[(){}]/g, '').split(',').map(alias => alias.trim()).filter(alias => alias && alias !== '?').sort());
    }
  }
  return [];
}

export function pgTree(candidate: PgEvent, paths: Map<string, PgEvent>, seen = new Set<string>()): DisplayTree {
  const id = candidate.candidate_id ?? 'pg-' + candidate.seq;
  const relations = aliases(candidate.relation_set);
  const order = joinInputs(candidate.join_order);
  const next = new Set(seen).add(id);
  const children = seen.has(id) ? [] : candidate.child_candidate_ids.map((childId, index) => {
    const child = childId ? paths.get(childId) : undefined;
    const recorded = candidate.extra.input_path;
    // A temporary input can reuse the address of a different path seen earlier.
    if (recorded && (!child || child.op !== recorded.op || child.join_order !== recorded.join_order ||
        child.total_cost !== recorded.cost || child.rows !== recorded.rows)) {
      return { id: id + '.input.' + index, name: operatorName(recorded.op), rows: recorded.rows, cost: recorded.cost,
        label: relations.join(', '), relations, children: [] };
    }
    if (!child) {
      const input = candidate.child_candidate_ids.length === 1 ? relations : order[index] ?? [];
      return { id: id + '.input.' + index, name: 'Unresolved input', rows: null, cost: null,
        label: input.join(', '), relations: input, children: [] };
    }
    const tree = pgTree(child, paths, next);
    return candidate.op === 'HashJoin' && index === 1
      ? { id: tree.id + '.hash', name: 'Hash', rows: tree.rows, cost: null, relations: tree.relations, children: [tree] }
      : tree;
  });
  return {
    id, name: operatorName(candidate.op), cost: candidate.total_cost, rows: candidate.rows,
    label: relations.length === 1 ? relations[0] : undefined, relations, children,
  };
}

export function pgReplay(events: PgEvent[]): ReplayPoint[] {
  const seen = new Set<string>();
  const replacing = new Set<string>();
  const points: ReplayPoint[] = [];
  for (const [index, event] of events.entries()) {
    const focus = pgKey(event);
    if (!focus || event.type !== 'path_event' || !event.candidate_id || event.status === 'final') continue;
    if (event.op === 'PathPrecheck' && event.status !== 'rejected') continue;
    const key = [focus, event.op, event.status, event.reason].join('|');
    const replacement = event.status === 'accepted' && replacing.delete(focus);
    if (event.status === 'removed') replacing.add(focus);
    if (seen.has(key) && event.status !== 'removed' && !replacement) continue;
    seen.add(key);
    const op = operatorName(event.op);
    const label = event.status === 'generated' ? op + ' considered'
      : event.status === 'accepted' ? op + ' kept'
      : event.status === 'removed' ? op + ' replaced'
      : op + ' pruned';
    points.push({ index: index + 1, focus, candidate: event.candidate_id, label });
  }
  return points;
}

function addUncoveredTrees<T>(roots: DisplayTree[], candidates: T[], relations: (candidate: T) => string[],
                              build: (candidate: T) => DisplayTree[], scope?: string[]) {
  const covered = new Set(roots.flatMap(root => root.relations));
  for (const candidate of candidates) {
    const names = relations(candidate);
    if (!names.length || names.some(name => covered.has(name) || (scope && !scope.includes(name)))) continue;
    roots.push(...build(candidate));
    names.forEach(name => covered.add(name));
  }
  return roots;
}

export function pgBuild(state: ReturnType<typeof reducePg>, frame?: ReplayPoint, scope?: string | null) {
  const active = frame?.candidate ? state.paths.get(frame.candidate) : undefined;
  const focus = active && !pruned(active) ? active : (frame ? state.sets.get(frame.focus)?.winner : undefined);
  const roots = focus ? [pgTree(focus, state.paths)] : [];
  const survivors = [...state.sets.values()].sort((a, b) => b.graph.level - a.graph.level)
    .flatMap(set => set.winner ? [set.winner] : []);
  return addUncoveredTrees(roots, survivors, path => aliases(path.relation_set), path => [pgTree(path, state.paths)],
    scope ? scope.split(',') : undefined);
}

function calciteInputs(event: CalciteEvent, byNode: Map<string, CalciteEvent>) {
  if (!event.input_node_ids.length && !event.extra.memo_set_id && /Join$/.test(event.op)) {
    return joinInputs(event.join_order).filter(input => input.length).map(input => 'aliases:' + input.join(','));
  }
  return event.input_node_ids.map((id, i) => (event.extra.input_memo_set_ids?.[i]
    ?? (byNode.has(id) ? memoKey(byNode.get(id)!) : ''))
    || (event.input_set_ids[i] ? 'aliases:' + aliases(event.input_set_ids[i]!).join(',') : ''));
}

export function reduceCalcite(events: CalciteEvent[], count: number, canonical = false) {
  const byNode = new Map<string, CalciteEvent>();
  const byRel = new Map<number, CalciteEvent>();
  const originalBySubset = new Map<string, CalciteEvent>();
  const best = new Map<string, CalciteEvent>();
  const chosen = new Set<string>();
  const groups = new Map<string, {
    relations: string[]; expressions: Map<string, CalciteEvent>; rejected: CalciteEvent[];
  }>();
  let root: CalciteEvent | undefined;
  let membership: Record<string, number[]> | undefined;

  for (let i = 0; i < count; i++) {
    const event = events[i];
    if (event.extra.memo_membership) membership = event.extra.memo_membership;
    if (event.type === 'subset_winner' && event.extra.subset_id) {
      best.set(event.extra.subset_id, event);
      if (event.extra.root_subset) root = event;
    }
    if (event.type === 'best_changed' && event.node_id) chosen.add(event.node_id);
    if (event.node_id && event.type === 'node_registered') byNode.set(event.node_id, event);
    if (event.extra.rel_id !== undefined && event.type === 'node_registered') byRel.set(event.extra.rel_id, event);
    if (event.extra.subset_id && event.type === 'node_registered' && event.op !== 'RelSubset' &&
        !originalBySubset.has(event.extra.subset_id)) {
      originalBySubset.set(event.extra.subset_id, event);
    }

    const id = memoKey(event);
    if (!id || isInternal(event.op)) continue;
    let group = groups.get(id);
    if (!group) groups.set(id, group = { relations: [], expressions: new Map(), rejected: [] });
    const relations = aliases(event.set_id);
    if (relations.length > group.relations.length) group.relations = relations;
    if (event.node_id && (event.type === 'node_registered' || event.type === 'subset_winner' || event.type === 'best_changed')) {
      const previous = group.expressions.get(event.node_id);
      if (!previous || (previous.cost === null && event.cost !== null)) group.expressions.set(event.node_id, event);
    }
    if (event.type === 'duplicate_dropped' || event.type === 'pruned') group.rejected.push(event);
  }

  if (canonical && membership && Object.keys(membership).length) {
    for (const id of groups.keys()) {
      if (!id.startsWith('aliases:') && !(id in membership)) groups.delete(id);
    }
    for (const [id, members] of Object.entries(membership)) {
      const group = groups.get(id);
      if (!group) continue;
      const allowed = new Set(members);
      for (const [nodeId, event] of group.expressions) {
        if (event.extra.rel_id !== undefined && !allowed.has(event.extra.rel_id)) group.expressions.delete(nodeId);
      }
      for (const relId of members) {
        const event = byRel.get(relId);
        if (event?.node_id && !isInternal(event.op) && !group.expressions.has(event.node_id)) {
          group.expressions.set(event.node_id, event);
        }
      }
    }
  }

  const sets = new Map([...groups].filter(([, group]) => group.expressions.size > 0).map(([id, group]) => {
    const graph: GraphNode = {
      id, relations: group.relations, level: group.relations.length,
      label: setLabel(group.relations),
      detail: group.expressions.size + (group.expressions.size === 1 ? ' expression' : ' expressions'),
    };
    return [id, { ...group, graph }] as const;
  }));
  const links = new Map<string, Derivation>();
  for (const [id, group] of sets) {
    for (const event of group.expressions.values()) {
      const inputs = [...new Set(calciteInputs(event, byNode))]
        .filter(input => input !== id && sets.has(input)).sort();
      if (inputs.length) links.set([id, ...inputs].join('|'), { target: id, inputs });
    }
  }
  return { sets, byNode, originalBySubset, best, chosen, root, links: [...links.values()] };
}

type CalciteState = ReturnType<typeof reduceCalcite>;

export function calciteTree(event: CalciteEvent, state: CalciteState, seen = new Set<string>()): DisplayTree[] {
  const id = event.node_id ?? String(event.seq);
  if (seen.has(id)) return [];
  const next = new Set(seen).add(id);
  const children = event.input_node_ids.flatMap((input, index) => {
    const child = state.best.get(input) ?? state.originalBySubset.get(input) ?? state.byNode.get(input);
    if (child && child.op !== 'RelSubset') {
      const plans = calciteTree(child, state, next);
      if (plans.length) return plans;
    }
    const relations = aliases(event.input_set_ids[index] ?? '');
    return [{ id: id + '.input.' + index, name: 'Pending input', relations,
      label: relations.length ? setLabel(relations) : undefined, rows: null, cost: null, children: [] }];
  });
  if (!children.length && !event.extra.memo_set_id && /Join$/.test(event.op)) {
    for (const [index, input] of joinInputs(event.join_order).entries()) {
      if (input.length) children.push({
        id: id + '.recorded.' + index, name: 'Recorded input set', relations: input,
        label: setLabel(input), rows: null, cost: null, children: [],
      });
    }
  }
  if (isInternal(event.op)) return children;
  const relations = aliases(event.set_id);
  return [{ id, name: operatorName(event.op), rows: event.rows, cost: event.cost,
    label: relations.length === 1 ? relations[0] : undefined, relations, children }];
}

export function calciteReplay(events: CalciteEvent[]): ReplayPoint[] {
  const seen = new Set<string>();
  return events.flatMap((event, index) => {
    const focus = memoKey(event);
    if (!focus || !event.node_id || isInternal(event.op)) return [];
    const label = event.type === 'node_registered' ? operatorName(event.op) + ' added'
      : event.type === 'subset_winner' ? operatorName(event.op) + ' leads its subset'
      : event.type === 'duplicate_dropped' ? operatorName(event.op) + ' duplicate skipped'
      : event.type === 'pruned' ? operatorName(event.op) + ' pruned' : '';
    if (!label) return [];
    const key = [focus, event.op, event.type].join('|');
    if (seen.has(key) && event.type !== 'subset_winner') return [];
    seen.add(key);
    return [{ index: index + 1, focus, candidate: event.node_id, label }];
  });
}

export function calciteBuild(state: CalciteState, frame?: ReplayPoint, scope?: string | null) {
  const active = frame?.candidate ? state.byNode.get(frame.candidate) : undefined;
  const set = frame ? state.sets.get(frame.focus) : undefined;
  const best = [...state.best.values()];
  const focus = active ?? best.find(event => memoKey(event) === frame?.focus && !isInternal(event.op))
    ?? set?.expressions.values().next().value ?? (!scope ? state.root : undefined);
  const roots = focus ? calciteTree(focus, state) : [];
  const choices = [...best.filter(event => !isInternal(event.op)).sort((a, b) => b.level - a.level),
    ...[...state.byNode.values()].filter(event => event.level === 1 && /Scan$/.test(event.op))];
  return addUncoveredTrees(roots, choices, event => aliases(event.set_id), event => calciteTree(event, state),
    scope ? state.sets.get(scope)?.graph.relations ?? [] : undefined);
}
