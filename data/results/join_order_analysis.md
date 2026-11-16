# Selected join-order analysis

The tables below are parsed from the recorded PostgreSQL EXPLAIN and Calcite chosen-plan files. Steps are ordered by alias-set size; same-size independent joins therefore have no claimed temporal order. The first set is the smallest join relation set visible in each selected tree.

## JOB 1a

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {it, mi_idx}; Calcite's is {ct, it}. The first observed divergence is the first join set differs.

Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.

### PostgreSQL join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{it, mi_idx}` | Hash Join | 5089 | 15286.6 |
| 2 | `{it, mc, mi_idx}` | Nested Loop | 132 | 18515.36 |
| 3 | `{ct, it, mc, mi_idx}` | Hash Join | 33 | 18517.14 |
| 4 | `{ct, it, mc, mi_idx, t}` | Nested Loop | 33 | 18536.62 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{ct, it}` | EnumerableNestedLoopJoin | 1.0 | 949.6999999999999 |
| 2 | `{ct, it, mc}` | EnumerableHashJoin | 1951.5 | 55053572.6 |
| 3 | `{ct, it, mc, mi_idx}` | EnumerableHashJoin | 33.0 | 56571612.1 |
| 4 | `{ct, it, mc, mi_idx, t}` | EnumerableHashJoin | 33.0 | 59353253.5 |

## JOB 2a

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {k, mk}; Calcite's is {cn, k}. The first observed divergence is the first join set differs.

Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.

### PostgreSQL join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | Nested Loop | 34 | 3827.26 |
| 2 | `{k, mc, mk}` | Nested Loop | 177 | 3847.28 |
| 3 | `{cn, k, mc, mk}` | Nested Loop | 7 | 3926.22 |
| 4 | `{cn, k, mc, mk, t}` | Nested Loop | 7 | 3929.72 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{cn, k}` | EnumerableNestedLoopJoin | 9768.0 | 5608564.7 |
| 2 | `{cn, k, mc}` | EnumerableHashJoin | 3822895810.7999997 | 8478607.6 |
| 3 | `{cn, k, mc, mk}` | EnumerableHashJoin | 7.0 | 13454931.6 |
| 4 | `{cn, k, mc, mk, t}` | EnumerableHashJoin | 7.0 | 16236825.0 |

## JOB 3a

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {k, mk}; Calcite's is {mi, t}. The first observed divergence is the first join set differs.

Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.

### PostgreSQL join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | Hash Join | 19037 | 50979.98 |
| 2 | `{k, mk, t}` | Nested Loop | 7669 | 60304.26 |
| 3 | `{k, mi, mk, t}` | Nested Loop | 2860 | 73394.7 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{mi, t}` | EnumerableMergeJoin | 55407.0 | 1178094110.093967 |
| 2 | `{k, mi, t}` | EnumerableNestedLoopJoin | 75076485.0 | 1179449228.093967 |
| 3 | `{k, mi, mk, t}` | EnumerableHashJoin | 2860.0 | 4187484952.093967 |

## JOB 3b

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {k, mk}; Calcite's is {mi, t}. The first observed divergence is the first join set differs.

Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.

### PostgreSQL join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | Hash Join | 19037 | 50979.98 |
| 2 | `{k, mk, t}` | Nested Loop | 2970 | 60304.26 |
| 3 | `{k, mi, mk, t}` | Nested Loop | 3 | 64482.84 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{mi, t}` | EnumerableHashJoin | 59.0 | 280452816.1 |
| 2 | `{k, mi, t}` | EnumerableNestedLoopJoin | 79945.0 | 281809940.1 |
| 3 | `{k, mi, mk, t}` | EnumerableHashJoin | 3.0 | 289984064.1 |

## JOB 5b

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {ct, mc}; Calcite's is {ct, mc}. The first observed divergence is none at the smallest set.

Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.

### PostgreSQL join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{ct, mc}` | Hash Join | 7 | 37850.1 |
| 2 | `{ct, mc, t}` | Nested Loop | 1 | 37909.25 |
| 3 | `{ct, mc, mi, t}` | Nested Loop | 1 | 37912.32 |
| 4 | `{ct, it, mc, mi, t}` | Nested Loop | 1 | 37912.48 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{ct, mc}` | EnumerableHashJoin | 7.0 | 49834398.3 |
| 2 | `{ct, mc, mi}` | EnumerableHashJoin | 17.0 | 259228945.0 |
| 3 | `{ct, mc, mi, t}` | EnumerableHashJoin | 1.0 | 330287214.4 |
| 4 | `{ct, it, mc, mi, t}` | EnumerableHashJoin | 1.0 | 330287339.7 |

## JOB 6f

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {k, mk}; Calcite's is {k, mk}. The first observed divergence is none at the smallest set.

Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.

### PostgreSQL join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | Nested Loop | 270 | 12464.43 |
| 2 | `{k, mk, t}` | Nested Loop | 148 | 12596.67 |
| 3 | `{ci, k, mk, t}` | Nested Loop | 5260 | 12859.49 |
| 4 | `{ci, k, mk, n, t}` | Nested Loop | 5260 | 15254.38 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | EnumerableHashJoin | 270.0 | 6331442.0 |
| 2 | `{k, mk, t}` | EnumerableHashJoin | 148.0 | 77389711.4 |
| 3 | `{ci, k, mk, t}` | EnumerableHashJoin | 5260.0 | 117243108.0 |
| 4 | `{ci, k, mk, n, t}` | EnumerableHashJoin | 5260.0 | 122090772.6 |
