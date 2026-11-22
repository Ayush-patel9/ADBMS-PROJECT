import { useContext, useId, useMemo, type CSSProperties } from 'react';
import type { Derivation, GraphNode } from '../types';
import { RelationColors } from '../state/plans';

const nodeWidth = 154;
const nodeHeight = 47;
const gap = 15;
const columnWidth = 220;
const top = 43;

export function colorsFor(palette: Map<string, string>, relations: string[], inputs: string[][] = []): CSSProperties {
  const relationColor = (relation: string) => palette.get(relation) ?? '#89969b';
  const colors = relations.map(relationColor);
  const halves = inputs.map(group => group.map(relationColor));
  const groups = halves.length === 2 && halves.every(group => group.length) ? halves : [colors];
  const stops = groups.flatMap((group, i) => group.map((color, j) => {
    const step = 100 / groups.length / group.length;
    const start = 100 * i / groups.length + j * step;
    return color + ' ' + start + '% ' + (start + step) + '%';
  }));
  return {
    '--relation-color': colors[0] ?? '#89969b',
    '--relation-border': stops.length ? 'linear-gradient(90deg, ' + stops.join(', ') + ')' : '#c8d1d1',
  } as CSSProperties;
}

export default function SearchGraph({ nodes, visible, links, selection, onSelect, memo, allDependencies }: {
  nodes: GraphNode[];
  visible: Map<string, GraphNode>;
  links: Derivation[];
  selection: string | null;
  onSelect: (id: string) => void;
  memo?: boolean;
  allDependencies?: boolean;
}) {
  const marker = useId();
  const palette = useContext(RelationColors);
  const layout = useMemo(() => {
    const columns = new Map<number, GraphNode[]>();
    for (const node of nodes) {
      let column = columns.get(node.level);
      if (!column) columns.set(node.level, column = []);
      column.push(node);
    }
    const levels = [...columns].sort(([a], [b]) => a - b);
    const positions = new Map<string, { x: number; y: number }>();
    levels.forEach(([, column], index) => {
      column.forEach(({ id }, row) => positions.set(id, {
        x: 23 + index * columnWidth,
        y: top + row * (nodeHeight + gap),
      }));
    });
    return { levels, positions, width: 198 + Math.max(0, levels.length - 1) * columnWidth };
  }, [nodes]);

  const highlighted = new Set<string>();
  for (const link of links) {
    if (link.target === selection) link.inputs.forEach(id => highlighted.add(id));
    if (selection && link.inputs.includes(selection)) highlighted.add(link.target);
  }
  const primaryLinks = new Map<string, Derivation>();
  links.forEach(link => primaryLinks.set(link.target, primaryLinks.get(link.target) ?? link));
  const height = Math.max(top + 62, ...[...visible.keys()].map(id => (layout.positions.get(id)?.y ?? top) + nodeHeight + 14));

  if (!visible.size) return <div className="graph-empty">Step forward to see relations enter the search.</div>;

  return <div className="graph-scroll" tabIndex={0} aria-label={memo ? 'Volcano RelSet dependencies' : 'PostgreSQL join dependencies'}>
    <div className="search-graph" style={{ width: layout.width, minHeight: height }}>
      <svg width={layout.width} height={height} className="search-edges" aria-hidden="true">
        <defs>
          <marker id={marker} markerWidth="7" markerHeight="7" refX="6.5" refY="3.5" orient="auto">
            <path d="M0 0L7 3.5L0 7Z" fill="context-stroke"/>
          </marker>
        </defs>
        {links.map(link => {
          const target = layout.positions.get(link.target);
          if (!target) return null;
          const active = selection === link.target || (selection !== null && link.inputs.includes(selection));
          const muted = selection !== null && !active;
          if (muted && memo) return null;
          const sources = link.inputs.flatMap(id => {
            const point = layout.positions.get(id);
            return point ? [{ id, ...point }] : [];
          });
          if (!sources.length) return null;
          const ty = target.y + nodeHeight / 2;
          const forward = sources.every(source => source.x < target.x);
          if (memo && !active && !allDependencies && !forward) return null;
          const joint = target.x - 14;
          const key = [link.target, ...link.inputs].join('|');
          return <g key={key} className={active ? 'edge-active' : muted ? 'edge-muted' : ''}>
            {sources.map(source => {
              const sx = source.x + nodeWidth;
              const sy = source.y + nodeHeight / 2;
              const bend = sx + 0.6 * (joint - sx);
              const tx = target.x + nodeWidth;
              const route = Math.max(sx, tx) + 14;
              const d = forward
                ? 'M' + sx + ',' + sy + ' C' + bend + ',' + sy + ' ' + bend + ',' + ty + ' ' + joint + ',' + ty
                : 'M' + sx + ',' + sy + ' C' + route + ',' + sy + ' ' + route + ',' + ty + ' ' + tx + ',' + ty;
              return <path key={source.id} d={d} data-source={source.id} data-target={link.target}
                markerEnd={forward ? undefined : 'url(#' + marker + ')'}/>;
            })}
            {forward && <path d={'M' + joint + ',' + ty + ' H' + target.x} markerEnd={'url(#' + marker + ')'}/>}
          </g>;
        })}
      </svg>
      {layout.levels.map(([level], index) => <span key={level} className="graph-column-label"
        style={{ left: 23 + index * columnWidth }}>{level === 0 ? 'No base relation' : level === 1 ? 'Base relations' : level + ' relations'}</span>)}
      {nodes.map(({ id }) => {
        const node = visible.get(id);
        const position = layout.positions.get(id);
        if (!node || !position) return null;
        const inputs = primaryLinks.get(id)?.inputs.map(input => visible.get(input)?.relations ?? []);
        return <button type="button" key={id} className={'search-node ' + (memo ? 'memo-set-node' : 'derivation-node')}
          aria-pressed={id === selection} onClick={() => onSelect(id)}
          title={node.label + (memo && !id.startsWith('aliases:') ? ' · RelSet #' + id : '')}
          data-connected={highlighted.has(id) || undefined}
          style={{ ...colorsFor(palette, node.relations, inputs), left: position.x, top: position.y, width: nodeWidth, height: nodeHeight }}>
          <strong><span className="set-name">{node.label}</span>{memo && !id.startsWith('aliases:') && <small>#{id}</small>}</strong>
          <span>{node.detail}</span>
        </button>;
      })}
    </div>
  </div>;
}
