import type {PgEvent,PgState} from '../types';
export function reducePg(events:PgEvent[],i:number):PgState {
 const visible=events.slice(0,Math.max(0,i)),byId=new Map<string,PgEvent>(),levelCounts=new Map<number,{generated:number;retained:number;pruned:number}>();
 for(const e of visible){if(e.type!=='path_event')continue;const c=levelCounts.get(e.level)??{generated:0,retained:0,pruned:0};if(e.status==='generated')c.generated++;if(e.status==='accepted'||e.status==='final')c.retained++;if(e.status==='rejected'||e.status==='removed')c.pruned++;levelCounts.set(e.level,c);const id=e.candidate_id??e.path_id;if(id)byId.set(id,e);}
 return {events,visible,byId,levelCounts};
}
export function reduceCalcite<T>(events:T[],i:number){return events.slice(0,Math.max(0,i));}
