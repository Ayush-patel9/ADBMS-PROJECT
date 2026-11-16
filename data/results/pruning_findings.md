# Pruning findings

## How to read these results

The PostgreSQL and Calcite ratios use engine-specific candidate definitions. PostgreSQL generated counts are path candidates at `add_path()`/`add_path_precheck()` and its retained count is the sum of survivors across DP levels. Calcite generated counts combine unique memo RelNodes with confirmed duplicate or cost-bound productions; its retained count is best-per-RelSubset. These are different units and denominators, so a larger ratio is a within-definition observation, not a like-for-like probability that one optimizer discards more plans.

## Per-query findings

### JOB 1a

PostgreSQL logged 1130 generated path candidates, 64 retained level-pathlist entries, and 1066 rejected or later-removed candidates (94.3% by its definition). Calcite bottom-up logged 5488 generated candidates, 20 best-per-subset retained expressions, and 4017 duplicate/cost-bound productions (73.2%); top-down logged 6765, 20, and 2464 respectively (36.4%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `((((mi_idx,it),mc),ct),t)` (NestLoop; estimated rows 79) and Calcite `(((it,mi_idx),(ct,mc)),t)` (EnumerableHashJoin; estimated rows 33.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 2a

PostgreSQL logged 1091 generated path candidates, 61 retained level-pathlist entries, and 1030 rejected or later-removed candidates (94.4% by its definition). Calcite bottom-up logged 3131 generated candidates, 16 best-per-subset retained expressions, and 2169 duplicate/cost-bound productions (69.3%); top-down logged 4977, 16, and 1845 respectively (37.1%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `((((k,mk),mc),cn),t)` (NestLoop; estimated rows 7) and Calcite `((((k,mk),t),mc),cn)` (EnumerableHashJoin; estimated rows 7.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 3a

PostgreSQL logged 540 generated path candidates, 36 retained level-pathlist entries, and 504 rejected or later-removed candidates (93.3% by its definition). Calcite bottom-up logged 5927 generated candidates, 16 best-per-subset retained expressions, and 4565 duplicate/cost-bound productions (77.0%); top-down logged 6333, 16, and 3173 respectively (50.1%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `(((mk,k),mi),t)` (NestLoop; estimated rows 6865) and Calcite `(((k,mk),mi),t)` (EnumerableHashJoin; estimated rows 2860.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 3b

PostgreSQL logged 549 generated path candidates, 36 retained level-pathlist entries, and 513 rejected or later-removed candidates (93.4% by its definition). Calcite bottom-up logged 2904 generated candidates, 17 best-per-subset retained expressions, and 1976 duplicate/cost-bound productions (68.0%); top-down logged 3341, 17, and 1226 respectively (36.7%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `(((mk,k),t),mi)` (NestLoop; estimated rows 7) and Calcite `(((mi,t),mk),k)` (EnumerableMergeJoin; estimated rows 3.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 5b

PostgreSQL logged 1074 generated path candidates, 64 retained level-pathlist entries, and 1010 rejected or later-removed candidates (94.0% by its definition). Calcite bottom-up logged 40792 generated candidates, 18 best-per-subset retained expressions, and 35807 duplicate/cost-bound productions (87.8%); top-down logged 30892, 18, and 22049 respectively (71.4%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `((((mc,ct),t),mi),it)` (NestLoop; estimated rows 3) and Calcite `((((ct,mc),mi),t),it)` (EnumerableHashJoin; estimated rows 1.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 6f

PostgreSQL logged 1133 generated path candidates, 62 retained level-pathlist entries, and 1071 rejected or later-removed candidates (94.5% by its definition). Calcite bottom-up logged 1145 generated candidates, 16 best-per-subset retained expressions, and 552 duplicate/cost-bound productions (48.2%); top-down logged 1431, 16, and 303 respectively (21.2%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders match: PostgreSQL `((((k,mk),t),ci),n)` (NestLoop; estimated rows 2120) and Calcite `((((k,mk),t),ci),n)` (EnumerableHashJoin; estimated rows 2120.0). The physical operators differ. The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.
