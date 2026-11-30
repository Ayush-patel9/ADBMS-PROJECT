import { hierarchy, tree, type HierarchyPointNode } from 'd3';
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DisplayTree } from '../types';
import { formatNumber, isBaseScan, joinTypeLabel, RelationColors } from '../state/plans';
import { colorsFor } from './SearchGraph';

const boxHeight = 76;
const minBoxWidth = 96;
const maxBoxWidth = 166;
const columnGap = 9;
const levelGap = 26;
const padding = 10;

const hiddenWrappers = new Set([
  'Aggregate', 'Group Aggregate', 'Hash Aggregate',
  'Calc', 'Project', 'Filter', 'Sort', 'Incremental Sort', 'Limit', 'Hash',
]);

function joinAndScanTree(node: DisplayTree): DisplayTree {
  // Collapse only single-input wrappers so subplans and branch points stay intact.
  if (node.children.length === 1 && hiddenWrappers.has(node.name)) {
    return joinAndScanTree(node.children[0]);
  }
  return { ...node, children: node.children.map(joinAndScanTree) };
}

export default function TreeGraph({ plan, branches }: { plan?: DisplayTree; branches?: DisplayTree[] }) {
  const palette = useContext(RelationColors);
  const arrow = useId();
  const container = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(0);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => setAvailableWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { root, firstDepth } = useMemo(() => {
    const single = plan ?? (branches?.length === 1 ? branches[0] : undefined);
    const displayed = single ? joinAndScanTree(single) : {
      id: 'forest', name: '', relations: [], cost: null, rows: null, children: (branches ?? []).map(joinAndScanTree),
    };
    // Measure the tree in units of sibling spacing before fitting the node boxes.
    const root = tree<DisplayTree>().nodeSize([1, 1]).separation(() => 1)(hierarchy(displayed));
    return { root, firstDepth: single ? 0 : 1 };
  }, [plan, branches]);

  const layout = useMemo(() => {
    const nodes = root.descendants().filter(node => node.depth >= firstDepth);
    const minX = nodes.length ? Math.min(...nodes.map(node => node.x)) : 0;
    const maxX = nodes.length ? Math.max(...nodes.map(node => node.x)) : 0;
    const span = maxX - minX;
    const fits = Math.floor((availableWidth - 2 * padding - span * columnGap) / (span + 1));
    const boxWidth = availableWidth ? Math.max(minBoxWidth, Math.min(maxBoxWidth, fits)) : maxBoxWidth;
    const columnSpacing = boxWidth + columnGap;
    const levelSpacing = boxHeight + levelGap;
    return {
      nodes, boxWidth, links: root.links().filter(link => link.source.depth >= firstDepth),
      width: Math.ceil(span * columnSpacing + boxWidth + 2 * padding),
      height: Math.max(0, root.height - firstDepth) * levelSpacing + boxHeight + 2 * padding,
      left: (node: HierarchyPointNode<DisplayTree>) => padding + (node.x - minX) * columnSpacing,
      top: (node: HierarchyPointNode<DisplayTree>) => padding + (node.depth - firstDepth) * levelSpacing,
    };
  }, [root, firstDepth, availableWidth]);

  const scrollable = availableWidth > 0 && layout.width > availableWidth;
  return <div ref={container} className="tree-scroll" role="region" tabIndex={scrollable ? 0 : undefined} aria-label="Join and scan tree">
    <div className="tree-graph" style={{ width: layout.width, height: layout.height }}>
      <svg className="search-edges tree-edges" width={layout.width} height={layout.height} aria-hidden="true">
        <defs><marker id={arrow} markerWidth="6" markerHeight="6" refX="5.5" refY="3" orient="auto">
          <path d="M0 0L6 3L0 6Z" fill="context-stroke"/>
        </marker></defs>
        {layout.links.map(({ source, target }, index) => {
          const x = layout.left(target) + layout.boxWidth / 2;
          const y = layout.top(target);
          const tx = layout.left(source) + layout.boxWidth / 2;
          const ty = layout.top(source) + boxHeight;
          const mid = (y + ty) / 2;
          return <path key={index} data-input={target.data.name} data-output={source.data.name}
            d={`M${x},${y} C${x},${mid} ${tx},${mid} ${tx},${ty}`}
            markerEnd={'url(#' + arrow + ')'}/>;
        })}
      </svg>
      {layout.nodes.map((node, index) => {
        const { data } = node;
        const label = data.label ?? data.relations.join(', ');
        const joinType = joinTypeLabel(data.joinType);
        return <div key={data.id + ':' + index} className="plan-node" data-operator={data.name} data-relations={data.relations.join(',')}
          data-base-scan={isBaseScan(data) || undefined}
          style={{ ...colorsFor(palette, data.relations, data.children.map(child => child.relations)),
            left: layout.left(node), top: layout.top(node), width: layout.boxWidth, height: boxHeight }}
          title={[data.name, joinType, label, data.rows !== null ? formatNumber(data.rows) + ' estimated rows' : ''].filter(Boolean).join(' · ')}>
          <strong>{data.name}</strong>
          {joinType && <span className="join-type" data-outer={joinType.endsWith(' outer') || undefined}>{joinType}</span>}
          <span>{label}</span>
          {data.cost !== null && <small>Cost {formatNumber(data.cost)}</small>}
        </div>;
      })}
    </div>
  </div>;
}
