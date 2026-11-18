import {useCallback,useEffect,useMemo,useState} from 'react';
import {reducePg} from './state/reducer';
import PgPanel from './components/PgPanel';
import CalcitePanel from './components/CalcitePanel';
import Timeline from './components/Timeline';
import EventCard from './components/EventCard';
import NodeDrawer,{type SelectedNode} from './components/NodeDrawer';
import PlanComparison from './components/PlanComparison';
import type {CalciteEvent,PgEvent,Result} from './types';

type Example={id:string;label:string;sql:string};
const INITIAL_SQL='SELECT d.department_name, c.course_code, COUNT(*) AS enrollment_count FROM adbms_sim.enrollment e JOIN adbms_sim.student s ON s.student_id=e.student_id JOIN adbms_sim.course c ON c.course_id=e.course_id JOIN adbms_sim.instructor i ON i.instructor_id=c.instructor_id JOIN adbms_sim.department d ON d.department_id=c.department_id WHERE e.term = \'2026FA\' GROUP BY d.department_name, c.course_code';
function pgPhase(event:PgEvent|null,done:boolean){if(done)return'extracting plan';if(!event)return'generating';if(event.status==='rejected'||event.status==='removed')return'pruning';if(event.status==='accepted'||event.status==='final'||event.type==='chosen')return'choosing';return'generating'}
function calcitePhase(event:CalciteEvent|null,done:boolean){if(done)return'extracting plan';if(!event)return'generating';if(event.type==='duplicate_dropped'||event.type==='pruned')return'pruning';if(event.type==='best_changed')return'choosing';return'generating'}

export default function App(){
 const[sql,setSql]=useState(INITIAL_SQL),[examples,setExamples]=useState<Example[]>([]),[result,setResult]=useState<Result|null>(null),[step,setStep]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[selected,setSelected]=useState<SelectedNode|null>(null);
 useEffect(()=>{fetch('/examples').then(r=>r.json()).then(setExamples).catch(()=>{});},[]);
 const pg=useMemo(()=>reducePg(result?.pg_events??[],step),[result,step]);
 const calciteStep=result?Math.floor(step/Math.max(1,result.pg_events.length)*result.calcite_events.length):0;
 const currentPg=result&&step>0?result.pg_events[step-1]??null:null,currentCalcite=result&&calciteStep>0?result.calcite_events[calciteStep-1]??null:null;
 const changeStep=useCallback((value:number)=>setStep(value),[]),skip=useCallback(()=>setStep(result?.pg_events.length??0),[result]);
 const selectPg=useCallback((event:PgEvent)=>setSelected({engine:'pg',event}),[]),selectCalcite=useCallback((event:CalciteEvent)=>setSelected({engine:'calcite',event}),[]);
 async function run(){setBusy(true);setError('');setResult(null);setStep(0);setSelected(null);try{const response=await fetch('/optimize',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sql})});const data=await response.json();if(!response.ok)throw new Error(data.detail??'Optimization failed');setResult(data);}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
 return <main>
  <nav><div className="brandmark">A</div><div><strong>Optimizer Studio</strong><small>Live search-space explorer</small></div><span className="live-indicator">LIVE PLANNING</span></nav>
  <section className="querybar"><div className="query-head"><div><span className="eyebrow">QUERY WORKBENCH</span><h1>Watch both optimizers think.</h1></div><div className="actions"><select defaultValue="" onChange={e=>{const item=examples.find(x=>x.id===e.target.value);if(item)setSql(item.sql);}}><option value="">Load example…</option>{examples.map(e=><option key={e.id} value={e.id}>{e.label}</option>)}</select><button onClick={run} disabled={busy}>{busy?'Planning both engines…':'▶ Run query'}</button></div></div><textarea aria-label="SQL query" value={sql} onChange={e=>setSql(e.target.value)} spellCheck={false}/>{error&&<div className="error">{error}</div>}{result&&<div className="query-meta">Run {result.run_id} · schema {result.schema} · PostgreSQL {result.pg_events.length.toLocaleString()} events · Calcite {result.calcite_events.length.toLocaleString()} events {result.truncated?'· 20k event cap reached':''} · PG row estimates injected {result.calcite_rowcount_provider_called?'✓':'not confirmed'}</div>}</section>
  {result&&<PlanComparison pgPlan={result.pg_plan} calcitePlan={result.calcite_plan} pgEvents={result.pg_events} calciteEvents={result.calcite_events} atEnd={step>=result.pg_events.length} onSelect={selectPg}/>}
  <section className="compare-head"><div><span className="eyebrow">LIVE OPTIMIZER COMPARISON</span><h2>Search-space replay</h2></div>{result&&<div className="replay-stage">{step===result.pg_events.length?'Final planner states':`Replaying event ${step.toLocaleString()} of ${result.pg_events.length.toLocaleString()}`}</div>}</section>
  <div className="panels"><PgPanel state={pg} plan={result?.pg_plan} onSelect={selectPg} phase={pgPhase(currentPg,Boolean(result&&step>=result.pg_events.length))}/><CalcitePanel events={result?.calcite_events??[]} step={calciteStep} plan={result?.calcite_plan??''} onSelect={selectCalcite} phase={calcitePhase(currentCalcite,Boolean(result&&step>=result.pg_events.length))}/></div>
  <Timeline step={step} max={result?.pg_events.length??0} onStep={changeStep} onSkip={skip}/>
  <EventCard pg={currentPg} calcite={currentCalcite} pgState={pg}/>
  <footer>Counts use different engine definitions. Calcite uses live PostgreSQL statistics and injected row estimates with the partial `pg_scalar_v1` cost provider; index paths are not modeled in Calcite.</footer>
  <NodeDrawer selected={selected} pgEvents={result?.pg_events??[]} calciteEvents={result?.calcite_events??[]} onClose={()=>setSelected(null)}/>
 </main>
}
