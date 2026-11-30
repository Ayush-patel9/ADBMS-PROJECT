import { useContext, useId, useMemo, type CSSProperties, type ReactNode } from 'react';
import type { Derivation, GraphNode } from '../types';
import { RelationColors } from '../state/plans';
import GraphFullscreen from './GraphFullscreen';

const nodeWidth = 154;
const nodeHeight = 47;
const gap = 15;
const columnWidth = 220;
const top = 43;
const laneGap = 12;
const firstLane = 22;

type Position = { x: number; y: number; level: number };
type SameLevelEdge = { source: string; target: string; lane: number; from: number; to: number };
type VisibleSameLevelEdge = SameLevelEdge & { active: boolean; muted: boolean };

const edgeKey = (source: string, target: string) => `${source}|${target}`;

function graphLayout(nodes: GraphNode[], links: Derivation[]) {
  const columns = new Map<number, GraphNode[]>();
  for (const node of nodes) {
    const column = columns.get(node.level) ?? [];
    column.push(node);
    columns.set(node.level, column);
  }
  const positions = new Map<string, Position>();
  const levels = [...columns].sort(([a], [b]) => a - b).map(([level, column]) => {
    column.forEach(({ id }, row) => positions.set(id, { x: 0, y: top + row * (nodeHeight + gap), level }));
    return { level, column, x: 0 };
  });

  const edges = new Map<string, SameLevelEdge>();
  for (const { target, inputs } of links) {
    const end = positions.get(target);
    for (const source of inputs) {
      const start = positions.get(source);
      if (!start || !end || source === target || start.level !== end.level) continue;
      edges.set(edgeKey(source, target), { source, target, lane: 0, from: start.y, to: end.y });
    }
  }

  // Give overlapping vertical spans separate lanes and reuse lanes for disjoint spans.
  const laneEnds = new Map<number, number[]>();
  const ordered = [...edges.values()].sort((a, b) => Math.min(a.from, a.to) - Math.min(b.from, b.to));
  for (const edge of ordered) {
    const level = positions.get(edge.source)!.level;
    const lanes = laneEnds.get(level) ?? [];
    const start = Math.min(edge.from, edge.to);
    const free = lanes.findIndex(end => end < start);
    edge.lane = free === -1 ? lanes.length : free;
    lanes[edge.lane] = Math.max(edge.from, edge.to);
    laneEnds.set(level, lanes);
  }

  let x = 23;
  let width = 198;
  for (const level of levels) {
    level.x = x;
    for (const { id } of level.column) positions.get(id)!.x = x;
    const lanes = laneEnds.get(level.level)?.length ?? 0;
    const right = nodeWidth + (lanes ? firstLane + (lanes - 1) * laneGap : 0);
    width = x + right + 21;
    x += Math.max(columnWidth, right + 32);
  }
  return { levels, positions, edges, width };
}

function spaceEdgePorts(edges: VisibleSameLevelEdge[]) {
  // Only displayed edges need ports. Leave the middle free for cross-column links.
  for (const [nodeKey, yKey, start, end] of [['source', 'from', 8, 18], ['target', 'to', 25, 41]] as const) {
    const ports = new Map<string, VisibleSameLevelEdge[]>();
    for (const edge of edges) {
      const list = ports.get(edge[nodeKey]) ?? [];
      list.push(edge);
      ports.set(edge[nodeKey], list);
    }
    for (const list of ports.values()) {
      list.sort((a, b) => a.lane - b.lane).forEach((edge, index) => {
        edge[yKey] += list.length === 1 ? (start + end) / 2 : start + (end - start) * index / (list.length - 1);
      });
    }
  }
}

function sameLevelPath(x: number, { from, to, lane }: SameLevelEdge) {
  const route = x + firstLane + lane * laneGap;
  const turn = 7;
  const direction = Math.sign(to - from);
  return `M${x},${from} H${route - turn} Q${route},${from} ${route},${from + direction * turn}` +
    ` V${to - direction * turn} Q${route},${to} ${route - turn},${to} H${x + 5}`;
}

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

