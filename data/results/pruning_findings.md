# Pruning findings

## How to read these results

The PostgreSQL and Calcite ratios use engine-specific candidate definitions. PostgreSQL generated counts are path candidates at `add_path()`/`add_path_precheck()` and its retained count is the sum of survivors across DP levels. Calcite generated counts combine unique memo RelNodes with confirmed duplicate or cost-bound productions; its retained count is best-per-RelSubset. These are different units and denominators, so a larger ratio is a within-definition observation, not a like-for-like probability that one optimizer discards more plans.

## Per-query findings

### JOB 1a

PostgreSQL logged 1112 generated path candidates, 63 retained level-pathlist entries, and 1049 rejected or later-removed candidates (94.3% by its definition). Calcite bottom-up logged 1790 generated candidates, 17 best-per-subset retained expressions, and 1114 duplicate/cost-bound productions (62.2%); top-down logged 1936, 17, and 630 respectively (32.5%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `((((mi_idx,it),mc),ct),t)` (NestLoop; estimated rows 79) and Calcite `((((ct,it),mc),mi_idx),t)` (EnumerableHashJoin; estimated rows 33.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 2a

PostgreSQL logged 1154 generated path candidates, 61 retained level-pathlist entries, and 1093 rejected or later-removed candidates (94.7% by its definition). Calcite bottom-up logged 606 generated candidates, 17 best-per-subset retained expressions, and 239 duplicate/cost-bound productions (39.4%); top-down logged 1316, 17, and 185 respectively (14.1%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `((((k,mk),mc),cn),t)` (NestLoop; estimated rows 7) and Calcite `((mk,((cn,k),mc)),t)` (EnumerableHashJoin; estimated rows 7.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 3a

PostgreSQL logged 548 generated path candidates, 37 retained level-pathlist entries, and 511 rejected or later-removed candidates (93.2% by its definition). Calcite bottom-up logged 1363 generated candidates, 17 best-per-subset retained expressions, and 769 duplicate/cost-bound productions (56.4%); top-down logged 1377, 17, and 399 respectively (29.0%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `(((mk,k),t),mi)` (NestLoop; estimated rows 6865) and Calcite `(mk,((t,mi),k))` (EnumerableHashJoin; estimated rows 2860.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 3b

PostgreSQL logged 547 generated path candidates, 36 retained level-pathlist entries, and 511 rejected or later-removed candidates (93.4% by its definition). Calcite bottom-up logged 1367 generated candidates, 16 best-per-subset retained expressions, and 772 duplicate/cost-bound productions (56.5%); top-down logged 1378, 16, and 399 respectively (29.0%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `(((mk,k),t),mi)` (NestLoop; estimated rows 7) and Calcite `(((mi,t),k),mk)` (EnumerableHashJoin; estimated rows 3.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 5b

PostgreSQL logged 1074 generated path candidates, 64 retained level-pathlist entries, and 1010 rejected or later-removed candidates (94.0% by its definition). Calcite bottom-up logged 607797 generated candidates, 18 best-per-subset retained expressions, and 556772 duplicate/cost-bound productions (91.6%); top-down logged 329967, 18, and 226460 respectively (68.6%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders differ: PostgreSQL `((((mc,ct),t),mi),it)` (NestLoop; estimated rows 3) and Calcite `((((ct,mc),mi),t),it)` (EnumerableHashJoin; estimated rows 1.0). The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.

### JOB 6f

PostgreSQL logged 1170 generated path candidates, 62 retained level-pathlist entries, and 1108 rejected or later-removed candidates (94.7% by its definition). Calcite bottom-up logged 3191 generated candidates, 18 best-per-subset retained expressions, and 2035 duplicate/cost-bound productions (63.8%); top-down logged 5492, 18, and 814 respectively (14.8%). For this query, PostgreSQL has the higher reported ratio under its own measure.

The traces show the mechanism difference: PostgreSQL applies prechecks and dominance comparisons within relation-set pathlists throughout dynamic programming, including removing paths accepted earlier. Calcite's counted discards here are memo duplicate productions; `relDiscarded` is not treated as pruning, and the top-down trace records no cost-bound events. Calcite's retained value is selected expressions per trait subset, whereas PostgreSQL's retained value aggregates survivors across DP levels.

The selected join orders match: PostgreSQL `((((k,mk),t),ci),n)` (NestLoop; estimated rows 5260) and Calcite `((((k,mk),t),ci),n)` (EnumerableHashJoin; estimated rows 5260.0). The physical operators differ. The plans establish this outcome but do not isolate whether it is caused by search strategy, native cost/operator differences, or remaining estimate coverage. Cost values are engine-native and not compared numerically.
