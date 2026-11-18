export type PgEvent={engine:string;seq:number;type:string;status:string|null;path_id:string|null;op:string;relation_set:string;level:number;children:{outer:string;inner:string}|null;startup_cost:number|null;total_cost:number|null;rows:number|null;join_order:string;dominated_by:string|null;reason:string|null;extra:Record<string,unknown>};
export type PlanNode={"Node Type"?:string;"Total Cost"?:number;"Plan Rows"?:number;"Plans"?:PlanNode[];[key:string]:unknown};
export type Result={pg_events:PgEvent[];calcite_events:unknown[];pg_plan:PlanNode;truncated:boolean;calcite_status:string};
export type PgState={events:PgEvent[];visible:PgEvent[];byId:Map<string,PgEvent>;levelCounts:Map<number,{generated:number;retained:number;pruned:number}>};