export default function SearchGraph({ nodes, visible, links, selection, onSelect, memo, allDependencies, fullscreen }: {
  nodes: GraphNode[];
  visible: Map<string, GraphNode>;
  links: Derivation[];
  selection: string | null;
  onSelect: (id: string) => void;
  memo?: boolean;
  allDependencies?: boolean;
  fullscreen?: { open: boolean; onClose: () => void; controls: ReactNode };
}) {
  const marker = useId();
  const palette = useContext(RelationColors);
  const layout = useMemo(() => graphLayout(nodes, links), [nodes, links]);

  const highlighted = new Set<string>();
  for (const link of links) {
    if (link.target === selection) link.inputs.forEach(id => highlighted.add(id));
    if (selection && link.inputs.includes(selection)) highlighted.add(link.target);
  }
  const primaryLinks = new Map<string, Derivation>();
  links.forEach(link => primaryLinks.set(link.target, primaryLinks.get(link.target) ?? link));
  const height = Math.max(top + 62, ...[...visible.keys()].map(id => (layout.positions.get(id)?.y ?? top) + nodeHeight + 14));
  const label = memo ? 'Volcano RelSet dependencies' : 'PostgreSQL join dependencies';

  function canvas(markerId: string, scale = 1) {
    const sameLevel = new Map<string, VisibleSameLevelEdge>();
    const crossLevel = links.flatMap(link => {
      const target = layout.positions.get(link.target);
      if (!target || !visible.has(link.target)) return [];
      const active = selection === link.target || (selection !== null && link.inputs.includes(selection));
      const muted = selection !== null && !active;
      if (muted && memo) return [];
      const inputs = link.inputs.flatMap(id => {
        const point = layout.positions.get(id);
        return point && visible.has(id) ? [{ id, ...point }] : [];
      });
      if (memo && !active && !allDependencies && inputs.some(source => source.x >= target.x)) return [];
      for (const source of inputs) {
        const key = edgeKey(source.id, link.target);
        const edge = layout.edges.get(key);
        const existing = sameLevel.get(key);
        if (edge && (!existing || active)) sameLevel.set(key, { ...edge, active, muted });
      }
      const sources = inputs.filter(source => source.x !== target.x);
      return sources.length ? [{ link, target, sources, active, muted }] : [];
    });
    spaceEdgePorts([...sameLevel.values()]);

    return <div className="graph-canvas-frame" style={{ width: Math.ceil(layout.width * scale), height: Math.ceil(height * scale) }}>
      <div className="search-graph" style={{ width: layout.width, height, transform: `scale(${scale})` }}>
        <svg width={layout.width} height={height} className="search-edges" aria-hidden="true">
          <defs>
            <marker id={markerId} markerWidth="7" markerHeight="7" refX="6.5" refY="3.5" orient="auto">
              <path d="M0 0L7 3.5L0 7Z" fill="context-stroke"/>
            </marker>
            <marker id={markerId + '-same-level'} markerUnits="userSpaceOnUse"
              markerWidth="9" markerHeight="6" refX="8" refY="3" orient="auto">
              <path d="M0 0L9 3L0 6Z" fill="context-stroke"/>
            </marker>
          </defs>
          {crossLevel.map(({ link, target, sources, active, muted }) => {
            const ty = target.y + nodeHeight / 2;
            const forward = sources.every(source => source.x < target.x);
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
                  markerEnd={forward ? undefined : 'url(#' + markerId + ')'}/>;
              })}
              {forward && <path d={'M' + joint + ',' + ty + ' H' + target.x} markerEnd={'url(#' + markerId + ')'}/>}
            </g>;
          })}
          {[...sameLevel].map(([key, edge]) => {
            const d = sameLevelPath(layout.positions.get(edge.source)!.x + nodeWidth, edge);
            return <g key={key} className={edge.muted ? 'edge-muted' : undefined}>
              <path className="same-level-halo" d={d}/>
              <path className="same-level-edge" data-active={edge.active || undefined} d={d}
                data-source={edge.source} data-target={edge.target} markerEnd={'url(#' + markerId + '-same-level)'}/>
            </g>;
          })}
        </svg>
        {layout.levels.map(({ level, x }) => <span key={level} className="graph-column-label"
          style={{ left: x }}>{level === 0 ? 'No base relation' : level === 1 ? 'Base relations' : level + ' relations'}</span>)}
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

  return <div className="graph-container">
    {visible.size ? <div className="graph-scroll" tabIndex={0} aria-label={label}>{canvas(marker)}</div>
      : <div className="graph-empty">Step forward to see relations enter the search.</div>}
    {fullscreen && <GraphFullscreen {...fullscreen} width={layout.width} height={height}>
      {scale => canvas(marker + '-fullscreen', scale)}
    </GraphFullscreen>}
  </div>;
}
