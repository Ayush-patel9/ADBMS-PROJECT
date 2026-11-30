# Experiment artifacts

The archived tables below summarize the explicit-join versions of JOB `1a`, `2a`, `3a`, `3b`, `5b`, and `6f`. The live UI creates a separate trace for every submitted run.

| Artifact | What it records |
| --- | --- |
| [Pruning summary](results/pruning_summary.csv) · [PostgreSQL by DP level](results/pg_per_level.csv) | PostgreSQL path generation and survival, and Calcite bottom-up memo counts. |
| [Calcite top-down summary](results/calcite_topdown_summary.csv) | The archived top-down runs and their own pruning counters. |
| [Selected join orders](results/join_order_comparison.csv) | The selected directed grouping, top join operator, and native estimates for each optimizer. |
| [Estimate alignment](results/estimates_alignment.csv) | Matching and unmatched estimates by query and operator context. |
| [Matching rows](results/matching_rows.csv) | Saved root and comparison-point estimates for selected live runs. |
| [Forcing comparison](results/forcing_comparison.csv) | Archived PostgreSQL timing runs using the GUC fallback. See the [method and limits](../docs/forcing_limits.md). |
| [Phase 1 baseline](results/baseline_phase1/) | Original comma-join experiments for 1a, 2a, and 3a. |

- [`logs/`](logs/) contains recorded PostgreSQL and Calcite JSONL. [`plans/`](plans/) contains selected plans. [`stats/`](stats/) contains the JOB statistics snapshot.
- [`queries/job/`](queries/job/) preserves the SQL paired with the analysis artifacts. The [top-level query library](../queries/) supplies the live UI.
- [`simulation/`](simulation/) holds the Faker seed, schema, manifest, and comparison evidence.
- New live runs write to `logs/live/`, `plans/live/`, and `stats/live/` under this directory. These outputs are local. The existing committed samples stay available. Saved JDBC model files may include connection details.

For the definitions of generated, retained, and pruned, see the [log schema](../docs/log_schema.md). The [report index](../report/README.md) links the results to the figures and UI walkthrough.
