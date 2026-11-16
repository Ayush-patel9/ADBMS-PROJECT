# Selected join-order analysis

The tables below are parsed from the recorded PostgreSQL EXPLAIN and Calcite chosen-plan files. Steps are ordered by alias-set size; same-size independent joins therefore have no claimed temporal order. The first set is the smallest join relation set visible in each selected tree.

## JOB 1a

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {it, mi_idx}; Calcite's is {ct, mc}. The first observed divergence is the first join set differs.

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
| 1 | `{ct, mc}` | EnumerableHashJoin | 3252.0 | 55052656.3 |
| 2 | `{it, mi_idx}` | EnumerableHashJoin | 5089.0 | 1518955.8 |
| 3 | `{ct, it, mc, mi_idx}` | EnumerableMergeJoin | 33.0 | 59360923.71693288 |
| 4 | `{ct, it, mc, mi_idx, t}` | EnumerableHashJoin | 33.0 | 62143489.11693288 |

## JOB 2a

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {k, mk}; Calcite's is {k, mk}. The first observed divergence is none at the smallest set.

Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.

### PostgreSQL join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | Nested Loop | 34 | 3827.26 |
| 2 | `{k, mc, mk}` | Nested Loop | 175 | 3847.28 |
| 3 | `{cn, k, mc, mk}` | Nested Loop | 7 | 3925.33 |
| 4 | `{cn, k, mc, mk, t}` | Nested Loop | 7 | 3928.83 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | EnumerableHashJoin | 34.0 | 6331442.0 |
| 2 | `{k, mk, t}` | EnumerableHashJoin | 34.0 | 9113083.4 |
| 3 | `{k, mc, mk, t}` | EnumerableHashJoin | 175.0 | 11983126.3 |
| 4 | `{cn, k, mc, mk, t}` | EnumerableHashJoin | 7.0 | 16236573.0 |

## JOB 3a

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {k, mk}; Calcite's is {k, mk}. The first observed divergence is none at the smallest set.

Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.

### PostgreSQL join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | Hash Join | 19037 | 50979.98 |
| 2 | `{k, mk, t}` | Nested Loop | 7669 | 60304.26 |
| 3 | `{k, mi, mk, t}` | Nested Loop | 2860 | 73375.53 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | EnumerableHashJoin | 19037.0 | 6331442.0 |
| 2 | `{k, mi, mk}` | EnumerableMergeJoin | 17041.0 | 274553017.57933843 |
| 3 | `{k, mi, mk, t}` | EnumerableHashJoin | 2860.0 | 345611286.9793384 |

## JOB 3b

PostgreSQL's earliest/smallest join set in the chosen EXPLAIN tree is {k, mk}; Calcite's is {mi, t}. The first observed divergence is the first join set differs.

Plan-tree inspection alone does not isolate why the orders differ. Candidate explanations include native cost/operator differences, planner rule/search strategy, and estimate coverage; causal attribution needs controlled plan forcing and aligned cost models.

### PostgreSQL join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | Hash Join | 19037 | 50979.98 |
| 2 | `{k, mk, t}` | Nested Loop | 2970 | 60304.26 |
| 3 | `{k, mi, mk, t}` | Nested Loop | 3 | 64475.42 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{mi, t}` | EnumerableHashJoin | 59.0 | 280452816.1 |
| 2 | `{mi, mk, t}` | EnumerableHashJoin | 727.0 | 285431146.1 |
| 3 | `{k, mi, mk, t}` | EnumerableMergeJoin | 3.0 | 287461477.68349075 |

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
| 3 | `{ci, k, mk, t}` | Nested Loop | 2120 | 12859.49 |
| 4 | `{ci, k, mk, n, t}` | Nested Loop | 2120 | 13824.73 |

### Calcite join steps

| Step | Alias set | Join method | Estimated rows | Plan cost |
|---:|---|---|---:|---:|
| 1 | `{k, mk}` | EnumerableHashJoin | 270.0 | 6331442.0 |
| 2 | `{k, mk, t}` | EnumerableHashJoin | 148.0 | 77389711.4 |
| 3 | `{ci, k, mk, t}` | EnumerableHashJoin | 2120.0 | 117237780.0 |
| 4 | `{ci, k, mk, n, t}` | EnumerableHashJoin | 2120.0 | 121822444.6 |
