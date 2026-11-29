export type PgEvent = {
  seq: number;
  type: string;
  status: 'generated' | 'accepted' | 'rejected' | 'removed' | 'final' | null;
  candidate_id: string | null;
  child_candidate_ids: (string | null)[];
  dominated_by_candidate_id: string | null;
  op: string;
  relation_set: string;
  level: number;
  total_cost: number | null;
  rows: number | null;
  join_order: string;
  reason: string | null;
  extra: {
    required_outer?: string;
    input_path?: { op: string; join_order: string; cost: number | null; rows: number | null };
  };
};

export type CalciteEvent = {
  seq: number;
  type: string;
  node_id: string | null;
  set_id: string;
  level: number;
  op: string;
  input_node_ids: string[];
  input_set_ids: (string | null)[];
  join_order: string;
  cost: number | null;
  rows: number | null;
  reason: string | null;
  extra: {
    memo_set_id?: string;
    subset_id?: string;
    input_memo_set_ids?: (string | null)[];
    root_subset?: boolean;
    rel_id?: number;
    memo_membership?: Record<string, number[]>;
    memo_best_rel_ids?: number[];
  };
};

export type PlanNode = {
  'Node Type'?: string;
  'Total Cost'?: number;
  'Plan Rows'?: number;
  'Relation Name'?: string;
  'Parent Relationship'?: string;
  Alias?: string;
  Plans?: PlanNode[];
};

export type Result = {
  pg_events: PgEvent[];
  calcite_events: CalciteEvent[];
  pg_plan: PlanNode | null;
  calcite_plan: string;
  truncated: boolean;
  run_id: string;
  schema?: string;
  calcite_rowcount_provider_called?: boolean;
  benchmark?: SavedBenchmark | null;
};

export type SavedBenchmark = {
  query_id: string;
  method: 'guc_fallback';
  runs: number;
  match: string;
  native: BenchmarkMeasurement;
  calcite_forced: BenchmarkMeasurement;
};

type BenchmarkMeasurement = {
  cost: number;
  median_ms: number;
  min_ms: number;
  max_ms: number;
  join_order: string;
  operators: string[];
};

export type RunMessage =
  | { type: 'start'; run_id: string }
  | { type: 'pg_events'; events: PgEvent[] }
  | { type: 'calcite_events'; events: CalciteEvent[] }
  | { type: 'pg_plan'; plan: PlanNode }
  | ({ type: 'complete' } & Pick<Result, 'calcite_plan' | 'truncated' | 'schema' | 'calcite_rowcount_provider_called' | 'benchmark'>)
  | { type: 'error'; detail: string };

export type DisplayTree = {
  id: string;
  name: string;
  rows: number | null;
  cost: number | null;
  label?: string;
  joinType?: string;
  relations: string[];
  children: DisplayTree[];
};

export type GraphNode = {
  id: string;
  label: string;
  detail: string;
  relations: string[];
  level: number;
};

export type Derivation = {
  target: string;
  inputs: string[];
};

export type ReplayPoint = {
  index: number;
  focus: string;
  candidate?: string;
  label: string;
};
