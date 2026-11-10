# Concepts

## PostgreSQL join search and `add_path`

PostgreSQL's standard join search builds join relations by level (number of base relations). For each join relation it considers alternative paths and sends path candidates through `add_path()`. The path list retains alternatives needed for later planning, with dominance checks involving costs and properties such as pathkeys and parameterization. The retained path list is not equivalent to one globally best plan. An `add_path()` call is a concrete event boundary for counting generated path candidates; prechecks can reject candidates before full path construction and must be counted separately if the study intends to include them.

Relevant implementation files named in the project plan: `postgres-src/src/backend/optimizer/path/joinpath.c` and `postgres-src/src/backend/optimizer/util/pathnode.c`. Exact source behavior/version-specific details still need to be inspected against the checked-out PostgreSQL 16.15 source before instrumentation.

## Volcano memo and Calcite

Calcite's `VolcanoPlanner` stores equivalent relational expressions in memo structures (`RelSet` and trait-specific `RelSubset`) and explores alternatives through rules. Memo deduplication and choosing the best expression are different operations. Listener callbacks such as `relEquivalenceFound`, `ruleAttempted`, `ruleProductionSucceeded`, `relDiscarded`, and `relChosen` can expose parts of this process, but they do not automatically correspond one-to-one with PostgreSQL path events.

The current Maven project pins Calcite 1.38.0. Existing Java programs use the JDBC model adapter; they do not yet implement the planned shared event schema or explicitly set up a JOB-specific Volcano experiment.

## Cost and cardinality alignment

Matching cost constants alone does not match cost models. Relation and column statistics, predicate selectivity, operator availability, and formulas also affect estimates. A meaningful comparison must first align base row counts and filtered scan estimates, then state remaining differences. PostgreSQL's cost is an optimizer estimate in arbitrary cost units, not elapsed time.

## Working definitions

See [[08_GLOSSARY]] for the project's shared generated/retained/pruned definitions. Counts from the two engines are operational definitions with different event boundaries; ratios must be presented with that caveat.
