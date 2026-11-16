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
  let currentView = 'how';
  let activeGroup = null;
  let activePlanNode = null;
  let replayIndex = 0;
  let replayTimer = null;
  let replayEngine = 'pg';
  let lastCandidateRows = [];
  let presentation = false;
  const viewTitles={how:'How It Works',overview:'Overview',lattice:'PostgreSQL DP Lattice',plans:'Plan Trees',memo:'Calcite Memo',replay:'Path Explorer',compare:'Compare',estimates:'Estimates'};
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
    document.title=`${viewTitles[currentView]||'Optimizer Studio'} · JOB ${query.toUpperCase()} · ADBMS`;
    render();
  };
  document.querySelectorAll('.tab').forEach((b,i)=>b.addEventListener('click',()=>setView(b.dataset.view)));
  document.querySelector('.tab[data-view="how"]').classList.add('active');
  document.querySelectorAll('[data-view="compare"]').forEach(b=>b.addEventListener('click',()=>setView('compare')));
  document.querySelector('.tabs').addEventListener('keydown',e=>{
    const tabs=[...document.querySelectorAll('.tab')],ix=tabs.indexOf(document.activeElement); let next=null;
    if(e.key==='ArrowRight')next=(ix+1)%tabs.length; if(e.key==='ArrowLeft')next=(ix-1+tabs.length)%tabs.length;
    if(next!==null){e.preventDefault();tabs[next].focus();tabs[next].click();}
    if(/^[1-8]$/.test(e.key)){const t=tabs[Number(e.key)-1];if(t)t.click();}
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
  document.getElementById('modeSelect').addEventListener('change',e=>{mode=e.target.value;updateHeader();render();});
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
    const ev=data?.meta?.evidence||{};
    document.getElementById('evidenceFooter').textContent=`${fmt(ev.jsonl_files,0)} JSONL traces (${fmt(ev.events,0)} events) · ${fmt(ev.plan_files,0)} plan files · ${fmt(ev.result_csv_files,0)} result CSVs`;
    document.title=`${viewTitles[currentView]||'Optimizer Studio'} · JOB ${query.toUpperCase()} · ADBMS`;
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
      const ratio=Number(d.prune_ratio);
      svg.append('text').attr('x',Math.max(margin.left+48,x(+d.generated||0)-6)).attr('y',yy+y.bandwidth()*.48).attr('text-anchor','end').attr('fill','#e5edf7').attr('font-size',10).text(Number.isFinite(ratio)?`${(ratio*100).toFixed(1)}% pruned`:fmt(d.generated,0));
      svg.append('title').text(`${d.label}: ${fmt(d.generated,0)} generated, ${fmt(d.retained,0)} retained`);
    });
    svg.append('text').attr('x',width-margin.right).attr('y',height-8).attr('text-anchor','end').attr('fill','#91a0b4').attr('font-size',9).text('candidate records / retained definition shown per engine');
  }
  function renderHowItWorks(){
    const pg=bottomSummary('pg'),ca=calciteSummary();
    const levels=Object.entries(data.pg_dp.levels||{}).map(([level,sets])=>{
      const generated=sets.reduce((n,g)=>n+(+g.counts.generated||0),0);
      const retained=sets.reduce((n,g)=>n+(+g.counts.retained||0),0);
      const pruned=sets.reduce((n,g)=>n+(+g.counts.pruned||0),0);
      const representative=sets.slice().sort((a,b)=>b.counts.generated-a.counts.generated)[0];
      return {level:+level,generated,retained,pruned,representative};
    }).sort((a,b)=>a.level-b.level);
    const max=d3.max(levels,d=>d.generated)||1;
    const pgSteps=levels.map((l,i)=>{
      const kept=l.generated?100*l.retained/l.generated:0, removed=100-kept;
      return `<article class="walk-step"><div class="walk-step-head"><strong>Level ${l.level} · ${l.level===1?'base scan paths':`${l.level}-table relations`}</strong><span>${fmt(l.generated,0)} generated · ${fmt(l.retained,0)} retained · ${fmt(l.pruned,0)} pruned</span></div><div class="walk-funnel"><i class="walk-generated" style="width:${Math.max(5,100*l.generated/max)}%"></i><i class="walk-retained" style="width:${Math.max(2,100*l.retained/max)}%"></i><i class="walk-pruned" style="width:${Math.max(1,100*l.pruned/max)}%"></i></div><div class="walk-step-note">${l.representative?`Representative set ${esc(l.representative.relation_set)}: ${fmt(l.representative.counts.generated,0)} generated, ${fmt(l.representative.counts.retained,0)} retained in the level snapshot.`:'Relation set detail: not logged.'} The remaining candidates are rejected at precheck or removed by local path dominance.</div>${i<levels.length-1?'<div class="walk-arrow">↓ combine surviving relation sets</div>':''}</article>`;
    }).join('');
    const memo=data.calcite_memo?.[chosenMode()]||{sets:[],snapshot:{}};
    const snap=memo.snapshot||{};
    const rules=data.rules_by_mode?.[mode]||data.rules||[];
    const attempts=rules.reduce((n,r)=>n+(+r.attempted||0),0),produced=rules.reduce((n,r)=>n+(+r.fired||0),0);
    const duplicate=memo.duplicate_count||0;
    const memoTiles=(memo.sets||[]).map(g=>`<div class="walk-memo-tile" title="${esc(g.relation_set)}: ${g.logged_node_count??g.nodes.length} logged nodes, ${g.logged_duplicate_count??g.duplicates.length} duplicate productions"><b>${esc(g.relation_set)}</b><span>${fmt(g.logged_node_count??g.nodes.length,0)} nodes</span><i>${fmt(g.logged_duplicate_count??g.duplicates.length,0)} dup.</i></div>`).join('');
    main.html(`${header('How It Works','PostgreSQL builds join groups by dynamic-programming level; Calcite expands equivalent expressions in a memo and selects by trait subset.',`<span class="badge">JOB ${query.toUpperCase()} · Calcite ${esc(mode)}</span>`)}
      <div class="walk-hero"><div><span class="eyebrow">SEARCH-SPACE STORY</span><h2><span class="pg-color">PostgreSQL DP</span> compares paths locally · <span class="calcite-color">Calcite Volcano</span> grows a memo</h2><p>These are two different optimizer mechanisms and the logged retention units differ.</p></div></div>
      <div class="two-col walk-columns"><section class="card walk-pg"><h3 class="engine-title pg">● PostgreSQL · level-by-level path dominance</h3><p>At each join level, combine smaller relation sets, generate paths, and reject candidates dominated on cost, rows, pathkeys, or parameterization.</p><div class="walk-pipeline">${pgSteps}</div><div class="walk-total"><span>All levels · generated</span><b>${fmt(pg.generated,0)}</b><span>Retained pathlist entries across levels</span><b>${fmt(pg.retained,0)}</b><span>Rejected/removed</span><b class="red">${fmt(pg.pruned,0)}</b></div></section>
      <section class="card walk-ca"><h3 class="engine-title calcite">● Calcite · rules and Volcano memo</h3><p>Transformation rules register relational expressions into equivalence sets. Duplicate productions are counted; the planner picks best expressions by subset.</p><div class="walk-volcano"><div class="walk-stage"><b>Rule activity · ${esc(mode)}</b><span>${fmt(attempts,0)} attempts · ${fmt(produced,0)} successful productions</span></div><div class="walk-arrow">↓ equivalent expressions enter memo</div><div class="walk-stage"><b>${fmt(snap.unique_rel_nodes,0)} unique RelNodes · ${fmt(snap.rel_sets,0)} RelSets</b><span>${fmt(duplicate,0)} duplicate productions recorded</span></div><div class="walk-arrow">↓ select best per trait subset</div><div class="walk-stage chosen"><b>${fmt(snap.best_per_subset_retained,0)} best-per-subset expressions</b><span>Chosen plan: ${esc(data.calcite_chosen?.[chosenMode()]?.op||'not logged')}</span></div></div><div class="walk-memo-grid">${memoTiles||'<span class="muted">Memo set identities not logged.</span>'}</div><p class="table-note">The grid shows logged relation-set groups; individual RelSubset IDs are not present in this trace.</p></section></div>
      <div class="decision walk-warning"><strong>Different mechanisms, different units.</strong> PostgreSQL removes dominated paths within each relation set at every DP level. Calcite’s counted pruning here is duplicate memo production; retained means best-per-subset. Their prune ratios are not directly comparable. See Compare for definitions and limits.</div>`);
  }
  function renderOverview(){
    const pg=bottomSummary('pg'),ca=calciteSummary();
    const pgRows=Object.entries(data.pg_dp.levels||{}).map(([level,sets])=>({level,gen:sets.reduce((a,s)=>a+s.counts.generated,0),ret:sets.reduce((a,s)=>a+s.counts.retained,0),pr:sets.reduce((a,s)=>a+s.counts.pruned,0)}));
    const rules=data.rules_by_mode?.[mode]||data.rules||[],attempted=rules.reduce((a,r)=>a+(+r.attempted||0),0),fired=rules.reduce((a,r)=>a+(+r.fired||0),0);
    const snap=data.calcite_memo?.[chosenMode()]?.snapshot||{};
    const pipePg=`<div class="stage-row">${pgRows.map((s,i)=>`${i?'<span class="stage-arrow">›</span>':''}<div class="stage pg"><div class="stage-name">Level ${s.level} · ${s.level==='1'?'scan paths':'join candidates'}</div><div class="stage-count">${fmt(s.gen,0)}</div><div class="kpi-foot">${fmt(s.ret,0)} retained · ${fmt(s.pr,0)} pruned</div></div>`).join('')}<span class="stage-arrow">›</span><div class="stage pg"><div class="stage-name">Selected plan</div><div class="stage-count">${data.pg_plan?.operator||'not logged'}</div><div class="kpi-foot">${data.pg_plan?.aliases?.join(', ')||'root plan'}</div></div></div>`;
    const pipelineCa=`<div class="stage-row"><div class="stage calcite"><div class="stage-name">Logical join input</div><div class="stage-count">${fmt(snap.rel_sets,0)}</div><div class="kpi-foot">RelSets</div></div><span class="stage-arrow">›</span><div class="stage calcite"><div class="stage-name">Reorder rules</div><div class="stage-count">${fmt(attempted,0)}</div><div class="kpi-foot">${fmt(fired,0)} productions reported</div></div><span class="stage-arrow">›</span><div class="stage calcite"><div class="stage-name">Memo expressions</div><div class="stage-count">${fmt(snap.unique_rel_nodes,0)}</div><div class="kpi-foot">${fmt(snap.rel_subsets,0)} RelSubsets in snapshot</div></div><span class="stage-arrow">›</span><div class="stage calcite"><div class="stage-name">Best plan</div><div class="stage-count">${fmt(snap.best_per_subset_retained,0)}</div><div class="kpi-foot">best-per-subset count</div></div></div>`;
    const pgRatio=Number(pg.prune_ratio),caRatio=Number(ca.prune_ratio);
    const pgOrder=planComparison().pg_join_order||'not logged',caOrder=data.calcite_chosen?.[chosenMode()]?.join_order||planComparison().calcite_join_order||'not logged';
    main.html(`${header('Optimizer dashboard','A query-specific view of search volume, join choices, and the evidence behind the two selected plans.')}
      <section class="result-headline"><span class="eyebrow">DEFINED PRUNE RATIOS · NOT LIKE-FOR-LIKE</span><div><b class="pg-color">PostgreSQL ${(pgRatio*100).toFixed(1)}%</b><span> · </span><b class="calcite-color">Calcite ${esc(mode)} ${(caRatio*100).toFixed(1)}%</b></div><p>Each value uses its engine’s own generated/pruned definition; see the walkthrough and Compare view.</p></section>
      ${kpis('PostgreSQL · System-R DP',pg,'pg',pg.definition)}
      ${kpis(`Calcite · Volcano ${mode}`,ca,'calcite',ca.definition)}
      <div class="two-col" style="margin-top:16px"><section class="card"><h3>PostgreSQL search pipeline</h3><p>Bottom-up dynamic programming by join level. Local path dominance and prechecks reduce each relation set.</p>${pipePg}</section><section class="card"><h3>Calcite search pipeline · ${esc(mode)}</h3><p>Rule transformations register relational expressions in a memo; the planner chooses best expressions for its subsets.</p>${pipelineCa}</section></div>
      <section class="card sql-prominent"><h3>SQL · JOB ${query.toUpperCase()}</h3><pre>${esc(data.meta?.sql||'SQL not logged in query artifacts')}</pre></section>
      <div class="two-col" style="margin-top:14px"><section class="card"><div class="split-label"><h3>Generated → retained</h3>${legend([['PostgreSQL','#55a6ff'],['Calcite','#ff9f43'],['Retained','#55cf9a']])}</div><div id="funnelChart" class="chart-wrap"></div><p>Bar lengths use each engine’s own candidate definition. Retained values are not the same type of object.</p></section><section class="card"><h3>Selected join orders · left-deep view</h3><div class="order-compare"><div><span class="engine-title pg">● PostgreSQL</span>${orderTreeHtml(pgOrder)}</div><div><span class="engine-title calcite">● Calcite</span>${orderTreeHtml(caOrder)}</div></div><div class="decision" style="margin-top:12px">The optimizers select plans under native cost models; cost units are different and do not identify a cross-engine winner.</div></section></div>`);
    summaryChart('#funnelChart',[{label:'PG · generated',engine:'pg',generated:pg.generated,retained:pg.retained,prune_ratio:pg.prune_ratio},{label:'Calcite · generated',engine:'calcite',generated:ca.generated,retained:ca.retained,prune_ratio:ca.prune_ratio}]);
  }
  function orderTreeHtml(order){
    if(!order||order==='not logged')return '<span class="muted">join order not logged</span>';
    let i=0;
    function parse(){
      if(order[i]==='('){i++;const left=parse();if(order[i]===',')i++;const right=parse();if(order[i]===')')i++;return {left,right};}
      const start=i;while(i<order.length&&order[i]!==','&&order[i]!==')')i++;return {leaf:order.slice(start,i)};
    }
    let tree;try{tree=parse();}catch{return `<span class="mono">${esc(order)}</span>`;}
    const draw=n=>n.leaf?`<span class="order-leaf">${esc(n.leaf)}</span>`:`<span class="order-join"><span>${draw(n.left)}</span><span>${draw(n.right)}</span></span>`;
    return `<div class="order-tree">${draw(tree)}</div>`;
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
  function relationMembers(value){return String(value||'{}').replace(/[{}]/g,'').split(',').map(x=>x.trim()).filter(Boolean);}
  function inferLatticeEdges(groups){
    const edges=[],seen=new Set();
    for(const parent of groups){
      const whole=new Set(relationMembers(parent.relation_set));
      if(parent.level<2||whole.size<2)continue;
      const children=groups.filter(g=>g.level<parent.level);
      for(let i=0;i<children.length;i++)for(let j=i+1;j<children.length;j++){
        const left=children[i],right=children[j];
        if(left.level+right.level!==parent.level)continue;
        const a=relationMembers(left.relation_set),b=relationMembers(right.relation_set);
        if(a.some(x=>b.includes(x)))continue;
        if(a.length+b.length!==whole.size||[...a,...b].some(x=>!whole.has(x)))continue;
        const pair=[left.relation_set,right.relation_set].sort();
        const key=`${pair[0]}|${pair[1]}|${parent.relation_set}`;
        if(seen.has(key))continue;seen.add(key);
        edges.push({left,right,parent,retained:(+parent.counts.retained||0)>0});
      }
    }
    return edges;
  }
  function renderLattice(){
    const groups=allPgGroups();
    const levels=Object.keys(data.pg_dp.levels||{}).map(Number).sort(d3.ascending);
    const selected=groups.find(g=>g.relation_set===activeGroup)||groups.at(-1);activeGroup=selected?.relation_set;
    const width=1000,height=Math.max(480,levels.length*120+90),m={top:45,right:35,bottom:45,left:85};
    const x=d3.scalePoint().domain(levels).range([m.left,width-m.right]).padding(.45);
    const positions=new Map();
    for(const level of levels){
      const arr=(data.pg_dp.levels[level]||[]).slice().sort((a,b)=>b.counts.generated-a.counts.generated);
      const y=d3.scalePoint().domain(arr.map(g=>g.relation_set)).range([m.top,height-m.bottom-24]).padding(.5);
      arr.forEach(g=>positions.set(g.relation_set,{x:x(level),y:y(g.relation_set)}));
    }
    const edges=inferLatticeEdges(groups);
    main.html(`${header('PostgreSQL DP lattice','Each column is a DP level; each node is a logged relation set. Size shows generated candidates and fill intensity shows its pruned share.',legend([['Possible retained split','#55cf9a'],['Possible split; no retained path','#ff6375'],['Selected set','#f5cb57']]))}<div class="two-col" style="grid-template-columns:minmax(0,1.55fr) minmax(320px,1fr)"><section class="card"><div class="split-label"><h3>Relation sets and possible DP decompositions</h3><span class="badge">${edges.length} inferred split edges</span></div><div id="latticeChart" class="chart-wrap"></div><p class="table-note">Dashed edges are possible disjoint set partitions inferred from logged alias sets and DP levels; they are not recorded join events. Edge color reflects whether the parent relation set has any retained path. Click a node for its logged candidates.</p></section>${renderCandidateDrawer(selected)}</div>`);
    const svg=d3.select('#latticeChart').append('svg').attr('class','chart').attr('viewBox',`0 0 ${width} ${height}`).attr('role','img').attr('aria-label','PostgreSQL dynamic programming relation sets and inferred possible splits');
    svg.append('defs').append('marker').attr('id','dpArrow').attr('viewBox','0 0 10 10').attr('refX',8).attr('refY',5).attr('markerWidth',5).attr('markerHeight',5).attr('orient','auto-start-reverse').append('path').attr('d','M 0 0 L 10 5 L 0 10 z').attr('fill','#55cf9a');
    const edgeLayer=svg.append('g').attr('class','inferred-edges');
    edges.forEach(e=>{
      const a=positions.get(e.left.relation_set),b=positions.get(e.right.relation_set),p=positions.get(e.parent.relation_set);if(!a||!b||!p)return;
      const from=a.x<b.x?a:b,to=a.x<b.x?b:a;
      const midpoint=(from.y+to.y)/2;
      edgeLayer.append('path').attr('d',`M${from.x+26},${from.y} C${from.x+65},${midpoint} ${p.x-65},${p.y} ${p.x-25},${p.y}`).attr('fill','none').attr('stroke',e.retained?'#55cf9a':'#ff6375').attr('stroke-width',1.4).attr('stroke-dasharray','5 5').attr('stroke-opacity',.5).attr('marker-end',e.retained?'url(#dpArrow)':null).append('title').text(`${e.left.relation_set} + ${e.right.relation_set} → ${e.parent.relation_set}; possible split inferred from sets, not an observed join event.`);
    });
    svg.append('g').attr('class','axis').attr('transform',`translate(0,${height-m.bottom})`).call(d3.axisBottom(x).tickFormat(d=>`Level ${d}`));
    for(const level of levels){
      for(const g of data.pg_dp.levels[level]||[]){
        const pos=positions.get(g.relation_set);if(!pos)continue;
        const total=g.counts.generated||0,ratio=total?g.counts.pruned/total:0;
        const node=svg.append('g').attr('class','node-card').attr('transform',`translate(${pos.x},${pos.y})`).attr('tabindex',0).attr('role','button').attr('aria-label',`${g.relation_set}, ${fmt(total,0)} generated`).on('click',()=>{activeGroup=g.relation_set;renderLattice();}).on('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();activeGroup=g.relation_set;renderLattice();}});
        node.append('circle').attr('r',Math.min(34,12+Math.sqrt(total)*1.15)).attr('fill',ratio>.8?'#8b4f44':ratio>.5?'#8e7645':'#286b78').attr('fill-opacity',.88).attr('stroke',activeGroup===g.relation_set?'#f5cb57':'#6f849e').attr('stroke-width',activeGroup===g.relation_set?3:1.3);
        node.append('text').attr('text-anchor','middle').attr('y',-3).attr('fill','#fff').attr('font-size',10).attr('font-weight',700).text(g.relation_set);
        node.append('text').attr('text-anchor','middle').attr('y',12).attr('fill','#d6e0ea').attr('font-size',9).text(`${fmt(total,0)} gen · ${Math.round(ratio*100)}% prune`);
        node.append('title').text(`${g.relation_set} · ${fmt(total,0)} generated · ${fmt(g.counts.retained,0)} retained · ${fmt(g.counts.pruned,0)} pruned`);
      }
    }
  }
  function planSetOptions(root,dict=new Map()){
    if(!root)return dict;
    if(root.set)dict.set(canon(root.set),root);
    (root.children||[]).forEach(c=>planSetOptions(c,dict));return dict;
  }
  function nodeCost(node,engine){return engine==='pg'?node.cost:node.cost;}
  function joinMethod(op){const x=String(op||'').toLowerCase().replace(/^enumerable/,'');if(x.includes('hashjoin')||x.includes('hash join'))return 'Hash Join';if(x.includes('nestedloop')||x.includes('nested loop'))return 'Nested Loop';if(x.includes('mergejoin')||x.includes('merge join'))return 'Merge Join';return null;}
  function planNodes(root,out=[]){if(!root)return out;out.push(root);(root.children||[]).forEach(n=>planNodes(n,out));return out;}
  function nodeFamily(op){const j=joinMethod(op);if(j)return `join:${j}`;const x=String(op||'').toLowerCase();if(x.includes('aggregate'))return 'aggregate';if(x.includes('gather'))return 'gather';if(x.includes('sort'))return 'sort';if(x.includes('scan'))return 'scan';return x.replace(/^enumerable/,'').replace(/^jdbc/,'').split(' ')[0];}
  function findPlanNode(root,set,preferredOperator=null){const candidates=planNodes(root).filter(n=>canon(n.set)===canon(set));if(preferredOperator){const same=candidates.find(n=>nodeFamily(n.operator)===nodeFamily(preferredOperator));if(same)return same;}return candidates.sort((a,b)=>(joinMethod(b.operator)?1:0)-(joinMethod(a.operator)?1:0))[0]||null;}
  function treeSvg(root,engine,target,otherRoot){
    if(!root){d3.select(target).html('<div class="empty">Plan not logged.</div>');return;}
    const tree=d3.hierarchy(root,d=>d.children||[]);const width=Math.max(700,tree.leaves().length*145+110),height=Math.max(720,tree.height*125+150);d3.tree().size([width-120,height-130])(tree);
    const svg=d3.select(target).append('svg').attr('class','chart').attr('viewBox',`0 0 ${width} ${height}`).attr('role','img').attr('aria-label',`${engine} selected plan tree`);
    const maxRows=d3.max(tree.descendants(),d=>+d.data.rows||1)||1;
    const edgeW=d3.scaleSqrt().domain([0,maxRows]).range([1,7]);
    svg.selectAll('.plan-link').data(tree.links()).join('path').attr('fill','none').attr('stroke','#54647b').attr('stroke-opacity',.65).attr('stroke-width',d=>edgeW(+d.target.data.rows||1)).attr('d',d3.linkVertical().x(d=>d.x+60).y(d=>d.y+65));
    const other=planSetOptions(otherRoot);
    const nodes=svg.selectAll('.plan-node').data(tree.descendants()).join('g').attr('class','plan-node').attr('data-set',d=>canon(d.data.set)).attr('data-join-method',d=>joinMethod(d.data.operator)||'').attr('transform',d=>`translate(${d.x+60},${d.y+65})`).on('click',(event,d)=>{activePlanNode={engine,data:d.data};render();});
    nodes.append('rect').attr('x',-67).attr('y',-27).attr('width',134).attr('height',54).attr('rx',9).attr('fill',d=>{const peer=other.get(canon(d.data.set));return peer&&joinMethod(d.data.operator)&&joinMethod(peer.operator)&&joinMethod(d.data.operator)!==joinMethod(peer.operator)?'#40361b':d.data.operator?.toLowerCase().includes('join')||d.data.operator?.toLowerCase().includes('nested loop')?(engine==='pg'?'#142b40':'#34251a'):'#151e2a';}).attr('stroke',d=>{const peer=other.get(canon(d.data.set));return peer&&joinMethod(d.data.operator)&&joinMethod(peer.operator)&&joinMethod(d.data.operator)!==joinMethod(peer.operator)?'#f5cb57':d.data.operator?.toLowerCase().includes('join')||d.data.operator?.toLowerCase().includes('nested loop')?(engine==='pg'?'#4085c6':'#ba7835'):'#35465b';}).attr('stroke-width',d=>{const peer=other.get(canon(d.data.set));return peer&&joinMethod(d.data.operator)&&joinMethod(peer.operator)&&joinMethod(d.data.operator)!==joinMethod(peer.operator)?2.6:1;});
    nodes.append('text').attr('text-anchor','middle').attr('y',-8).attr('fill','#edf3fa').attr('font-size',9).attr('font-weight',720).text(d=>trim(d.data.operator,19));
    nodes.append('text').attr('text-anchor','middle').attr('y',7).attr('fill','#b2c0d0').attr('font-size',8).text(d=>d.data.set&&d.data.set!=='{}'?trim(d.data.set,22):'');
    nodes.append('text').attr('text-anchor','middle').attr('y',20).attr('fill','#87a0bb').attr('font-size',7.5).text(d=>`rows ${fmt(d.data.rows,1)} · cost ${fmt(d.data.cost,1)}`);
    nodes.filter(d=>{const peer=other.get(canon(d.data.set));return !!(peer&&joinMethod(d.data.operator)&&joinMethod(peer.operator)&&joinMethod(d.data.operator)!==joinMethod(peer.operator));}).append('text').attr('text-anchor','middle').attr('y',-32).attr('fill','#f5cb57').attr('font-size',7.5).attr('font-weight',800).text('DIFFERENT JOIN');
    nodes.append('title').text(d=>{const peer=other.get(canon(d.data.set));return `${d.data.operator}\n${d.data.set||'set not logged'}\nEstimated rows ${fmt(d.data.rows)}\nCost ${fmt(d.data.cost)}${peer?`\nOther engine: ${peer.operator}, ${fmt(peer.rows)} rows`:''}`;});
  }
  function trim(v,n){v=String(v||'');return v.length>n?v.slice(0,n-1)+'…':v;}
  function renderPlanDrawer(){
    if(!activePlanNode)return '<aside class="drawer"><div class="empty">Click a plan node to inspect both engines for that relation set.</div></aside>';
    const n=activePlanNode.data,engine=activePlanNode.engine,set=canon(n.set),pgPeer=findPlanNode(data.pg_plan,set,n.operator),caPeer=findPlanNode(data.calcite_plan?.[chosenMode()],set,n.operator);
    const children=n.children||[],childCosts=children.reduce((sum,c)=>sum+(+c.cost||0),0),selfCost=n.cost==null?null:+n.cost-childCosts;
    const pgGroup=allPgGroups().find(g=>g.relation_set===set),caGroup=(data.calcite_memo?.[chosenMode()]?.sets||[]).find(g=>g.relation_set===set);
    const alternatives=engine==='pg'?(pgGroup?.candidates||[]):((caGroup?.nodes||[]).concat(caGroup?.duplicates||[]));
    const peerCard=(label,node,color)=>`<div class="peer-plan"><b class="${color}">${label}</b><span>${esc(node?.operator||'not logged')}</span><span>Rows · ${fmt(node?.rows,2)}</span><span>Cost · ${fmt(node?.cost,2)}</span></div>`;
    return `<aside class="drawer"><div class="drawer-header"><div><div class="eyebrow">RELATION SET INSPECTION</div><h3>${esc(n.set||'set not logged')}</h3></div><span class="badge">selected from ${engine==='pg'?'PostgreSQL':'Calcite'}</span></div><div class="drawer-section"><h4>Both engines · same alias set</h4><div class="two-col">${peerCard('PostgreSQL',pgPeer,'pg-color')}${peerCard(`Calcite ${mode}`,caPeer,'calcite-color')}</div></div><div class="drawer-section"><h4>Selected node evidence · ${esc(n.operator||'not logged')}</h4><div class="candidate-grid"><span>Join condition <b>${esc(n.join_condition||'not logged')}</b></span><span>Est. rows <b>${fmt(n.rows,2)}</b></span><span>Startup cost <b>${fmt(n.startup_cost,3)}</b></span><span>Total / cumulative cost <b>${fmt(n.cost,3)}</b></span><span>Cost contribution (self) <b>${fmt(selfCost,3)}</b></span>${engine==='pg'?`<span>Actual rows <b>${fmt(n.actual_rows,2)}</b></span><span>Actual time <b>${fmt(n.actual_time,3)} ms</b></span>`:`<span>CPU <b>${fmt(n.cpu,3)}</b></span><span>I/O <b>${fmt(n.io,3)}</b></span>`}</div></div><div class="drawer-section"><h4>Alternatives logged for ${esc(n.set||'not logged')}</h4>${alternatives.length?alternatives.slice(0,36).map(a=>`<article class="candidate ${a.best?'selected':a.status==='rejected'||a.status==='removed later'?'rejected':''}"><div class="candidate-head"><span>${esc(a.op||a.operator||'not logged')}</span><span>${esc(a.status||a.reason||'not logged')}</span></div><div class="candidate-grid"><span>Order <b class="mono">${esc(a.join_order||'not logged')}</b></span><span>Rows <b>${fmt(a.rows,1)}</b></span><span>Cost <b>${fmt(a.cost,2)}</b></span><span>Reason <b>${esc(a.reason||'not logged')}</b></span></div></article>`).join(''):'<div class="candidate">Alternatives: not logged for this relation set.</div>'}</div></aside>`;
  }
  function firstJoinedPair(order){const m=String(order||'').match(/\(([^(),]+),([^(),]+)\)/);return m?`${m[1].trim()} + ${m[2].trim()}`:'not logged';}
  function uniqueJoinMethods(root){return [...new Set(planNodes(root).map(n=>joinMethod(n.operator)).filter(Boolean))];}
  function drawPlanCorrespondences(pg,ca){
    const wrap=document.getElementById('planPair');if(!wrap)return;
    wrap.querySelector('.comparison-overlay')?.remove();
    const rect=wrap.getBoundingClientRect(),svg=d3.select(wrap).append('svg').attr('class','comparison-overlay').attr('width',wrap.scrollWidth).attr('height',wrap.scrollHeight).style('position','absolute').style('inset','0 auto auto 0').style('pointer-events','none').style('overflow','visible');
    const pgMap=new Map();for(const n of planNodes(pg))if(relationMembers(n.set).length>1&&joinMethod(n.operator)&&!pgMap.has(canon(n.set)))pgMap.set(canon(n.set),n);
    for(const node of pgMap.values()){
      const peer=findPlanNode(ca,node.set,node.operator);if(!peer)continue;
      const a=[...wrap.querySelectorAll('#pgTree .plan-node')].find(el=>el.dataset.set===canon(node.set));
      const b=[...wrap.querySelectorAll('#caTree .plan-node')].find(el=>el.dataset.set===canon(node.set));if(!a||!b)continue;
      const ar=a.getBoundingClientRect(),br=b.getBoundingClientRect();
      const x1=ar.right-rect.left,y1=ar.top+ar.height/2-rect.top,x2=br.left-rect.left,y2=br.top+br.height/2-rect.top;
      const mid=(x1+x2)/2;const diff=node.rows&&peer.rows?Math.abs(node.rows-peer.rows)/Math.abs(node.rows)*100:null;
      svg.append('path').attr('d',`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`).attr('fill','none').attr('stroke','#e7cf76').attr('stroke-width',1.25).attr('stroke-dasharray','5 5').attr('stroke-opacity',.62);
      svg.append('text').attr('x',mid).attr('y',(y1+y2)/2-4).attr('fill','#f5df8f').attr('font-size',8).attr('text-anchor','middle').text(diff==null?'same set':`Δ ${diff.toFixed(1)}% rows`);
    }
  }
  function renderPlans(){
    const pg=data.pg_plan,ca=data.calcite_plan?.[chosenMode()],row=planComparison(),caChosen=data.calcite_chosen?.[chosenMode()]||{};
    const pgOrder=row.pg_join_order||data.pg_chosen?.join_order||'not logged',caOrder=data.calcite_chosen?.[chosenMode()]?.join_order||row.calcite_join_order||'not logged';
    const pgMethods=uniqueJoinMethods(pg),caMethods=uniqueJoinMethods(ca);
    const joinMap=new Map();for(const n of planNodes(pg))if(relationMembers(n.set).length>1&&joinMethod(n.operator)&&!joinMap.has(canon(n.set)))joinMap.set(canon(n.set),n);const shared=[...joinMap.values()].filter(n=>findPlanNode(ca,n.set,n.operator));
    const matchedRows=shared.map(n=>{const other=findPlanNode(ca,n.set),a=num(n,'rows'),b=num(other,'rows'),pct=a&&b?Math.abs(a-b)/Math.abs(a)*100:null;return {set:n.set,pg_op:n.operator,calcite_op:other.operator,pg_rows:a,calcite_rows:b,diff:pct};});
    main.html(`${header('Plan trees','Click a node to inspect both engines for its alias set. Yellow nodes use different join methods; dashed connectors link relation sets found in both selected trees.',`<button class="outline-button" data-export-csv="1">Export matched relation sets</button>`)}
      <div class="decision diff-line"><strong>Join-order difference:</strong> PostgreSQL starts with ${esc(firstJoinedPair(pgOrder))}; Calcite starts with ${esc(firstJoinedPair(caOrder))}. <strong>Join methods:</strong> PG ${esc(pgMethods.join(', ')||'not logged')} · Calcite ${esc(caMethods.join(', ')||'not logged')}.</div>
      <div class="plan-pair" id="planPair"><div class="two-col" style="margin-top:14px;grid-template-columns:1fr 1fr"><section class="card"><h3 class="engine-title pg">● PostgreSQL · EXPLAIN ANALYZE</h3><div id="pgTree" class="chart-wrap"></div></section><section class="card"><h3 class="engine-title calcite">● Calcite · Volcano ${esc(mode)}</h3><div id="caTree" class="chart-wrap"></div></section></div></div>
      <section class="card difference-summary"><h3>Differences summary</h3><div class="two-col"><div class="metric-line"><span>Selected join orders</span><b class="mono">PG ${esc(pgOrder)}<br>Calcite ${esc(caOrder)}</b></div><div class="metric-line"><span>Selected join methods</span><b>PG ${esc(pgMethods.join(', ')||'not logged')}<br>Calcite ${esc(caMethods.join(', ')||'not logged')}</b></div><div class="metric-line"><span>Chosen relation-set rows</span><b>PG ${fmt(row.pg_rows,1)} · Calcite ${fmt(caChosen.rows??row.calcite_rows,1)}</b></div><div class="metric-line"><span>Native cost estimates</span><b>PG ${fmt(row.pg_cost,2)} · Calcite ${fmt(caChosen.cost??row.calcite_cost,2)}<br><span class="yellow">Different units; not comparable</span></b></div></div><div class="table-wrap">${tableHtml(matchedRows,['set','pg_op','calcite_op','pg_rows','calcite_rows','diff'])}</div><p class="table-note">Rows are matched by alias set in the two selected plan trees. A displayed row-estimate difference does not imply a cost-model difference alone.</p></section>
      ${renderPlanDrawer()}`);
    treeSvg(pg,'pg','#pgTree',ca);treeSvg(ca,'calcite','#caTree',pg);
    requestAnimationFrame(()=>drawPlanCorrespondences(pg,ca));
    const n=activePlanNode?.data;lastCandidateRows=n?(allPgGroups().find(g=>g.relation_set===canon(n.set))?.candidates||[]):matchedRows;
  }
  function renderMemo(){
    const memo=data.calcite_memo?.[chosenMode()]||{sets:[],snapshot:{}};
    const selected=(memo.sets||[]).find(s=>s.relation_set===activeGroup)||memo.sets?.[0];activeGroup=selected?.relation_set;
    const rules=data.rules_by_mode?.[mode]||data.rules||[];const attempts=rules.reduce((a,r)=>a+(+r.attempted||0),0);
    const costBounds=(data.timeline||[]).filter(e=>e.engine==='calcite'&&e.planner_mode===mode&&e.event==='pruned'&&e.reason==='cost_bound').length;
    const groups=memo.sets||[];
    main.html(`${header('Calcite Volcano memo','Each card is a logged relation set. The log provides memo-wide RelSubset totals, but individual subset identities were not emitted.',`<label class="mode-select">PLANNER <select id="memoMode"><option value="bottomup">Bottom-up</option><option value="topdown">Top-down</option></select></label>`)}<div class="two-col" style="grid-template-columns:minmax(0,1.35fr) minmax(330px,1fr)"><section class="card"><div class="split-label"><h3>Memo relation sets · ${groups.length} logged sets</h3><span class="badge">★ chosen node · dashed duplicate production</span></div>${memoGridTable(groups)}<p class="table-note">Click a relation set to see its node and duplicate records. Dashed duplicates come from confirmed duplicate-production log events.</p></section><section class="card"><h3>Rule attempts vs successful productions</h3><div id="ruleChart"></div><p class="table-note">The rule count CSV records listener attempts and successful productions; it is distinct from unique memo node count.</p></section></div><div class="two-col" style="margin-top:14px"><section class="card"><h3>Selected relation set · ${esc(selected?.relation_set||'not logged')}</h3>${selected?memoDetails(selected):'<div class="empty">No memo set details logged.</div>'}</section><section class="card"><h3>Memo snapshot · ${esc(mode)}</h3>${[['Unique RelNodes',memo.snapshot.unique_rel_nodes],['RelSets',memo.snapshot.rel_sets],['RelSubsets',memo.snapshot.rel_subsets],['Best per subset',memo.snapshot.best_per_subset_retained],['Confirmed duplicate productions',memo.duplicate_count],['Cost-bound prune events',costBounds]].map(([l,v])=>`<div class="metric-line"><span>${l}</span><b>${fmt(v,0)}</b></div>`).join('')}<div class="decision" style="margin-top:12px">${costBounds?'Cost-bound events are present in this selected mode.':'No cost-bound pruning events are logged for this selected mode.'} Individual RelSubset membership is not logged.</div></section></div>`);
    document.getElementById('memoMode').value=mode;document.getElementById('memoMode').onchange=e=>{mode=e.target.value;render();};
    document.querySelectorAll('[data-memo-set]').forEach(b=>b.onclick=()=>{activeGroup=b.dataset.memoSet;renderMemo();});
    renderRuleChart('#ruleChart',rules);
  }
  function memoGridTable(groups){
    if(!groups.length)return '<div class="empty">Memo relation sets not logged.</div>';
    return `<div class="table-wrap memo-grid-table"><table class="data-table"><thead><tr><th>RelSet</th><th>RelSubset / trait group</th><th>Logged expressions</th><th>Best operator</th><th>Duplicate productions</th></tr></thead><tbody>${groups.map(g=>{const subsets=Object.entries(g.subsets||{}),best=g.nodes.find(n=>n.best);return `<tr><td><button class="memo-set-link mono" data-memo-set="${esc(g.relation_set)}">${esc(g.relation_set)}</button></td><td>${subsets.length?subsets.map(([id,nodes])=>`${esc(id)} · ${fmt(g.logged_subset_counts?.[id]??nodes.length,0)} nodes`).join('<br>'):'not logged'}</td><td>${fmt(g.logged_node_count??g.nodes.length,0)}</td><td>${esc(best?.operator||'not logged')}</td><td><span class="badge ${g.logged_duplicate_count?'warn':''}">${fmt(g.logged_duplicate_count??g.duplicates.length,0)}</span></td></tr>`;}).join('')}</tbody></table></div>`;
  }
  function memoDetails(g){
    const subsets=Object.entries(g.subsets||{});const nodes=subsets.flatMap(([name,ns])=>ns.map(n=>({...n,subset:name})));
    const duplicate=(g.duplicates||[]).map(d=>({...d,subset:'not logged'}));
    return `<div class="memo-detail-scroll"><div class="decision">Exact per-set totals come from all log events. The lists below show representative records (up to 16 per group) to keep the presentation responsive; full events are in data/logs/. RelSubset IDs/membership: not logged.</div><div class="drawer-section"><h4>RelSubsets</h4>${subsets.length?subsets.map(([s,ns])=>`<div class="memo-subset">${esc(s==='not logged'?'REL SUBSET ID NOT LOGGED':s)} · ${fmt(g.logged_subset_counts?.[s]??ns.length,0)} logged nodes</div>`).join(''):'not logged'}</div><div class="drawer-section"><h4>Representative expressions · ${nodes.length} shown of ${fmt(g.logged_node_count??nodes.length,0)}</h4>${nodes.map(n=>`<article class="memo-node ${n.best?'best':''}"><div class="candidate-head"><span>${esc(n.operator||'not logged')}</span><span>${n.best?'★ BEST':''}</span></div><div class="candidate-grid"><span>Rows <b>${fmt(n.rows,2)}</b></span><span>Cost <b>${fmt(n.cost,2)}</b></span><span>Join order <b class="mono">${esc(n.join_order||'not logged')}</b></span><span>Node <b class="mono">${esc(n.node_id||'not logged')}</b></span></div></article>`).join('')}</div><div class="drawer-section"><h4>Representative duplicate productions · ${duplicate.length} shown of ${fmt(g.logged_duplicate_count??duplicate.length,0)}</h4>${duplicate.map(d=>`<article class="memo-node duplicate"><div class="candidate-head"><span>${esc(d.operator||'not logged')}</span><span class="badge warn">DUPLICATE</span></div><div class="candidate-grid"><span>Rule <b>${esc(d.rule||'not logged')}</b></span><span>Cost <b>${fmt(d.cost,2)}</b></span><span>Rows <b>${fmt(d.rows,2)}</b></span><span>Node <b class="mono">${esc(d.node_id||'not logged')}</b></span></div></article>`).join('')||'<div class="table-note">No duplicate production logged for this relation set.</div>'}</div><div class="drawer-section"><h4>Representative producing rules</h4>${(g.produced_by_rule||[]).map(r=>`<div class="metric-line"><span>${esc(r.rule||'not logged')}</span><b>${esc(r.op||'not logged')}</b></div>`).join('')||'<span class="muted">Rule-to-node association: not logged</span>'}</div></div>`;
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
    const stateClass=current?.event==='pruned'?'pruned':current?.event==='chosen'||current?.event==='retained'?'chosen':current?'added':'';
    const stateTitle=current?`${current.engine==='pg'?'PostgreSQL':'Calcite'} · ${current.event}`:'No event';
    const stateText=!current?'No optimizer event at this position.':current.event==='rule_fired'?`${current.extra?.rule||'Rule'} ${current.extra?.phase==='produced'?'produced an expression':current.extra?.phase==='attempted'?'was attempted':'fired'} for ${current.set||'not logged'}.`:current.event==='pruned'?`${current.engine==='pg'?'Path rejected or removed':'Memo production discarded'} for ${current.set||'not logged'} · reason ${current.reason||'not logged'}.`:current.event==='chosen'?`Optimizer selected ${current.op||'not logged'} for ${current.set||'not logged'}.`:current.event==='retained'?`Retained snapshot/update for ${current.set||'not logged'} · ${current.op||'not logged'}.`:`${current.engine==='pg'?'Path':'Relational expression'} ${current.event==='generated'?'considered / registered':'updated'} for ${current.set||'not logged'} · ${current.op||'not logged'}.`;
    const progress=events.length>1?idx/(events.length-1):0;
    const pgTrace=(data.timeline||[]).filter(e=>e.planner_mode==='pg');
    const caTrace=(data.timeline||[]).filter(e=>e.planner_mode===mode);
    const atProgress=arr=>arr[Math.min(arr.length-1,Math.floor(progress*Math.max(0,arr.length-1)))]||null;
    const pgState=replayEngine==='pg'?current:atProgress(pgTrace),caState=replayEngine==='calcite'?current:atProgress(caTrace);
    const parallelCard=(label,event,color)=>`<section class="card parallel-state"><div class="engine-title ${color}">● ${label}</div><b>${esc(event?.set||'relation set not logged')}</b><span>${esc(event?.event||'not logged')} · ${esc(event?.op||'not logged')}</span><small>seq ${fmt(event?.seq,0)} · reason ${esc(event?.reason||'not logged')}</small></section>`;
    main.html(`${header('Path Explorer','Step through a deterministic sample of the raw JSONL sequence. Full logs and exact aggregates remain in the run artifacts.',`<label class="mode-select">TRACE <select id="traceEngine"><option value="pg">PostgreSQL</option><option value="calcite">Calcite · ${esc(mode)}</option></select></label><label class="mode-select">SPEED <select id="replaySpeed"><option value="900">1×</option><option value="450">2×</option><option value="225">4×</option></select></label>`)}<section class="card"><div class="replay-controls"><button class="play-button" id="playBtn" aria-label="Play or pause replay">${replayTimer?'Ⅱ':'▶'}</button><button class="outline-button" id="prevBtn">Step back</button><button class="outline-button" id="nextBtn">Step forward</button><span class="badge">sample ${idx+1} / ${events.length}</span><span class="muted">seq ${fmt(current?.seq,0)}</span></div><input id="eventSlider" class="range" type="range" min="0" max="${Math.max(0,events.length-1)}" value="${idx}" aria-label="Replay event sequence"><div class="two-col trace-parallel">${parallelCard('PostgreSQL DP',pgState,'pg')}${parallelCard(`Calcite memo · ${mode}`,caState,'calcite')}</div><p class="table-note">This replay timeline is sampled for browser performance; original sequence IDs are preserved, and full JSONL files remain available under data/logs/.</p><div class="two-col"><div><div class="engine-label"><i class="dot ${current?.engine==='calcite'?'calcite':''}"></i>${esc(current?.engine==='pg'?'PostgreSQL':current?.engine==='calcite'?'Calcite':'No event')}</div><div class="three-col"><div class="kpi-card"><div class="kpi-label">Sample seen generated</div><div class="kpi-value">${fmt(counts.generated,0)}</div></div><div class="kpi-card"><div class="kpi-label">Sample seen retained</div><div class="kpi-value green">${fmt(counts.retained,0)}</div></div><div class="kpi-card"><div class="kpi-label">Sample seen pruned</div><div class="kpi-value red">${fmt(counts.pruned,0)}</div></div></div><div class="drawer-section trace-state ${stateClass}"><div class="eyebrow">${esc(stateTitle)} · step ${idx+1}</div><h3>${esc(current?.set||'relation set not logged')}</h3><p>${esc(stateText)}</p><div class="candidate-grid"><span>Operator / event <b>${esc(current?.op||current?.event||'not logged')}</b></span><span>Rows <b>${fmt(current?.rows,2)}</b></span><span>Cost <b>${fmt(current?.cost,2)}</b></span><span>Reason <b>${esc(current?.reason||'not logged')}</b></span></div></div><details class="drawer-section debug-event"><summary>Debug · current event JSON</summary><div class="event-json">${esc(JSON.stringify(current||{message:'not logged'},null,2))}</div></details></div><div><h3>Event ticker</h3><div class="timeline-list" style="max-height:430px;overflow:auto">${events.slice(Math.max(0,idx-8),Math.min(events.length,idx+18)).map((e,i)=>`<div class="timeline-event ${(Math.max(0,idx-8)+i)===idx?'current':''}">#${fmt(e.seq,0)} · ${esc(e.event)} · ${esc(e.set||'{}')} · ${esc(e.op||'not logged')} · ${esc(e.reason||'not logged')}</div>`).join('')}</div></div></div></section>`);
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
    const pgRatios=allSummary.filter(r=>r.engine==='pg').map(r=>Number(r.prune_ratio)).filter(Number.isFinite);
    const caRatios=allSummary.filter(r=>r.engine==='calcite').map(r=>Number(r.prune_ratio)).filter(Number.isFinite);
    const tdRatios=allTop.map(r=>Number(r.prune_ratio)).filter(Number.isFinite);
    const tdBounds=allTop.reduce((n,r)=>n+(Number(r.cost_bound)||0),0);
    const pctRange=a=>a.length?`${(Math.min(...a)*100).toFixed(1)}–${(Math.max(...a)*100).toFixed(1)}%`:'not logged';
    const finding=`Across ${new Set(allSummary.map(r=>r.query)).size} recorded queries, PostgreSQL's defined ratio is ${pctRange(pgRatios)}; Calcite bottom-up's is ${pctRange(caRatios)} and top-down's is ${pctRange(tdRatios)} (${fmt(tdBounds,0)} cost-bound events logged). The traces count PostgreSQL path precheck/dominance events and Calcite memo duplicate productions. The measures use different candidate and retained units, so the higher ratio is descriptive within each engine and is not a controlled cross-engine pruning-rate comparison.`;
    main.html(`${header('Compare search-space reduction','Compare all query traces using the definitions recorded in each result row. This view reports the measured ratios and their different mechanisms.')}
      <section class="decision finding-callout"><strong>FINDING · </strong>${esc(finding)}</section>
      <section class="card"><h3>All queries · generated and retained</h3><div id="compareBars"></div>${legend([['Generated','#55a6ff'],['Retained','#55cf9a']])}<h3 class="ratio-title">Prune ratio · grouped by query</h3>${legend([['PostgreSQL','#55a6ff'],['Calcite bottom-up','#ff9f43'],['Calcite top-down','#ca7a32']])}<div id="ratioBars"></div><p class="table-note">Prune ratio is plotted separately because it is a percentage; counts use engine-specific definitions.</p></section>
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
    const queries=[...new Set([...rows,...topRows].map(r=>r.query))].sort();
    const engines=[{id:'pg',label:'PG',color:'#55a6ff'},{id:'calcite',label:'Calcite BU',color:'#ff9f43'},{id:'calcite_topdown',label:'Calcite TD',color:'#ca7a32'}];
    const values=new Map([...rows,...topRows].map(r=>[`${r.query}:${r.engine}`,Number(r.prune_ratio)]));
    const width=1000,height=210,m={top:22,right:24,bottom:38,left:58};
    const svg=d3.select(target).append('svg').attr('class','chart').attr('viewBox',`0 0 ${width} ${height}`).attr('role','img').attr('aria-label','Grouped prune ratios for PostgreSQL and Calcite modes');
    const x=d3.scaleBand().domain(queries).range([m.left,width-m.right]).padding(.28),sub=d3.scaleBand().domain(engines.map(e=>e.id)).range([0,x.bandwidth()]).padding(.12),y=d3.scaleLinear().domain([0,1]).range([height-m.bottom,m.top]);
    svg.append('g').attr('class','axis').attr('transform',`translate(0,${height-m.bottom})`).call(d3.axisBottom(x).tickFormat(q=>`JOB ${q.toUpperCase()}`));
    svg.append('g').attr('class','axis').attr('transform',`translate(${m.left},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(v=>`${Math.round(v*100)}%`));
    for(const q of queries)for(const e of engines){const v=values.get(`${q}:${e.id}`);if(!Number.isFinite(v))continue;const xx=x(q)+sub(e.id),yy=y(v);svg.append('rect').attr('x',xx).attr('y',yy).attr('width',sub.bandwidth()).attr('height',height-m.bottom-yy).attr('rx',4).attr('fill',e.color).append('title').text(`${q} · ${e.label}: ${(v*100).toFixed(1)}%`);svg.append('text').attr('x',xx+sub.bandwidth()/2).attr('y',yy-5).attr('fill','#e5edf7').attr('font-size',9).attr('text-anchor','middle').text(`${(v*100).toFixed(1)}%`);}
  }
  function renderEstimates(){
    const rows=data.alignment||[];const known=rows.filter(r=>r.over_10_percent!=='unknown'&&num(r,'pg_estimated_rows')>0&&num(r,'calcite_estimated_rows')>0);const unknown=rows.filter(r=>r.over_10_percent==='unknown');
    const unknownTable=unknown.length?tableHtml(unknown,['alias_set','node','pg_estimated_rows','explanation']).replace('class="table-wrap"','class="table-wrap unknown-estimates"'):'';
    main.html(`${header('Estimate alignment','Each dot is a PG scan or relation-set estimate matched to a Calcite node. Unknown relation sets stay separate; they are never treated as aligned.',`<button class="outline-button" data-export-csv="1">Export alignment CSV</button>`)}<div class="two-col"><section class="card"><div class="split-label"><h3>PG rows vs Calcite rows · log scale</h3><span class="badge">${known.length} matched · ${unknown.length} unknown</span></div><div id="estimateChart" class="chart-wrap"></div>${legend([['Within ±10%','#55cf9a'],['Over 10%','#ff6375'],['Unmatched strip','#8592a4']])}<p class="table-note">The diagonal is equality. Shaded boundaries show ±10%. Unknown diamonds live in a separate unmatched strip and are not assigned a Calcite estimate.</p><div class="decision estimate-summary">${known.filter(r=>r.over_10_percent==='no').length} of ${known.length} matched pairs are within 10%. ${unknown.length} pairs have no matching Calcite estimate logged; this is not proof those sets were never represented.</div></section><section class="card"><h3>Matched scan and join estimates</h3>${tableHtml(known,['alias_set','node','pg_estimated_rows','calcite_estimated_rows','percent_difference','over_10_percent'])}</section></div><section class="card" style="margin-top:13px"><h3>Unknown relation sets · ${unknown.length}</h3>${unknown.length?unknownTable:'<div class="empty">No unmatched relation sets were included.</div>'}</section>`);
    estimateChart('#estimateChart',known,unknown);
    lastCandidateRows=rows;
  }
  function estimateChart(target,known,unknown){
    const all=[...known,...unknown].map(r=>[num(r,'pg_estimated_rows'),num(r,'calcite_estimated_rows')]).filter(p=>p[0]>0&&p[1]>0);if(!all.length){d3.select(target).html('<div class="empty">No positive row estimate pairs to plot.</div>');return;}
    const w=650,h=460,m={top:20,right:22,bottom:82,left:70},svg=d3.select(target).append('svg').attr('class','chart').attr('viewBox',`0 0 ${w} ${h}`).attr('role','img').attr('aria-label','Log-log scatter of PG and Calcite estimated rows');
    const max=d3.max(all.flat())||1,min=d3.min(all.flat())||.1;const lo=Math.max(.1,min/1.3),hi=max*1.3,x=d3.scaleLog().domain([lo,hi]).range([m.left,w-m.right]),y=d3.scaleLog().domain([lo,hi]).range([h-m.bottom,m.top]);
    const bandPoints=d3.range(0,41).map(i=>lo*Math.pow(hi/lo,i/40));
    svg.append('path').attr('d',d3.area().x(d=>x(d)).y0(d=>y(Math.max(lo,d*.9))).y1(d=>y(Math.min(hi,d*1.1)))(bandPoints)).attr('fill','#55cf9a').attr('fill-opacity',.08);
    svg.append('line').attr('x1',x(lo)).attr('y1',y(lo)).attr('x2',x(hi)).attr('y2',y(hi)).attr('stroke','#94a3b7').attr('stroke-dasharray','5 4');
    svg.append('line').attr('x1',x(lo)).attr('y1',y(lo*.9)).attr('x2',x(hi/1.1)).attr('y2',y(hi)).attr('stroke','#55cf9a').attr('stroke-dasharray','3 4').attr('opacity',.6);
    svg.append('line').attr('x1',x(lo)).attr('y1',y(lo*1.1)).attr('x2',x(hi/1.1)).attr('y2',y(hi)).attr('stroke','#55cf9a').attr('stroke-dasharray','3 4').attr('opacity',.6);
    const axis=d3.axisBottom(x).ticks(6,'.0s');svg.append('g').attr('class','axis').attr('transform',`translate(0,${h-m.bottom})`).call(axis);svg.append('g').attr('class','axis').attr('transform',`translate(${m.left},0)`).call(d3.axisLeft(y).ticks(6,'.0s'));
    svg.append('rect').attr('x',m.left).attr('y',h-m.bottom+7).attr('width',w-m.left-m.right).attr('height',24).attr('rx',5).attr('fill','#141d29').attr('stroke','#344357');svg.append('text').attr('x',m.left+8).attr('y',h-m.bottom+23).attr('fill','#9daabd').attr('font-size',9).text('UNMATCHED · Calcite estimate not logged');
    svg.append('text').attr('x',(m.left+w-m.right)/2).attr('y',h-12).attr('fill','#aab7c7').attr('text-anchor','middle').attr('font-size',10).text('PostgreSQL estimated rows · log scale');svg.append('text').attr('transform',`translate(17 ${(m.top+h-m.bottom)/2}) rotate(-90)`).attr('fill','#aab7c7').attr('text-anchor','middle').attr('font-size',10).text('Calcite estimated rows · log scale');
    for(const r of known){const a=num(r,'pg_estimated_rows'),b=num(r,'calcite_estimated_rows');svg.append('circle').attr('class','point').attr('cx',x(a)).attr('cy',y(b)).attr('r',5).attr('fill',r.over_10_percent==='yes'?'#ff6375':'#55cf9a').attr('stroke','#08101a').attr('stroke-width',1.5).append('title').text(`${r.alias_set} · ${r.node}\nPG ${fmt(a)} · Calcite ${fmt(b)} · diff ${r.percent_difference}%`);}
    for(const r of unknown){const a=num(r,'pg_estimated_rows');if(a>0)svg.append('path').attr('class','point unknown-point').attr('d',d3.symbol().type(d3.symbolDiamond).size(65)).attr('transform',`translate(${x(a)},${h-m.bottom+19})`).append('title').text(`${r.alias_set} · ${r.node} · Calcite estimate not logged\nPG ${fmt(a)} rows\n${r.explanation||r.reason||'No matching logged estimate.'}\nMarker is in the unmatched strip, not at a Calcite row coordinate.`);}
  }
  function tableHtml(rows,cols){
    if(!rows?.length)return '<div class="empty">not logged</div>';
    return `<div class="table-wrap"><table class="data-table"><thead><tr>${cols.map(c=>`<th>${esc(c.replaceAll('_',' '))}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${cols.map(c=>`<td>${esc((c==='percent_difference'||c==='diff')&&r[c]!=null&&r[c]!==''?`${fmt(r[c],2)}%`:r[c]??'not logged')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function render(){
    if(!data){main.html('<div class="empty">Loading query data…</div>');return;}
    document.getElementById('modeSelect').value=mode==='pg'?'bottomup':mode;
    if(currentView==='how')renderHowItWorks();
    else if(currentView==='overview')renderOverview();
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
