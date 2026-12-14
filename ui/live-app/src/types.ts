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
  producing_rule?: string | null;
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
  'Join Type'?: string;
  'Total Cost'?: number;
  'Plan Rows'?: number;
  'Actual Rows'?: number;
  'Actual Loops'?: number;
  'Partial Mode'?: string;
  'Relation Name'?: string;
  'Parent Relationship'?: string;
  Alias?: string;
  Plans?: PlanNode[];
};

export type PlannerMode = 'bottomup' | 'topdown';
export type JoinMethod = 'hash' | 'merge' | 'nestloop';

export type PlannerSettings = {
  calcite_mode: PlannerMode;
  disabled_pg_joins: JoinMethod[];
};

export type Example = {
  id: string;
  label: string;
  workload: string;
  sql: string;
  replay_modes: PlannerMode[];
};

export type StudioSettings = {
  join_methods: Record<JoinMethod, string>;
  defaults: PlannerSettings;
  live_enabled: boolean;
};

export type RunMetadata = {
  run_id: string;
  source: 'live' | 'archive';
  label: string;
  workload?: string | null;
  created_at?: string;
  query_fingerprint: string;
  schema?: string;
  settings: Omit<PlannerSettings, 'disabled_pg_joins'> & { disabled_pg_joins: JoinMethod[] | null };
  pg_settings?: Record<string, string> | null;
};

export type Result = {
  pg_events: PgEvent[];
  calcite_events: CalciteEvent[];
  pg_plan: PlanNode | null;
  calcite_plan: string;
  truncated: boolean;
  run_id: string;
  sql?: string;
  metadata?: RunMetadata;
  capture_limits?: { pg: boolean; calcite: boolean };
  pg_execution?: { 'Execution Time'?: number; 'Planning Time'?: number };
  schema?: string;
  calcite_rowcount_provider_called?: boolean;
  pg_lab_eligible?: boolean;
  pg_lab_configured?: boolean;
};

export type RunMessage =
  | { type: 'start'; run_id: string }
  | { type: 'pg_events'; events: PgEvent[] }
  | { type: 'calcite_events'; events: CalciteEvent[] }
  | { type: 'pg_plan'; plan: PlanNode }
  | ({ type: 'complete' } & Omit<Result, 'pg_events' | 'calcite_events' | 'pg_plan'>)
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
