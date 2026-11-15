# Report notes

The full Phase 1 draft is [REPORT_DRAFT.md](../../report/REPORT_DRAFT.md). It uses result CSV values for the alignment, per-level counts, bottom-up/top-down pruning counters, and chosen join comparison. `join_order_pre_alignment.csv` preserves the prior Calcite chosen orders for the before/after check.

## Current finding

The revised `RelMdRowCount` provider dispatches in the Volcano planner. In the current `estimates_alignment.csv`, all 30 matching base/filter/join-set pairs are within 10%; 28 PG join sets have no Calcite node match and remain unknown. This is calibration by estimate injection, not an independent implementation of PG selectivity formulas.

For each query, PG has a higher defined pruning ratio than Calcite bottom-up in `pruning_summary.csv`. PG counts local `add_path` dominance/precheck outcomes and final DP level pathlist survivors; Calcite counts duplicate/bound memo productions and best-per-subset expressions. These retained values are different measures and the ratios are not direct probabilities.

The chosen Calcite join order changed after injection for all selected queries and differs from the PG order for each. Top-down runs contain duplicate-production counts and zero `cost_bound` events in `calcite_topdown_summary.csv`.

## UI handoff

`ui/app.py` ran from a clean virtual-environment start. It has four tabs. A screenshot file could not be saved because the host does not expose a display capture device. Exact macOS capture steps and filenames are in `report/SCREENSHOT_GUIDE.md`.
