import {useEffect,useMemo,useRef} from 'react';
import * as d3 from 'd3';
import 'd3-transition';

export type DisplayTree={name:string;rows:number|null;cost:number|null;detail:string;children:DisplayTree[]};
export default function TreeGraph({tree,className='',animationKey=0,onNodeClick}:{tree:DisplayTree;className?:string;animationKey?:number;onNodeClick?:(node:DisplayTree)=>void}){
 const ref=useRef<SVGSVGElement>(null),layout=useMemo(()=>{const hierarchy=d3.hierarchy(tree),leaves=Math.max(1,hierarchy.leaves().length),depth=Math.max(1,hierarchy.height),width=Math.max(440,(depth+1)*205),height=Math.max(250,leaves*90+45),root=d3.tree<DisplayTree>().size([height-45,width-190])(hierarchy);return{root,width,height};},[tree]);
 useEffect(()=>{if(!ref.current)return;const svg=d3.select(ref.current).attr('viewBox',`0 0 ${layout.width} ${layout.height}`).attr('width',layout.width).attr('height',layout.height);svg.selectAll('*').remove();const content=svg.append('g').attr('class','tree-content');const links=layout.root.links();content.selectAll<SVGPathElement,d3.HierarchyPointLink<DisplayTree>>('path.plan-edge').data(links).join('path').attr('class','plan-edge').attr('fill','none').attr('stroke','#52708f').attr('stroke-width',d=>Math.max(1.5,Math.min(8,1+Math.log10(Math.max(1,d.target.data.rows??1))))).attr('d',d=>`M${d.source.y+180},${d.source.x} C${d.source.y+200},${d.source.x} ${d.target.y-20},${d.target.x} ${d.target.y},${d.target.x}`).attr('opacity',0).transition().delay(d=>d.target.depth*100).duration(280).attr('opacity',.9);
  const groups=content.selectAll<SVGGElement,d3.HierarchyPointNode<DisplayTree>>('g.plan-node-box').data(layout.root.descendants()).join('g').attr('class','plan-node-box').attr('transform',d=>`translate(${d.y},${d.x-29})`).attr('opacity',0).style('cursor',onNodeClick?'pointer':'default').on('click',(_e,d)=>onNodeClick?.(d.data));
  groups.append('rect').attr('width',180).attr('height',62).attr('rx',8).attr('fill','#0d1b2d').attr('stroke','#4b78aa');
  groups.append('text').attr('x',9).attr('y',17).attr('class','plan-box-title').text(d=>`${d.data.name}${d.data.detail?` · ${d.data.detail}`:''}`).each(function(){const el=d3.select(this),txt=el.text()??'';el.text('');const max=26,words=txt.split(/\s+/);let line='',row=0;for(const word of words){const next=line?`${line} ${word}`:word;if(next.length>max&&line){el.append('tspan').attr('x',9).attr('dy',row===0?0:12).text(line);line=word;row++;}else line=next;}if(line)el.append('tspan').attr('x',9).attr('dy',row===0?0:12).text(line);});
  groups.append('text').attr('x',9).attr('y',53).attr('class','plan-box-meta').text(d=>`cost ${d.data.cost??'not logged'} · rows ${d.data.rows??'not logged'}`);
  groups.transition().delay(d=>d.depth*100).duration(280).attr('opacity',1);
  void animationKey;
 },[layout,animationKey,onNodeClick]);
 return <div className={`tree-graph-scroll ${className}`}><svg ref={ref} className="tree-graph" role="img" aria-label="Plan tree with operator nodes and child edges"/></div>;
}
