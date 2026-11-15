 (async () => {
  const embeddedNode = document.getElementById('embedded-data');
  let embedded = null;
  try {
    const payload=embeddedNode?.textContent||'null';
    if(payload.length<20) throw new Error('standalone data fetch');
    if(window.EMBEDDED_ENCODING==='gzip-base64'){
      const bytes=Uint8Array.from(atob(payload.trim()),c=>c.charCodeAt(0));
      const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      embedded=JSON.parse(await new Response(stream).text());
    } else embedded=JSON.parse(payload);
  } catch(error) { embedded=null; }
  const isEmbedded = !!embedded;
  const params = new URLSearchParams(location.search);
  const token=(v)=>!v||String(v).startsWith('__')?'':v;
  let query = token(window.EMBEDDED_QUERY) || params.get('q') || embedded?.meta?.query || document.getElementById('querySelect').value || '1a';
  let mode = token(window.EMBEDDED_MODE) || params.get('mode') || 'bottomup';
  const bundledQueries = embedded?.__queries || null;
  let data = bundledQueries ? (bundledQueries[query] || bundledQueries['1a']) : embedded;
  let currentView = 'overview';
  let activeGroup = null;
  let activePlanNode = null;
  let replayIndex = 0;
  let replayTimer = null;
  let replayEngine = 'pg';
  let lastCandidateRows = [];
  let presentation = false;
  const main = d3.select('#mainView');
  const tip = d3.select('body').append('div').attr('class', 'tooltip');
  const fmt = (value, places=2) => {
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return 'not logged';
    return Number(value).toLocaleString(undefined,{maximumFractionDigits:places});
  };
  const val = (obj,key) => obj && obj[key] !== undefined ? obj[key] : null;
  const canon = (v) => `{${String(v || '{}').replace(/[{}]/g,'').split(',').map(x=>x.trim()).filter(Boolean).sort().join(',')}}`;
  const chosenMode = () => data?.calcite_plan?.[mode] ? mode : 'bottomup';
  const statsRows = () => data?.summary || [];
  const bottomSummary = (engine) => statsRows().find(x=>x.engine===engine) || {};
  const planComparison = () => (data?.plan_comparison||[]).find(x=>x.query===query) || {};
  const calciteSummary = () => {
    if (mode==='bottomup') return bottomSummary('calcite');
    const s=data?.calcite_modes?.topdown?.summary || {};
    return {engine:'calcite_topdown', generated:s.generated, retained:s.retained, pruned:s.pruned, prune_ratio:s.prune_ratio, definition:s.definition};
  };
  const num = (o,k) => { const n=Number(o?.[k]); return Number.isFinite(n)?n:null; };
  const qNode = (v) => `<span class="pill">${esc(v || 'not logged')}</span>`;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const setView = (view) => {
    currentView=view;
    document.querySelectorAll('.tab').forEach(b=>{const on=b.dataset.view===view;b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));});
    render();
  };
  document.querySelectorAll('.tab').forEach((b,i)=>b.addEventListener('click',()=>setView(b.dataset.view)));
  document.querySelectorAll('[data-view="compare"]').forEach(b=>b.addEventListener('click',()=>setView('compare')));
  document.querySelector('.tabs').addEventListener('keydown',e=>{
    const tabs=[...document.querySelectorAll('.tab')],ix=tabs.indexOf(document.activeElement); let next=null;
    if(e.key==='ArrowRight')next=(ix+1)%tabs.length; if(e.key==='ArrowLeft')next=(ix-1+tabs.length)%tabs.length;
    if(next!==null){e.preventDefault();tabs[next].focus();tabs[next].click();}
    if(/^[1-7]$/.test(e.key)){const t=tabs[Number(e.key)-1];if(t)t.click();}
  });
  document.getElementById('querySelect').value=query;
  document.getElementById('querySelect').addEventListener('change',e=>{
    if(bundledQueries){query=e.target.value;data=bundledQueries[query];activeGroup=null;activePlanNode=null;replayIndex=0;updateHeader();render();return;}
    if(isEmbedded){
      try { const u=new URL(window.parent.location.href);u.searchParams.set('q',e.target.value);window.parent.location.href=u.toString(); }
      catch { e.target.value=query; }
    } else loadQuery(e.target.value);
  });
  document.getElementById('modeSelect').value=mode;
  document.getElementById('modeSelect').addEventListener('change',e=>{mode=e.target.value;render();});
  document.getElementById('presentationToggle').addEventListener('change',e=>{presentation=e.target.checked;document.body.classList.toggle('presentation',presentation);});
  document.getElementById('pngButton').addEventListener('click',exportPng);
  document.addEventListener('click',e=>{const btn=e.target.closest('[data-export-csv]');if(btn)exportCsv();});

  async function loadQuery(q){
    query=q; document.getElementById('querySelect').value=q;
    main.html('<div class="skeleton"><span></span><span></span><span></span></div>');
    try{
      const response=await fetch(`../data/${encodeURIComponent(q)}.json`);
      if(!response.ok)throw new Error(`Could not load ${q}.json`);
      data=await response.json(); activeGroup=null;activePlanNode=null;replayIndex=0;updateHeader();render();
    }catch(error){main.html(`<div class="empty">${esc(error.message)}<br>Serve the repository root with <span class="mono">python3 -m http.server</span> so the standalone page can load its JSON.</div>`);}
  }
  function updateHeader(){
    document.getElementById('queryLabel').textContent=`JOIN ORDER BENCHMARK · QUERY ${query.toUpperCase()}`;
    document.getElementById('sqlText').textContent=data?.meta?.sql || 'SQL not logged in optimizer artifacts';
  }
  function header(title,caption,toolbar=''){
    return `<div class="view-head"><div><h2>${title}</h2><p class="caption">${caption}</p></div><div class="toolbar">${toolbar}</div></div>`;
  }
  function legend(items){return `<div class="legend">${items.map(x=>`<span><i class="swatch" style="background:${x[1]}"></i>${x[0]}</span>`).join('')}</div>`;}
  function card(title,body,extra=''){return `<section class="card ${extra}"><h3>${title}</h3>${body}</section>`;}
  function kpis(label,row,accent,definition){
    const values=[['Generated',row.generated],['Retained',row.retained],['Pruned',row.pruned],['Prune ratio',row.prune_ratio==null?null:(Number(row.prune_ratio)*100).toFixed(1)+'%']];
    return `<div class="engine-label"><i class="dot ${accent==='calcite'?'calcite':''}"></i>${label}<span class="subtle">· ${esc(definition || 'definition not logged')}</span></div><div class="kpi-grid">${values.map(([t,v])=>`<div class="kpi-card"><div class="kpi-label">${t}</div><div class="kpi-value ${accent}-color">${v==null?'not logged':typeof v==='string'?esc(v):fmt(v,0)}</div><div class="kpi-foot">${t==='Prune ratio'?'engine-specific denominator':''}</div></div>`).join('')}</div>`;
  }
  function summaryChart(target,rows){
    const width=690,height=220,margin={top:14,right:22,bottom:38,left:130};
    const svg=d3.select(target).append('svg').attr('class','chart').attr('viewBox',`0 0 ${width} ${height}`).attr('role','img').attr('aria-label','Generated and retained optimizer counts');
    const max=d3.max(rows,d=>Math.max(+d.generated||0,+d.retained||0))||1;
    const x=d3.scaleLinear().domain([0,max]).nice().range([margin.left,width-margin.right]);
    const y=d3.scaleBand().domain(rows.map(d=>d.label)).range([margin.top,height-margin.bottom]).padding(.25);
    const color=d=>d.engine==='pg'?'#55a6ff':'#ff9f43';
    svg.append('g').attr('class','axis').attr('transform',`translate(0,${height-margin.bottom})`).call(d3.axisBottom(x).ticks(5).tickFormat(d3.format('~s')));
    svg.append('g').attr('class','axis').attr('transform',`translate(${margin.left},0)`).call(d3.axisLeft(y));
    rows.forEach(d=>{
      const yy=y(d.label);
      svg.append('rect').attr('x',x(0)).attr('y',yy).attr('width',x(+d.generated||0)-x(0)).attr('height',y.bandwidth()*.56).attr('rx',4).attr('fill',color(d));
      svg.append('rect').attr('x',x(0)).attr('y',yy+y.bandwidth()*.6).attr('width',x(+d.retained||0)-x(0)).attr('height',y.bandwidth()*.34).attr('rx',4).attr('fill','#55cf9a');
      svg.append('title').text(`${d.label}: ${fmt(d.generated,0)} generated, ${fmt(d.retained,0)} retained`);
    });
    svg.append('text').attr('x',width-margin.right).attr('y',height-8).attr('text-anchor','end').attr('fill','#91a0b4').attr('font-size',9).text('candidate records / retained definition shown per engine');
  }
  function renderOverview(){
    const pg=bottomSummary('pg'),ca=calciteSummary();
    const pgRows=Object.entries(data.pg_dp.levels||{}).map(([level,sets])=>({level,gen:sets.reduce((a,s)=>a+s.counts.generated,0),ret:sets.reduce((a,s)=>a+s.counts.retained,0),pr:sets.reduce((a,s)=>a+s.counts.pruned,0)}));
    const rules=data.rules_by_mode?.[mode]||data.rules||[],attempted=rules.reduce((a,r)=>a+(+r.attempted||0),0),fired=rules.reduce((a,r)=>a+(+r.fired||0),0);
    const snap=data.calcite_memo?.[chosenMode()]?.snapshot||{};
    const pipePg=`<div class="stage-row">${pgRows.map((s,i)=>`${i?'<span class="stage-arrow">›</span>':''}<div class="stage pg"><div class="stage-name">Level ${s.level} · ${s.level==='1'?'scan paths':'join candidates'}</div><div class="stage-count">${fmt(s.gen,0)}</div><div class="kpi-foot">${fmt(s.ret,0)} retained · ${fmt(s.pr,0)} pruned</div></div>`).join('')}<span class="stage-arrow">›</span><div class="stage pg"><div class="stage-name">Selected plan</div><div class="stage-count">${data.pg_plan?.operator||'not logged'}</div><div class="kpi-foot">${data.pg_plan?.aliases?.join(', ')||'root plan'}</div></div></div>`;
    const pipelineCa=`<div class="stage-row"><div class="stage calcite"><div class="stage-name">Logical join input</div><div class="stage-count">${fmt(snap.rel_sets,0)}</div><div class="kpi-foot">RelSets</div></div><span class="stage-arrow">›</span><div class="stage calcite"><div class="stage-name">Reorder rules</div><div class="stage-count">${fmt(attempted,0)}</div><div class="kpi-foot">${fmt(fired,0)} productions reported</div></div><span class="stage-arrow">›</span><div class="stage calcite"><div class="stage-name">Memo expressions</div><div class="stage-count">${fmt(snap.unique_rel_nodes,0)}</div><div class="kpi-foot">${fmt(snap.rel_subsets,0)} RelSubsets in snapshot</div></div><span class="stage-arrow">›</span><div class="stage calcite"><div class="stage-name">Best plan</div><div class="stage-count">${fmt(snap.best_per_subset_retained,0)}</div><div class="kpi-foot">best-per-subset count</div></div></div>`;
    main.html(`${header('How the query is optimised','Read left to right: candidate generation creates alternatives, local or memo rules reduce them, and each engine chooses a native-cost plan.')}
      ${kpis('PostgreSQL · System-R DP',pg,'pg',pg.definition)}
      ${kpis(`Calcite · Volcano ${mode}`,ca,'calcite',ca.definition)}
      <div class="two-col" style="margin-top:16px"><section class="card"><h3>PostgreSQL search pipeline</h3><p>Bottom-up dynamic programming by join level. Local path dominance and prechecks reduce each relation set.</p>${pipePg}</section><section class="card"><h3>Calcite search pipeline · ${esc(mode)}</h3><p>Rule transformations register relational expressions in a memo; the planner chooses best expressions for its subsets.</p>${pipelineCa}</section></div>
      <div class="two-col" style="margin-top:14px"><section class="card"><div class="split-label"><h3>Generated → retained</h3>${legend([['PostgreSQL','#55a6ff'],['Calcite','#ff9f43'],['Retained','#55cf9a']])}</div><div id="funnelChart" class="chart-wrap"></div><p>Bar lengths use each engine’s own candidate definition. Retained values are not the same type of object.</p></section><section class="card"><h3>Selected join orders</h3><div class="metric-line"><span class="engine-title pg">● PostgreSQL</span><span class="mono">${esc(planComparison().pg_join_order||'not logged')}</span></div><div class="metric-line"><span class="engine-title calcite">● Calcite</span><span class="mono">${esc(data.calcite_chosen?.[chosenMode()]?.join_order||planComparison().calcite_join_order||'not logged')}</span></div><div class="decision" style="margin-top:12px">The optimizers each choose the lowest-cost plan available under their own cost model. PG cost and Calcite cost have different units, so the UI does not name an overall “best engine.”</div></section></div>`);
    summaryChart('#funnelChart',[{label:'PG · generated',engine:'pg',generated:pg.generated,retained:pg.retained},{label:'Calcite · generated',engine:'calcite',generated:ca.generated,retained:ca.retained}]);
  }
  function allPgGroups(){return Object.values(data.pg_dp.levels||{}).flat();}
  function groupEvents(group){return group?.candidates||[];}
  function renderCandidateDrawer(group){
    if(!group)return '<div class="drawer empty">Select a relation set to inspect its logged candidates.</div>';
    const rows=groupEvents(group);lastCandidateRows=rows;
    const candidates=rows.slice().sort((a,b)=>(a.cost??Infinity)-(b.cost??Infinity));
    const costs=candidates.filter(c=>Number.isFinite(+c.cost));const max=d3.max(costs,c=>+c.cost)||1;
    return `<aside class="drawer"><div class="drawer-header"><div><div class="eyebrow">${group.level===1?'SCAN / BASE SET':'DP LEVEL '+group.level}</div><h3>${esc(group.relation_set)}</h3></div><button class="outline-button" data-export-csv="1">CSV ↓</button></div><div class="drawer-section"><h4>Recorded candidate outcomes</h4><div class="candidate-grid"><span>Generated <b>${fmt(group.counts.generated,0)}</b></span><span>Retained <b>${fmt(group.counts.retained,0)}</b></span><span>Pruned <b>${fmt(group.counts.pruned,0)}</b></span></div></div><div class="drawer-section"><h4>Candidate costs · lower first</h4><div class="candidate-costs">${candidates.map(c=>`<div class="bar-row" title="${esc(c.op)} · ${esc(c.status)}"><span class="mono">${esc(c.op||'not logged')}</span><div class="bar-track"><div class="bar-fill ${c.best?'green':c.status.includes('reject')||c.status.includes('removed')?'red':''}" style="width:${Number.isFinite(+c.cost)?Math.max(1,(+c.cost/max)*100):0}%"></div></div><span>${fmt(c.cost,1)}</span></div>`).join('')}</div><div class="table-note">Green marks the selected path when the chosen cost/order matches a candidate event. Blank cost means not logged.</div></div><div class="drawer-section"><h4>Every candidate in the log</h4>${candidates.map(c=>candidateCard(c)).join('')||'<div class="empty">No path candidates logged.</div>'}</div></aside>`;
  }
  function candidateCard(c){
    const statusClass=c.best||c.status==='accepted'?'selected':c.status==='rejected'||c.status==='rejected at precheck'||c.status==='removed later'?'rejected':'';
    return `<article class="candidate ${statusClass}"><div class="candidate-head"><span>${esc(c.op||'not logged')}</span><span class="badge ${c.best||c.status==='accepted'?'good':statusClass==='rejected'?'warn':''}">${esc(c.best?'CHOSEN':c.status||'not logged')}</span></div><div class="candidate-grid"><span>Order <b class="mono">${esc(c.join_order||'not logged')}</b></span><span>Rows <b>${fmt(c.rows,1)}</b></span><span>Startup <b>${fmt(c.startup_cost,2)}</b></span><span>Total cost <b>${fmt(c.cost,2)}</b></span><span>Pathkeys <b class="mono">${esc(c.pathkeys||'not logged')}</b></span><span>Dominated by <b class="mono">${esc(c.dominated_by||'not logged')}</b></span><span>Reason <b>${esc(c.reason||'not logged')}</b></span><span>Status <b>${esc(c.status||'not logged')}</b></span></div></article>`;
  }
  function renderLattice(){
    const groups=allPgGroups();
    const levels=Object.keys(data.pg_dp.levels||{}).map(Number).sort(d3.ascending);
    const selected=groups.find(g=>g.relation_set===activeGroup)||groups.at(-1);activeGroup=selected?.relation_set;
    const width=1000,height=Math.max(430,levels.length*110+80),m={top:35,right:35,bottom:40,left:85};
    main.html(`${header('PostgreSQL DP lattice','Each column is a DP join level; each node is one alias set. Node size shows logged generated candidates and color shows the local pruned share.',`<span class="badge">${data.pg_dp.edge_note}</span>`)}<div class="two-col" style="grid-template-columns:minmax(0,1.55fr) minmax(320px,1fr)"><section class="card"><div class="split-label"><h3>Join relation sets</h3>${legend([['Low prune share','#286b78'],['Higher prune share','#ec8c61'],['Selected path','#55cf9a']])}</div><div id="latticeChart" class="chart-wrap"></div><p class="table-note">Edges are omitted because the source events do not record the left/right input sets. Click a node to inspect its candidates.</p></section>${renderCandidateDrawer(selected)}</div>`);
    const svg=d3.select('#latticeChart').append('svg').attr('class','chart').attr('viewBox',`0 0 ${width} ${height}`).attr('role','img').attr('aria-label','PostgreSQL dynamic programming relation set lattice');
    const x=d3.scalePoint().domain(levels).range([m.left,width-m.right]).padding(.5);
    svg.append('g').attr('class','axis').attr('transform',`translate(0,${height-m.bottom})`).call(d3.axisBottom(x).tickFormat(d=>`Level ${d}`));
    levels.forEach(level=>{
      const arr=(data.pg_dp.levels[level]||[]).slice().sort((a,b)=>b.counts.generated-a.counts.generated);
      const y=d3.scalePoint().domain(arr.map(g=>g.relation_set)).range([m.top,height-m.bottom-20]).padding(.55);
      arr.forEach(g=>{
        const total=g.counts.generated||0,ratio=total?g.counts.pruned/total:0;
        const node=svg.append('g').attr('class','node-card').attr('transform',`translate(${x(level)},${y(g.relation_set)})`).on('click',()=>{activeGroup=g.relation_set;renderLattice();});
        node.append('circle').attr('r',Math.min(34,12+Math.sqrt(total)*1.15)).attr('fill',ratio>.8?'#8b4f44':ratio>.5?'#8e7645':'#286b78').attr('fill-opacity',.88).attr('stroke',activeGroup===g.relation_set?'#55cf9a':'#6f849e').attr('stroke-width',activeGroup===g.relation_set?3:1.3);
        node.append('text').attr('text-anchor','middle').attr('y',-3).attr('fill','#fff').attr('font-size',10).attr('font-weight',700).text(g.relation_set);
        node.append('text').attr('text-anchor','middle').attr('y',12).attr('fill','#d6e0ea').attr('font-size',9).text(`${fmt(total,0)} gen · ${Math.round(ratio*100)}% prune`);
        node.append('title').text(`${g.relation_set}\n${fmt(total,0)} generated · ${fmt(g.counts.retained,0)} retained · ${fmt(g.counts.pruned,0)} pruned`);
      });
    });
  }
  function planSetOptions(root,dict=new Map()){
    if(!root)return dict;
    if(root.set)dict.set(canon(root.set),root);
    (root.children||[]).forEach(c=>planSetOptions(c,dict));return dict;
  }
  function nodeCost(node,engine){return engine==='pg'?node.cost:node.cost;}
  function treeSvg(root,engine,target,otherRoot){
    if(!root){d3.select(target).html('<div class="empty">Plan not logged.</div>');return;}
    const tree=d3.hierarchy(root,d=>d.children||[]);const width=Math.max(700,tree.leaves().length*145+110),height=Math.max(720,tree.height*125+150);d3.tree().size([width-120,height-130])(tree);
    const svg=d3.select(target).append('svg').attr('class','chart').attr('viewBox',`0 0 ${width} ${height}`).attr('role','img').attr('aria-label',`${engine} selected plan tree`);
    const maxRows=d3.max(tree.descendants(),d=>+d.data.rows||1)||1;
    const edgeW=d3.scaleSqrt().domain([0,maxRows]).range([1,7]);
    svg.selectAll('.plan-link').data(tree.links()).join('path').attr('fill','none').attr('stroke','#54647b').attr('stroke-opacity',.65).attr('stroke-width',d=>edgeW(+d.target.data.rows||1)).attr('d',d3.linkVertical().x(d=>d.x+60).y(d=>d.y+65));
    const nodes=svg.selectAll('.plan-node').data(tree.descendants()).join('g').attr('class','plan-node').attr('transform',d=>`translate(${d.x+60},${d.y+65})`).on('click',(event,d)=>{activePlanNode={engine,data:d.data};render();});
    nodes.append('rect').attr('x',-67).attr('y',-27).attr('width',134).attr('height',54).attr('rx',9).attr('fill',d=>d.data.operator?.toLowerCase().includes('join')||d.data.operator?.toLowerCase().includes('nested loop')?(engine==='pg'?'#142b40':'#34251a'):'#151e2a').attr('stroke',d=>d.data.operator?.toLowerCase().includes('join')||d.data.operator?.toLowerCase().includes('nested loop')?(engine==='pg'?'#4085c6':'#ba7835'):'#35465b');
    nodes.append('text').attr('text-anchor','middle').attr('y',-8).attr('fill','#edf3fa').attr('font-size',9).attr('font-weight',720).text(d=>trim(d.data.operator,19));
    nodes.append('text').attr('text-anchor','middle').attr('y',7).attr('fill','#b2c0d0').attr('font-size',8).text(d=>d.data.set&&d.data.set!=='{}'?trim(d.data.set,22):'');
    nodes.append('text').attr('text-anchor','middle').attr('y',20).attr('fill','#87a0bb').attr('font-size',7.5).text(d=>`rows ${fmt(d.data.rows,1)} · cost ${fmt(d.data.cost,1)}`);
    nodes.append('title').text(d=>`${d.data.operator}\n${d.data.set||'set not logged'}\nEstimated rows ${fmt(d.data.rows)}\nCost ${fmt(d.data.cost)}`);
  }
  function trim(v,n){v=String(v||'');return v.length>n?v.slice(0,n-1)+'…':v;}
  function renderPlanDrawer(){
    if(!activePlanNode)return '<aside class="drawer"><div class="empty">Click a plan node to inspect its estimates, cost contribution, and logged alternatives.</div></aside>';
    const n=activePlanNode.data,engine=activePlanNode.engine,children=n.children||[];
    const childCosts=children.reduce((s,c)=>s+(+c.cost||0),0),selfCost=n.cost==null?null:+n.cost-childCosts;
    const pgGroup=allPgGroups().find(g=>g.relation_set===canon(n.set));
    const caGroup=(data.calcite_memo?.[chosenMode()]?.sets||[]).find(g=>g.relation_set===canon(n.set));
    const alternatives=engine==='pg'?(pgGroup?.candidates||[]):((caGroup?.nodes||[]).concat(caGroup?.duplicates||[]));
    return `<aside class="drawer"><div class="drawer-header"><div><div class="eyebrow">${engine==='pg'?'POSTGRESQL':'CALCITE'} PLAN NODE</div><h3>${esc(n.operator||'not logged')}</h3></div><span class="badge">${esc(n.set||'set not logged')}</span></div><div class="drawer-section"><h4>Node evidence</h4><div class="candidate-grid"><span>Join condition <b>${esc(n.join_condition||'not logged')}</b></span><span>Est. rows <b>${fmt(n.rows,2)}</b></span><span>Startup cost <b>${fmt(n.startup_cost,3)}</b></span><span>Total / cumulative cost <b>${fmt(n.cost,3)}</b></span><span>Cost contribution (self) <b>${fmt(selfCost,3)}</b></span>${engine==='pg'?`<span>Actual rows <b>${fmt(n.actual_rows,2)}</b></span><span>Actual time <b>${fmt(n.actual_time,3)} ms</b></span>`:`<span>CPU <b>${fmt(n.cpu,3)}</b></span><span>I/O <b>${fmt(n.io,3)}</b></span>`}</div></div><div class="drawer-section"><h4>Alternatives for ${esc(n.set||'not logged')}</h4>${alternatives.length?alternatives.slice(0,36).map(a=>`<article class="candidate ${a.best?'selected':a.status==='rejected'||a.status==='removed later'?'rejected':''}"><div class="candidate-head"><span>${esc(a.op||a.operator||'not logged')}</span><span>${esc(a.status||a.reason||'not logged')}</span></div><div class="candidate-grid"><span>Order <b class="mono">${esc(a.join_order||'not logged')}</b></span><span>Rows <b>${fmt(a.rows,1)}</b></span><span>Cost <b>${fmt(a.cost,2)}</b></span><span>Reason <b>${esc(a.reason||'not logged')}</b></span></div></article>`).join(''):'<div class="candidate">Alternatives: not logged for this relation set.</div>'}</div></aside>`;
  }
  function renderPlans(){
    const pg=data.pg_plan,ca=data.calcite_plan?.[chosenMode()];const compare=bottomSummary('calcite');
    const row=planComparison();const pgOrder=row.pg_join_order||data.pg_chosen?.join_order||'not logged';const caOrder=data.calcite_chosen?.[chosenMode()]?.join_order||row.calcite_join_order||'not logged';
    const same=pgOrder===caOrder;
    const opDiff=planComparison().pg_operators!==planComparison().calcite_operators;
    const differences=[!same?`Join order: PG ${pgOrder} · Calcite ${caOrder}`:'Join order: same',opDiff?`Join methods: PG ${planComparison().pg_operators||'not logged'} · Calcite ${planComparison().calcite_operators||'not logged'}`:'Join methods: same in result table'];
    main.html(`${header('Chosen plan trees','These trees follow the optimizer output top-down. Edge thickness scales with estimated output rows; click nodes for costs, actuals, conditions, and alternatives.',`<button class="outline-button" data-export-csv="1">Export inspected candidates CSV</button>`)}<div class="decision diff-line">${differences.map(esc).join(' · ')} · Cost units are engine-native.</div><div class="two-col" style="margin-top:14px;grid-template-columns:1fr 1fr"><section class="card"><h3 class="engine-title pg">● PostgreSQL · EXPLAIN ANALYZE</h3><div id="pgTree" class="chart-wrap"></div></section><section class="card"><h3 class="engine-title calcite">● Calcite · Volcano ${esc(mode)}</h3><div id="caTree" class="chart-wrap"></div></section></div><div style="margin-top:13px">${renderPlanDrawer()}</div>`);
    treeSvg(pg,'pg','#pgTree');treeSvg(ca,'calcite','#caTree');
    const n=activePlanNode?.data;lastCandidateRows=n?(allPgGroups().find(g=>g.relation_set===canon(n.set))?.candidates||[]):[];
  }
  function renderMemo(){
    const memo=data.calcite_memo?.[chosenMode()]||{sets:[],snapshot:{}};
    const selected=(memo.sets||[]).find(s=>s.relation_set===activeGroup)||memo.sets?.[0];activeGroup=selected?.relation_set;
    const rules=data.rules_by_mode?.[mode]||data.rules||[];const attempts=rules.reduce((a,r)=>a+(+r.attempted||0),0);
    const costBounds=(data.timeline||[]).filter(e=>e.engine==='calcite'&&e.planner_mode===mode&&e.event==='pruned'&&e.reason==='cost_bound').length;
    const groups=memo.sets||[];
    main.html(`${header('Calcite Volcano memo','Each card is a logged relation set. The log provides memo-wide RelSubset totals, but individual subset identities were not emitted.',`<label class="mode-select">PLANNER <select id="memoMode"><option value="bottomup">Bottom-up</option><option value="topdown">Top-down</option></select></label>`)}<div class="two-col" style="grid-template-columns:minmax(0,1.35fr) minmax(330px,1fr)"><section class="card"><div class="split-label"><h3>Memo relation sets · ${groups.length} logged sets</h3><span class="badge">★ chosen node · dashed duplicate production</span></div><div class="memo-grid">${groups.map(g=>`<button class="memo-set" data-memo-set="${esc(g.relation_set)}" style="text-align:left;color:inherit;cursor:pointer"><div class="split-label"><strong class="mono">${esc(g.relation_set)}</strong><span class="badge">${g.nodes.length} nodes</span></div><div class="kpi-foot">${g.duplicates.length} duplicate productions · ${g.nodes.filter(n=>n.best).length} chosen</div></button>`).join('')}</div><p class="table-note">Click a relation set to see its node and duplicate records. Dashed duplicates come from confirmed duplicate-production log events.</p></section><section class="card"><h3>Rule attempts vs successful productions</h3><div id="ruleChart"></div><p class="table-note">The rule count CSV records listener attempts and successful productions; it is distinct from unique memo node count.</p></section></div><div class="two-col" style="margin-top:14px"><section class="card"><h3>Selected relation set · ${esc(selected?.relation_set||'not logged')}</h3>${selected?memoDetails(selected):'<div class="empty">No memo set details logged.</div>'}</section><section class="card"><h3>Memo snapshot · ${esc(mode)}</h3>${[['Unique RelNodes',memo.snapshot.unique_rel_nodes],['RelSets',memo.snapshot.rel_sets],['RelSubsets',memo.snapshot.rel_subsets],['Best per subset',memo.snapshot.best_per_subset_retained],['Confirmed duplicate productions',memo.duplicate_count],['Cost-bound prune events',costBounds]].map(([l,v])=>`<div class="metric-line"><span>${l}</span><b>${fmt(v,0)}</b></div>`).join('')}<div class="decision" style="margin-top:12px">${costBounds?'Cost-bound events are present in this selected mode.':'No cost-bound pruning events are logged for this selected mode.'} Individual RelSubset membership is not logged.</div></section></div>`);
    document.getElementById('memoMode').value=mode;document.getElementById('memoMode').onchange=e=>{mode=e.target.value;render();};
    document.querySelectorAll('[data-memo-set]').forEach(b=>b.onclick=()=>{activeGroup=b.dataset.memoSet;renderMemo();});
    renderRuleChart('#ruleChart',rules);
  }
  function memoDetails(g){
    const subsets=Object.entries(g.subsets||{});const nodes=subsets.flatMap(([name,ns])=>ns.map(n=>({...n,subset:name})));
    const duplicate=(g.duplicates||[]).map(d=>({...d,subset:'not logged'}));
    return `<div class="memo-detail-scroll"><div class="decision">RelSubset IDs/membership: not logged. Node labels and costs are from memo registration/chosen events.</div><div class="drawer-section"><h4>RelSubsets</h4>${subsets.length?subsets.map(([s,ns])=>`<div class="memo-subset">${esc(s==='not logged'?'REL SUBSET ID NOT LOGGED':s)} · ${ns.length} logged nodes</div>`).join(''):'not logged'}</div><div class="drawer-section"><h4>Expressions · ${nodes.length}</h4>${nodes.map(n=>`<article class="memo-node ${n.best?'best':''}"><div class="candidate-head"><span>${esc(n.operator||'not logged')}</span><span>${n.best?'★ BEST':''}</span></div><div class="candidate-grid"><span>Rows <b>${fmt(n.rows,2)}</b></span><span>Cost <b>${fmt(n.cost,2)}</b></span><span>Join order <b class="mono">${esc(n.join_order||'not logged')}</b></span><span>Node <b class="mono">${esc(n.node_id||'not logged')}</b></span></div></article>`).join('')}</div><div class="drawer-section"><h4>Duplicate productions · ${duplicate.length}</h4>${duplicate.map(d=>`<article class="memo-node duplicate"><div class="candidate-head"><span>${esc(d.operator||'not logged')}</span><span class="badge warn">DUPLICATE</span></div><div class="candidate-grid"><span>Rule <b>${esc(d.rule||'not logged')}</b></span><span>Cost <b>${fmt(d.cost,2)}</b></span><span>Rows <b>${fmt(d.rows,2)}</b></span><span>Node <b class="mono">${esc(d.node_id||'not logged')}</b></span></div></article>`).join('')||'<div class="table-note">No duplicate production logged for this relation set.</div>'}</div><div class="drawer-section"><h4>Producing rules</h4>${(g.produced_by_rule||[]).map(r=>`<div class="metric-line"><span>${esc(r.rule||'not logged')}</span><b>${esc(r.op||'not logged')}</b></div>`).join('')||'<span class="muted">Rule-to-node association: not logged</span>'}</div></div>`;
  }
  function renderRuleChart(target,rules){
    if(!rules.length){d3.select(target).html('<div class="empty">Rule counters not logged.</div>');return;}
    const rows=rules.slice().sort((a,b)=>(+b.attempted||0)-(+a.attempted||0)).slice(0,12).reverse();
    const w=680,h=Math.max(230,rows.length*27+42),m={top:8,right:40,bottom:30,left:260};const svg=d3.select(target).append('svg').attr('class','chart').attr('viewBox',`0 0 ${w} ${h}`);
    const max=d3.max(rows,d=>Math.max(+d.attempted||0,+d.fired||0))||1,x=d3.scaleLinear().domain([0,max]).nice().range([m.left,w-m.right]),y=d3.scaleBand().domain(rows.map(d=>d.rule)).range([m.top,h-m.bottom]).padding(.25);
    svg.append('g').attr('class','axis').attr('transform',`translate(0,${h-m.bottom})`).call(d3.axisBottom(x).ticks(4));
    rows.forEach(r=>{const yy=y(r.rule);svg.append('text').attr('x',m.left-7).attr('y',yy+y.bandwidth()*.6).attr('text-anchor','end').attr('fill','#aebacc').attr('font-size',9).text(trim(r.rule,40));svg.append('rect').attr('x',m.left).attr('y',yy).attr('width',x(+r.attempted||0)-m.left).attr('height',y.bandwidth()*.48).attr('rx',3).attr('fill','#ff9f43');svg.append('rect').attr('x',m.left).attr('y',yy+y.bandwidth()*.53).attr('width',x(+r.fired||0)-m.left).attr('height',y.bandwidth()*.4).attr('rx',3).attr('fill','#55cf9a');svg.append('title').text(`${r.rule}: ${r.attempted} attempts, ${r.fired} productions`);});
  }
  function renderReplay(){
    const events=(data.timeline||[]).filter(e=>e.planner_mode===(replayEngine==='pg'?'pg':mode));
    const idx=Math.min(replayIndex,Math.max(0,events.length-1));const current=events[idx]||null;
    const prefix=events.slice(0,idx+1);const counts={generated:0,retained:0,pruned:0};
    prefix.forEach(e=>{
      if(e.engine==='pg'){
        if(e.event==='generated'&&['add_path','add_path_precheck'].includes(e.extra?.source))counts.generated++;
        if(e.event==='retained'&&e.extra?.source==='level_snapshot')counts.retained++;
        if(e.event==='pruned'&&e.reason!=='not_pruned')counts.pruned++;
      } else {
        if(e.event==='generated'&&e.extra?.source!=='pg_rowcount_fallback')counts.generated++;
        if(e.event==='pruned'&&['duplicate','cost_bound'].includes(e.reason))counts.pruned++;
        if(e.event==='retained'&&e.extra?.source==='memo_snapshot')counts.retained=Number(e.extra.best_per_subset_retained)||0;
      }
    });
    if(events.length)lastCandidateRows=[];
    main.html(`${header('Replay the optimizer trace','Move through recorded sequence numbers one event at a time. Replay counters count only events that have occurred so far.',`<label class="mode-select">TRACE <select id="traceEngine"><option value="pg">PostgreSQL</option><option value="calcite">Calcite · ${esc(mode)}</option></select></label><label class="mode-select">SPEED <select id="replaySpeed"><option value="900">1×</option><option value="350">2×</option><option value="120">4×</option></select></label>`)}<section class="card"><div class="replay-controls"><button class="play-button" id="playBtn" aria-label="Play or pause replay">${replayTimer?'Ⅱ':'▶'}</button><button class="outline-button" id="prevBtn">Step back</button><button class="outline-button" id="nextBtn">Step forward</button><span class="badge">${idx+1} / ${events.length} events</span><span class="muted">seq ${fmt(current?.seq,0)}</span></div><input id="eventSlider" class="range" type="range" min="0" max="${Math.max(0,events.length-1)}" value="${idx}" aria-label="Replay event sequence"><div class="two-col"><div><div class="engine-label"><i class="dot ${current?.engine==='calcite'?'calcite':''}"></i>${esc(current?.engine==='pg'?'PostgreSQL':current?.engine==='calcite'?'Calcite':'No event')}</div><div class="three-col"><div class="kpi-card"><div class="kpi-label">Seen generated</div><div class="kpi-value">${fmt(counts.generated,0)}</div></div><div class="kpi-card"><div class="kpi-label">Seen retained</div><div class="kpi-value green">${fmt(counts.retained,0)}</div></div><div class="kpi-card"><div class="kpi-label">Seen pruned</div><div class="kpi-value red">${fmt(counts.pruned,0)}</div></div></div><div class="drawer-section"><h4>Current event JSON ${presentation?'· hidden in presentation mode':''}</h4>${presentation?'<div class="event-json">Hidden in presentation mode. Turn it off to inspect the event fields.</div>':`<div class="event-json">${esc(JSON.stringify(current||{message:'not logged'},null,2))}</div>`}</div></div><div><h3>Event ticker</h3><div class="timeline-list" style="max-height:430px;overflow:auto">${events.slice(Math.max(0,idx-8),Math.min(events.length,idx+18)).map((e,i)=>`<div class="timeline-event ${(Math.max(0,idx-8)+i)===idx?'current':''}">#${fmt(e.seq,0)} · ${esc(e.event)} · ${esc(e.set||'{}')} · ${esc(e.op||'not logged')} · ${esc(e.reason||'not logged')}</div>`).join('')}</div></div></div></section>`);
    document.getElementById('traceEngine').value=replayEngine;
    document.getElementById('traceEngine').onchange=()=>{replayEngine=document.getElementById('traceEngine').value;replayIndex=0;renderReplay();};
    document.getElementById('eventSlider').oninput=e=>{replayIndex=+e.target.value;renderReplay();};
    document.getElementById('prevBtn').onclick=()=>{replayIndex=Math.max(0,replayIndex-1);renderReplay();};
    document.getElementById('nextBtn').onclick=()=>{replayIndex=Math.min(events.length-1,replayIndex+1);renderReplay();};
    document.getElementById('playBtn').onclick=()=>toggleReplay();
  }
  function renderCompare(){
    const definitions=statsRows();
    const pgDef=definitions.find(r=>r.engine==='pg')?.definition||'not logged';
    const caDef=definitions.find(r=>r.engine==='calcite')?.definition||'not logged';
    const top=data.calcite_modes?.topdown?.summary||{};
    const modeCounts=[{engine:'PG',generated:bottomSummary('pg').generated,retained:bottomSummary('pg').retained,pruned:bottomSummary('pg').pruned,ratio:bottomSummary('pg').prune_ratio},{engine:'Calcite bottom-up',generated:bottomSummary('calcite').generated,retained:bottomSummary('calcite').retained,pruned:bottomSummary('calcite').pruned,ratio:bottomSummary('calcite').prune_ratio},{engine:'Calcite top-down',generated:top.generated,retained:top.retained,pruned:top.pruned,ratio:top.prune_ratio}];
    const allSummary=(data.compare_summary||[]).filter(r=>r.engine==='pg'||r.engine==='calcite');
    const allTop=(data.compare_topdown||[]).map(r=>({...r,engine:'calcite_topdown'}));
    const comparison=planComparison(),chosen=data.calcite_chosen?.[chosenMode()]||{};
    main.html(`${header('Compare search-space reduction','Compare each optimizer using the definitions recorded in its result row. Grouped bars show generated and retained counts for every query.')}
      <section class="card"><h3>All queries · generated and retained</h3><div id="compareBars"></div>${legend([['Generated','#55a6ff'],['Retained','#55cf9a']])}<div id="ratioBars"></div><p class="table-note">Prune ratio is plotted separately because it is a percentage; counts use engine-specific definitions.</p></section>
      <div class="two-col" style="margin-top:13px"><section class="card"><h3>Engine definitions and limits</h3><div class="engine-label"><i class="dot"></i>PostgreSQL · generated / retained / pruned</div><p>${esc(pgDef)}</p><div class="decision" style="margin-top:10px">PostgreSQL removes paths through path dominance and precheck rejection within each DP relation set. A path accepted earlier may later be removed by a dominating path.</div><div class="engine-label"><i class="dot calcite"></i>Calcite · generated / retained / pruned</div><p>${esc(caDef)}</p><div class="decision" style="margin-top:10px">Calcite's retained count is best-per-subset; duplicate productions and known cost bounds are recorded as rejected production events. This is a different measure from PostgreSQL pathlist survivors.</div></section><section class="card"><h3>Selected plan comparison</h3><div class="metric-line"><span>PG join order</span><b class="mono">${esc(comparison.pg_join_order||data.pg_chosen?.join_order||'not logged')}</b></div><div class="metric-line"><span>PG operators</span><b>${esc(comparison.pg_operators||'not logged')}</b></div><div class="metric-line"><span>PG cost / rows</span><b>${fmt(comparison.pg_cost,2)} / ${fmt(comparison.pg_rows,1)}</b></div><div class="metric-line"><span>Calcite join order · ${esc(mode)}</span><b class="mono">${esc(chosen.join_order||'not logged')}</b></div><div class="metric-line"><span>Calcite root operator</span><b>${esc(chosen.op||'not logged')}</b></div><div class="metric-line"><span>Calcite cost / rows</span><b>${fmt(chosen.cost,2)} / ${fmt(chosen.rows,1)}</b></div><div class="decision" style="margin-top:10px">The reported “best” plan is the selected native-cost plan within that engine. Cross-engine cost values are not directly comparable.</div></section></div>
      <section class="card" style="margin-top:13px"><div class="split-label"><h3>Counts for ${query}</h3><span class="badge">top-down cost bound: ${fmt(top.cost_bound,0)}</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Engine</th><th>Generated</th><th>Retained</th><th>Pruned</th><th>Prune ratio</th><th>Definition</th></tr></thead><tbody>${modeCounts.map(r=>`<tr><td>${esc(r.engine)}</td><td>${fmt(r.generated,0)}</td><td>${fmt(r.retained,0)}</td><td>${fmt(r.pruned,0)}</td><td>${r.ratio==null?'not logged':(Number(r.ratio)*100).toFixed(1)+'%'}</td><td>${esc(r.engine==='PG'?pgDef:r.engine==='Calcite bottom-up'?caDef:(top.definition||'not logged'))}</td></tr>`).join('')}</tbody></table></div></section>`);
    renderCompareBars('#compareBars',allSummary,allTop);
    renderRatioBars('#ratioBars',allSummary,allTop);
  }
  function renderCompareBars(target,rows,topRows){
    const data=[...rows.map(r=>({...r,label:`${r.query} · ${r.engine==='pg'?'PG':'Calcite BU'}`})),...topRows.map(r=>({...r,label:`${r.query} · Calcite TD`}))];
    const width=1000,height=290,m={top:18,right:18,bottom:50,left:60},svg=d3.select(target).append('svg').attr('class','chart').attr('viewBox',`0 0 ${width} ${height}`);
    const max=d3.max(data,r=>+r.generated||0)||1,x=d3.scaleBand().domain(data.map(r=>r.label)).range([m.left,width-m.right]).padding(.24),y=d3.scaleLinear().domain([0,max]).nice().range([height-m.bottom,m.top]);
    svg.append('g').attr('class','axis').attr('transform',`translate(0,${height-m.bottom})`).call(d3.axisBottom(x));svg.append('g').attr('class','axis').attr('transform',`translate(${m.left},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format('~s')));
    data.forEach(r=>{const w=x.bandwidth()/2;svg.append('rect').attr('x',x(r.label)).attr('y',y(+r.generated||0)).attr('width',w-2).attr('height',height-m.bottom-y(+r.generated||0)).attr('rx',4).attr('fill',r.engine==='pg'?'#55a6ff':'#ff9f43').append('title').text(`${r.label}: ${fmt(r.generated,0)} generated`);svg.append('rect').attr('x',x(r.label)+w).attr('y',y(+r.retained||0)).attr('width',w-2).attr('height',height-m.bottom-y(+r.retained||0)).attr('rx',4).attr('fill','#55cf9a').append('title').text(`${r.label}: ${fmt(r.retained,0)} retained`);});
  }
  function renderRatioBars(target,rows,topRows){
    const data=[...rows.map(r=>({...r,label:`${r.query} · ${r.engine==='pg'?'PG':'Calcite BU'}`})),...topRows.map(r=>({...r,label:`${r.query} · Calcite TD`}))];
    const width=1000,height=130,m={top:12,right:18,bottom:32,left:60},svg=d3.select(target).append('svg').attr('class','chart').attr('viewBox',`0 0 ${width} ${height}`);
    const x=d3.scaleBand().domain(data.map(r=>r.label)).range([m.left,width-m.right]).padding(.3),y=d3.scaleLinear().domain([0,1]).range([height-m.bottom,m.top]);
    svg.append('g').attr('class','axis').attr('transform',`translate(0,${height-m.bottom})`).call(d3.axisBottom(x));svg.append('g').attr('class','axis').attr('transform',`translate(${m.left},0)`).call(d3.axisLeft(y).ticks(3).tickFormat(d=>`${Math.round(d*100)}%`));
    data.forEach(r=>{const v=Number(r.prune_ratio)||0;svg.append('rect').attr('x',x(r.label)).attr('y',y(v)).attr('width',x.bandwidth()).attr('height',height-m.bottom-y(v)).attr('rx',4).attr('fill',r.engine==='pg'?'#55a6ff':'#ff9f43').append('title').text(`${r.label}: ${(v*100).toFixed(1)}%`);});
  }
  function renderEstimates(){
    const rows=data.alignment||[];const known=rows.filter(r=>r.over_10_percent!=='unknown'&&num(r,'pg_estimated_rows')>0&&num(r,'calcite_estimated_rows')>0);const unknown=rows.filter(r=>r.over_10_percent==='unknown');
    main.html(`${header('Estimate alignment','Each dot is a PG scan or relation-set estimate matched to a Calcite node. Unknown relation sets stay separate; they are never treated as aligned.',`<button class="outline-button" data-export-csv="1">Export alignment CSV</button>`)}<div class="two-col"><section class="card"><div class="split-label"><h3>PG rows vs Calcite rows · log scale</h3><span class="badge">${known.length} matched · ${unknown.length} unknown</span></div><div id="estimateChart" class="chart-wrap"></div>${legend([['Within ±10%','#55cf9a'],['Over 10%','#ff6375'],['Unmatched','#8592a4']])}<p class="table-note">The diagonal is equality. Shaded boundaries show ±10%. PG values were injected by alias set when present; this is calibration, not a port of eqsel/eqjoinsel.</p></section><section class="card"><h3>Matched scan and join estimates</h3>${tableHtml(known,['alias_set','node','pg_estimated_rows','calcite_estimated_rows','percent_difference','over_10_percent'])}</section></div><section class="card" style="margin-top:13px"><h3>Unknown relation sets · ${unknown.length}</h3>${unknown.length?tableHtml(unknown,['alias_set','node','pg_estimated_rows','calcite_estimated_rows','reason']):'<div class="empty">No unmatched relation sets were included.</div>'}</section>`);
    estimateChart('#estimateChart',known,unknown);
    lastCandidateRows=rows;
  }
  function estimateChart(target,known,unknown){
    const all=[...known,...unknown].map(r=>[num(r,'pg_estimated_rows'),num(r,'calcite_estimated_rows')]).filter(p=>p[0]>0&&p[1]>0);if(!all.length){d3.select(target).html('<div class="empty">No positive row estimate pairs to plot.</div>');return;}
    const w=650,h=420,m={top:20,right:22,bottom:54,left:70},svg=d3.select(target).append('svg').attr('class','chart').attr('viewBox',`0 0 ${w} ${h}`).attr('role','img').attr('aria-label','Log-log scatter of PG and Calcite estimated rows');
    const max=d3.max(all.flat())||1,min=d3.min(all.flat())||.1;const lo=Math.max(.1,min/1.3),hi=max*1.3,x=d3.scaleLog().domain([lo,hi]).range([m.left,w-m.right]),y=d3.scaleLog().domain([lo,hi]).range([h-m.bottom,m.top]);
    const bandPoints=d3.range(0,41).map(i=>lo*Math.pow(hi/lo,i/40));
    svg.append('path').attr('d',d3.area().x(d=>x(d)).y0(d=>y(Math.max(lo,d*.9))).y1(d=>y(Math.min(hi,d*1.1)))(bandPoints)).attr('fill','#55cf9a').attr('fill-opacity',.08);
    svg.append('line').attr('x1',x(lo)).attr('y1',y(lo)).attr('x2',x(hi)).attr('y2',y(hi)).attr('stroke','#94a3b7').attr('stroke-dasharray','5 4');
    svg.append('line').attr('x1',x(lo)).attr('y1',y(lo*.9)).attr('x2',x(hi/1.1)).attr('y2',y(hi)).attr('stroke','#55cf9a').attr('stroke-dasharray','3 4').attr('opacity',.6);
    svg.append('line').attr('x1',x(lo)).attr('y1',y(lo*1.1)).attr('x2',x(hi/1.1)).attr('y2',y(hi)).attr('stroke','#55cf9a').attr('stroke-dasharray','3 4').attr('opacity',.6);
    const axis=d3.axisBottom(x).ticks(6,'.0s');svg.append('g').attr('class','axis').attr('transform',`translate(0,${h-m.bottom})`).call(axis);svg.append('g').attr('class','axis').attr('transform',`translate(${m.left},0)`).call(d3.axisLeft(y).ticks(6,'.0s'));
    svg.append('text').attr('x',(m.left+w-m.right)/2).attr('y',h-12).attr('fill','#aab7c7').attr('text-anchor','middle').attr('font-size',10).text('PostgreSQL estimated rows · log scale');svg.append('text').attr('transform',`translate(17 ${(m.top+h-m.bottom)/2}) rotate(-90)`).attr('fill','#aab7c7').attr('text-anchor','middle').attr('font-size',10).text('Calcite estimated rows · log scale');
    for(const r of known){const a=num(r,'pg_estimated_rows'),b=num(r,'calcite_estimated_rows');svg.append('circle').attr('class','point').attr('cx',x(a)).attr('cy',y(b)).attr('r',5).attr('fill',r.over_10_percent==='yes'?'#ff6375':'#55cf9a').attr('stroke','#08101a').attr('stroke-width',1.5).append('title').text(`${r.alias_set} · ${r.node}\nPG ${fmt(a)} · Calcite ${fmt(b)} · diff ${r.percent_difference}%`);}
    for(const r of unknown){const a=num(r,'pg_estimated_rows');if(a>0)svg.append('path').attr('class','point unknown-point').attr('d',d3.symbol().type(d3.symbolDiamond).size(65)).attr('transform',`translate(${x(a)},${y(a)})`).append('title').text(`${r.alias_set} · unmatched in Calcite trace\nPG ${fmt(a)} rows`);}
  }
  function tableHtml(rows,cols){
    if(!rows?.length)return '<div class="empty">not logged</div>';
    return `<div class="table-wrap"><table class="data-table"><thead><tr>${cols.map(c=>`<th>${esc(c.replaceAll('_',' '))}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${cols.map(c=>`<td>${esc(c==='percent_difference'&&r[c]!=null&&r[c]!==''?`${fmt(r[c],2)}%`:r[c]??'not logged')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function render(){
    if(!data){main.html('<div class="empty">Loading query data…</div>');return;}
    document.getElementById('modeSelect').value=mode==='pg'?'bottomup':mode;
    if(currentView==='overview')renderOverview();
    else if(currentView==='lattice')renderLattice();
    else if(currentView==='plans')renderPlans();
    else if(currentView==='memo')renderMemo();
    else if(currentView==='replay')renderReplay();
    else if(currentView==='compare')renderCompare();
    else if(currentView==='estimates')renderEstimates();
    if(presentation)document.body.classList.add('presentation');
  }
  function toggleReplay(){
    if(replayTimer){clearInterval(replayTimer);replayTimer=null;renderReplay();return;}
    const speed=Number(document.getElementById('replaySpeed')?.value||900);
    replayTimer=setInterval(()=>{
    const n=(data.timeline||[]).filter(e=>e.planner_mode===(replayEngine==='pg'?'pg':mode)).length;
      if(replayIndex>=n-1){clearInterval(replayTimer);replayTimer=null;renderReplay();return;}
      replayIndex++;renderReplay();
    },speed);renderReplay();
  }
  function exportCsv(){
    const rows=lastCandidateRows||[];if(!rows.length)return;
    const cols=[...new Set(rows.flatMap(Object.keys))];const csv=[cols.join(','),...rows.map(r=>cols.map(c=>`"${String(r[c]??'').replaceAll('"','""')}"`).join(','))].join('\r\n');
    download(csv,`${query}-${currentView}-candidates.csv`,'text/csv');
  }
  function exportPng(){
    if(!window.html2canvas)return;
    window.html2canvas(main.node(),{backgroundColor:'#080c13',scale:2,useCORS:false,logging:false}).then(canvas=>canvas.toBlob(blob=>{if(!blob)return;const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${query}-${currentView}.png`;a.click();URL.revokeObjectURL(a.href);}));
  }
  function download(text,name,type){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click();URL.revokeObjectURL(a.href);}
  function showTip(html,event){tip.html(html).style('left',`${event.clientX+12}px`).style('top',`${event.clientY+12}px`).style('opacity',1);}
  function hideTip(){tip.style('opacity',0);}
  updateHeader();
  if(!data)loadQuery(query);else render();
})();
