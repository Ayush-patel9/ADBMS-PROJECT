import { hierarchy, tree, type HierarchyPointNode } from 'd3';
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { DisplayTree } from '../types';
import { formatNumber, isBaseScan, RelationColors } from '../state/plans';
import { colorsFor } from './SearchGraph';

const boxHeight = 56;
const rowGap = 65;

export default function TreeGraph({ plan, branches }: { plan?: DisplayTree; branches?: DisplayTree[] }) {
  const palette = useContext(RelationColors);
  const arrow = useId();
  const container = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(0);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setAvailableWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(() => {
    const single = plan ?? (branches?.length === 1 ? branches[0] : undefined);
    const input = hierarchy(single ?? { id: 'forest', name: '', relations: [], cost: null, rows: null, children: branches ?? [] });
    const depth = Math.max(0, input.height - (single ? 0 : 1));
    const columnGap = depth >= 7 ? 25 : 36;
    const fits = Math.floor((availableWidth - 28 - depth * columnGap) / (depth + 1));
    const boxWidth = availableWidth ? Math.max(104, Math.min(146, fits)) : 146;
    const root = tree<DisplayTree>().nodeSize([rowGap, boxWidth + columnGap])(input);
    const nodes = root.descendants().filter(node => single || node !== root);
    const minX = nodes.length ? Math.min(...nodes.map(node => node.x)) : 0;
    const maxX = nodes.length ? Math.max(...nodes.map(node => node.x)) : 0;
    const columns = new Map<HierarchyPointNode<DisplayTree>, number>();
    root.eachBefore(node => {
      const parent = node.parent && columns.get(node.parent);
      if (single || node !== root) columns.set(node, parent == null ? node.height : parent - 1);
    });
    return {
      nodes, boxWidth, links: root.links().filter(link => single || link.source !== root), height: maxX - minX + boxHeight + 24,
      width: depth * (boxWidth + columnGap) + boxWidth + 28,
      left: (node: HierarchyPointNode<DisplayTree>) => 14 + (columns.get(node) ?? 0) * (boxWidth + columnGap),
      top: (x: number) => 12 + x - minX,
    };
  }, [plan, branches, availableWidth]);

  return <div ref={container} className="tree-scroll" tabIndex={0} aria-label="Operator plan tree">
    <div className="tree-graph" style={{ width: layout.width, height: layout.height }}>
      <svg className="search-edges" width={layout.width} height={layout.height} aria-hidden="true">
        <defs><marker id={arrow} markerWidth="6" markerHeight="6" refX="5.5" refY="3" orient="auto">
          <path d="M0 0L6 3L0 6Z" fill="context-stroke"/>
        </marker></defs>
        {layout.links.map(({ source, target }, index) => {
          const x = layout.left(target) + layout.boxWidth;
          const y = layout.top(target.x) + boxHeight / 2;
          const tx = layout.left(source);
          const ty = layout.top(source.x) + boxHeight / 2;
          const mid = (x + tx) / 2;
          return <path key={index} data-input={target.data.name} data-output={source.data.name}
            d={'M' + x + ',' + y + ' C' + mid + ',' + y + ' ' + mid + ',' + ty + ' ' + tx + ',' + ty}
            markerEnd={'url(#' + arrow + ')'}/>;
        })}
      </svg>
      {layout.nodes.map((node, index) => {
        const { data, x } = node;
        return (
        <div key={data.id + ':' + index} className="plan-node" data-operator={data.name} data-relations={data.relations.join(',')}
          data-base-scan={isBaseScan(data) || undefined}
          style={{ ...colorsFor(palette, data.relations, data.children.map(child => child.relations)),
            left: layout.left(node), top: layout.top(x), width: layout.boxWidth, height: boxHeight }}
          title={[data.name, data.label, data.rows !== null ? formatNumber(data.rows) + ' estimated rows' : ''].filter(Boolean).join(' · ')}>
          <strong>{data.name}</strong>
          <span>{data.label ?? (data.relations.length ? data.relations.join(', ') : '')}</span>
          {data.cost !== null && <small>Cost {formatNumber(data.cost)}</small>}
        </div>);
      })}
    </div>
  </div>;
}
