import {useEffect,useMemo,useRef} from 'react';
import * as d3 from 'd3';
import 'd3-transition';

export type DisplayTree={name:string;rows:number|null;cost:number|null;detail:string;children:DisplayTree[]};
export default function TreeGraph({tree,className='',animationKey=0,highlightJoins=false,onNodeClick}:{tree:DisplayTree;className?:string;animationKey?:number;highlightJoins?:boolean;onNodeClick?:(node:DisplayTree)=>void}){
 const ref=useRef<SVGSVGElement>(null),layout=useMemo(()=>{const hierarchy=d3.hierarchy(tree),leaves=Math.max(1,hierarchy.leaves().length),depth=Math.max(1,hierarchy.height),width=Math.max(560,leaves*150+40),height=Math.max(360,(depth+1)*105),root=d3.tree<DisplayTree>().size([width-150,height-105])(hierarchy);return{root,width,height};},[tree]);
 useEffect(()=>{if(!ref.current)return;const svg=d3.select(ref.current).attr('viewBox',`0 0 ${layout.width} ${layout.height}`).attr('width',layout.width).attr('height',layout.height);svg.selectAll('*').remove();const content=svg.append('g').attr('class','tree-content');const links=layout.root.links();content.selectAll<SVGPathElement,d3.HierarchyPointLink<DisplayTree>>('path.plan-edge').data(links).join('path').attr('class','plan-edge').attr('fill','none').attr('stroke','#52708f').attr('stroke-width',d=>Math.max(1.5,Math.min(8,1+Math.log10(Math.max(1,d.target.data.rows??1))))).attr('d',d=>`M${d.source.x},${d.source.y+60} C${d.source.x},${d.source.y+80} ${d.target.x},${d.target.y-20} ${d.target.x},${d.target.y}`).attr('opacity',0).transition().delay(d=>d.target.depth*100).duration(280).attr('opacity',.9);
  const groups=content.selectAll<SVGGElement,d3.HierarchyPointNode<DisplayTree>>('g.plan-node-box').data(layout.root.descendants()).join('g').attr('class','plan-node-box').attr('transform',d=>`translate(${d.x-70},${d.y})`).attr('opacity',0).style('cursor',onNodeClick?'pointer':'default').on('click',(_e,d)=>onNodeClick?.(d.data));
  groups.append('rect').attr('width',140).attr('height',60).attr('rx',8).attr('fill',d=>highlightJoins&&d.data.name.toLowerCase().includes('join')?'#352d17':'#0d1b2d').attr('stroke',d=>highlightJoins&&d.data.name.toLowerCase().includes('join')?'#d4aa49':'#4b78aa');
  groups.append('text').attr('x',7).attr('y',16).attr('class','plan-box-title').text(d=>`${d.data.name}${d.data.detail?` · ${d.data.detail}`:''}`).each(function(){const el=d3.select(this),txt=el.text()??'';el.text('');const max=20,words=txt.split(/\s+/);let line='',row=0;for(const word of words){const next=line?`${line} ${word}`:word;if(next.length>max&&line){el.append('tspan').attr('x',7).attr('dy',row===0?0:11).text(line);line=word;row++;}else line=next;}if(line)el.append('tspan').attr('x',7).attr('dy',row===0?0:11).text(line);});
  groups.append('text').attr('x',7).attr('y',53).attr('class','plan-box-meta').text(d=>`cost ${d.data.cost??'not logged'} · rows ${d.data.rows??'not logged'}`);
  groups.transition().delay(d=>d.depth*100).duration(280).attr('opacity',1);
  void animationKey;
 },[layout,animationKey,highlightJoins,onNodeClick]);
 return <div className={`tree-graph-scroll ${className}`}><svg ref={ref} className="tree-graph" role="img" aria-label="Plan tree with operator nodes and child edges"/></div>;
}
