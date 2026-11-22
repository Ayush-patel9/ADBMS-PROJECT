import type { DisplayTree, Result } from '../types';
import { isBaseScan, joinMethods, joinOrder } from './plans';
import { pgReason, reducePg } from './reducer';

const joinHints = new Map([
  ['Hash Join', 'HashJoin'],
  ['Merge Join', 'MergeJoin'],
  ['Nested Loop', 'NestLoop'],
]);

const isJoin = (node: DisplayTree) => node.name.endsWith('Join') || node.name === 'Nested Loop';

export function planOperators(plan: DisplayTree) {
  const joins = new Map<string, DisplayTree>();
  const scans = new Map<string, DisplayTree>();
  function visit(node: DisplayTree) {
    if (isJoin(node) && node.relations.length) joins.set(relationKey(node), node);
    if (isBaseScan(node)) scans.set(node.relations[0], node);
    node.children.forEach(visit);
  }
  visit(plan);
  return { joins, scans };
}

export function relationKey(node: DisplayTree) {
  return [...node.relations].sort().join(', ');
}

export function planAgreement(pg: DisplayTree, calcite: DisplayTree) {
  const pgOrder = joinOrder(pg);
  const calciteOrder = joinOrder(calcite);
  const pgMethods = joinMethods(pg);
  const calciteMethods = joinMethods(calcite);
  const pgJoins = planOperators(pg).joins;
  const calciteJoins = planOperators(calcite).joins;
  const joinsPresent = pgMethods.length > 0 || calciteMethods.length > 0;
  const matchingRelations = relationKey(pg) === relationKey(calcite);
  if (!joinsPresent || !matchingRelations || !pgOrder || !calciteOrder) {
    return { pgOrder, calciteOrder, pgMethods, calciteMethods, matches: [] };
  }

  const matchingGroups = pgJoins.size === calciteJoins.size && [...pgJoins.keys()].every(key => calciteJoins.has(key));
  const matchingMethods = matchingGroups && [...pgJoins].every(([key, node]) => calciteJoins.get(key)?.name === node.name);
  const sameMix = [...pgMethods].sort().join('|') === [...calciteMethods].sort().join('|');
  return {
    pgOrder, calciteOrder, pgMethods, calciteMethods,
    matches: [
      pgOrder === calciteOrder ? 'Same join order'
        : matchingGroups ? 'Same join grouping, input order differs' : 'Different join grouping',
      matchingMethods ? 'Same methods at matching joins'
        : sameMix ? 'Same mix of join methods' : 'Different join methods',
    ],
  };
}

export function searchSummary(result: Result) {
  const pg = { generated: 0, retained: 0, pruned: 0, reasons: new Map<string, number>() };
  for (const set of reducePg(result.pg_events, result.pg_events.length).sets.values()) {
    pg.generated += set.candidates.length;
    pg.retained += set.survivors.length;
    pg.pruned += set.rejected.length;
    for (const candidate of set.rejected) {
      const reason = pgReason(candidate);
      pg.reasons.set(reason, (pg.reasons.get(reason) ?? 0) + 1);
    }
  }
  const registered = new Set<string>();
  const extracted = new Set<string>();
  let finalBest: number[] | undefined;
  let duplicates = 0;
  let costBounds = 0;
  for (const event of result.calcite_events) {
    if (event.type === 'node_registered' && event.node_id && event.op !== 'RelSubset') registered.add(event.node_id);
    if (event.type === 'best_changed' && event.node_id) extracted.add(event.node_id);
    if (event.type === 'duplicate_dropped') duplicates++;
    if (event.type === 'pruned' && event.reason === 'cost_bound') costBounds++;
    if (event.extra.memo_best_rel_ids) finalBest = event.extra.memo_best_rel_ids;
  }
  const calcite = {
    generated: registered.size + duplicates + costBounds,
    registered: registered.size,
    retained: finalBest?.length ?? extracted.size,
    retentionLabel: finalBest ? 'distinct best expressions across final memo subsets' : 'expressions selected during extraction',
    pruned: duplicates + costBounds, duplicates, costBounds,
  };
  return { pg, calcite };
}

export function pgLabHints(pg: DisplayTree, calcite: DisplayTree): string | null {
  const aliases = new Set<string>();
  const operators: string[] = [];
  function visit(node: DisplayTree): string | null {
    if (node.name === 'Table Scan' && isBaseScan(node)) {
      const alias = node.relations[0];
      if (!/^[a-z_][a-z0-9_]*$/.test(alias) || aliases.has(alias)) return null;
      aliases.add(alias);
      operators.push('SeqScan(' + alias + ')');
      return alias;
    }
    if (node.children.length === 1 && /^(Calc|Filter|Project|Sort|Aggregate)$/.test(node.name)) return visit(node.children[0]);
    const method = joinHints.get(node.name);
    if (!method || node.children.length !== 2 || node.joinType !== 'inner') return null;
    const [outer, inner] = node.children.map(visit);
    if (!outer || !inner) return null;
    operators.push(method + '(' + node.relations.join(' ') + ')');
    return '(' + outer + ' ' + inner + ')';
  }
  const order = visit(calcite);
  if (!order || !order.startsWith('(') || pg.relations.length !== aliases.size ||
      !pg.relations.every(alias => aliases.has(alias))) return null;
  return ['/*=pg_lab=', '  JoinOrder(' + order + ')', ...operators.map(hint => '  ' + hint), '*/'].join('\n');
}
