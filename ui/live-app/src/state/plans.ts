import { createContext } from 'react';
import type { DisplayTree, PlanNode } from '../types';

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
export const formatNumber = (value: number | null) =>
  value !== null && Number.isFinite(value) ? numberFormat.format(value) : '—';

export function joinTypeLabel(type?: string) {
  const normalized = type?.trim().toLowerCase().replace(/_/g, ' ');
  if (!normalized) return undefined;
  const label = normalized[0].toUpperCase() + normalized.slice(1);
  return ['left', 'right', 'full'].includes(normalized) ? label + ' outer' : label;
}

const palette = ['#4979c3', '#008976', '#a6527c', '#aa661d', '#7262bd', '#3c829a', '#9a6f32', '#6b8444'];

export const RelationColors = createContext(new Map<string, string>());

export function relationColors(relations: string[]) {
  return new Map([...new Set(relations)].map((relation, index) => [relation,
    palette[index] ?? 'hsl(' + (index * 137.5 % 360) + ' 57% 37%)',
  ]));
}

export function aliases(set: string) {
  return set.replace(/^\{|\}$/g, '').split(',').map(alias => alias.trim()).filter(Boolean).sort();
}

export function setLabel(names: string[]) {
  return '{' + names.join(', ') + '}';
}

export function operatorName(op: string) {
  const clean = op.replace(/^(?:Enumerable|Jdbc|Logical)+/i, '');
  if (clean === 'NestLoop' || clean === 'NestedLoopJoin') return 'Nested Loop';
  if (clean === 'SeqScan') return 'Seq Scan';
  if (clean === 'PathPrecheck') return 'Early cost check';
  if (clean === 'OtherPath') return 'Unclassified path';
  return clean.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

export function isInternal(op: string) {
  return /Converter|^RelSubset$|^MultiJoin$/i.test(op);
}

export function isBaseScan(node: DisplayTree) {
  return node.relations.length === 1 && /^(?:(?:Seq|Index|Index Only|Bitmap Heap|Table|Tid|Tid Range|Foreign|Sample) Scan)$/.test(node.name);
}

function relationNames(children: DisplayTree[]) {
  return [...new Set(children.flatMap(child => child.relations))];
}

export function postgresPlan(node: PlanNode, id = 'pg-root'): DisplayTree {
  const children = (node.Plans ?? [])
    .filter(child => !['InitPlan', 'SubPlan'].includes(child['Parent Relationship'] ?? ''))
    .map((child, index) => postgresPlan(child, id + '.' + index));
  const subplans = (node.Plans ?? [])
    .filter(child => ['InitPlan', 'SubPlan'].includes(child['Parent Relationship'] ?? ''))
    .map((child, index) => postgresPlan(child, id + '.sub.' + index));
  const alias = node.Alias ?? node['Relation Name'];
  return {
    id, name: operatorName(node['Node Type'] ?? 'Plan'),
    joinType: node['Join Type'],
    rows: node['Plan Rows'] ?? null, cost: node['Total Cost'] ?? null,
    label: alias && node['Relation Name'] && alias !== node['Relation Name'] ? alias + ' · ' + node['Relation Name'] : alias,
    relations: alias ? [alias] : relationNames(children),
    children: [...children, ...subplans],
  };
}

export function tableAliases(node: PlanNode, names = new Map<string, Set<string>>()): Map<string, Set<string>> {
  const table = node['Relation Name'];
  if (table) {
    const key = table.toLowerCase();
    const values = names.get(key) ?? new Set<string>();
    values.add(node.Alias ?? table);
    names.set(key, values);
  }
  node.Plans?.forEach(child => tableAliases(child, names));
  return names;
}

export function calcitePlan(text: string, tables: Map<string, Set<string>>): DisplayTree | null {
  const lines = text.split('=== VOLCANO MEMO DUMP ===', 1)[0].split('\n');
  const roots: DisplayTree[] = [];
  const stack: { indent: number; children: DisplayTree[] }[] = [];
  for (const [index, line] of lines.entries()) {
    const match = /^(\s*)([\w$]+)(?=\(|:|$)/.exec(line);
    if (!match || !line.includes('rowcount')) continue;
    const [, spacing, op] = match;
    while (stack.length && stack[stack.length - 1].indent >= spacing.length) stack.pop();
    const siblings = stack[stack.length - 1]?.children ?? roots;
    if (isInternal(op)) continue;
    const rows = /rowcount\s*=\s*([\d.eE+-]+)/.exec(line);
    const cost = /cumulative cost\s*=\s*\{[^,]+,\s*([\d.eE+-]+)\s+cpu,\s*([\d.eE+-]+)\s+io/.exec(line);
    const table = /table=\[\[([^\]]+)\]\]/.exec(line)?.[1].split(',').pop()?.trim();
    const knownAliases = table ? tables.get(table.toLowerCase()) : undefined;
    const alias = knownAliases?.size === 1 ? [...knownAliases][0] : table;
    const node: DisplayTree = {
      id: 'calcite-' + index, name: operatorName(op),
      joinType: /joinType=\[([^\]]+)\]/.exec(line)?.[1],
      rows: rows ? Number(rows[1]) : null, cost: cost ? Number(cost[1]) + Number(cost[2]) : null,
      label: alias && alias !== table ? alias + ' · ' + table : table,
      relations: alias ? [alias] : [], children: [],
    };
    siblings.push(node);
    stack.push({ indent: spacing.length, children: node.children });
  }

  function inheritRelations(node: DisplayTree) {
    node.children.forEach(inheritRelations);
    if (node.children.length) node.relations = relationNames(node.children);
  }
  roots.forEach(inheritRelations);
  if (roots.length === 1) return roots[0];
  if (roots.length > 1) return { id: 'calcite-root', name: 'Plan', rows: null, cost: null, relations: relationNames(roots), children: roots };
  return null;
}

export function joinOrder(tree: DisplayTree): string {
  if (tree.name.endsWith('Join') || tree.name === 'Nested Loop') {
    const children = tree.children.map(joinOrder);
    return children.length === 2 && children.every(Boolean) ? '(' + children.join(' + ') + ')' : '';
  }
  if (tree.children.length === 1) return joinOrder(tree.children[0]);
  return !tree.children.length && tree.relations.length === 1 ? tree.relations[0] : '';
}

export function joinMethods(tree: DisplayTree): string[] {
  const isJoin = tree.name.endsWith('Join') || tree.name === 'Nested Loop';
  return [...(isJoin ? [tree.name] : []), ...tree.children.flatMap(joinMethods)];
}
