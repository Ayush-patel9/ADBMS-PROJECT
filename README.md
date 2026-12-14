# Optimizer Studio

**An instrumented comparison of PostgreSQL and Apache Calcite join planning.**

Run the same SQL through both planners and inspect the search. PostgreSQL builds join paths using System-R style dynamic programming. Calcite's Volcano planner applies transformation rules and groups equivalent expressions in a memo. Optimizer Studio shows the selected trees, the alternatives behind them, and the reasons recorded when candidates were dropped.

[Run locally](docs/getting-started.md) · [Screenshots](report/README.md#five-table-faker-walkthrough) · [Experiment results](data/README.md) · [Reports](report/README.md) · [Ten-minute demo](#ten-minute-demo)

![Optimizer Studio showing PostgreSQL and Calcite operator trees for the same five-table Faker query](report/figs/section-4-faker/03-final-plan-trees.png)

## Start exploring

| Mode | How to start | What you can inspect |
| --- | --- | --- |
| **Live planner** | Follow the [local setup guide](docs/getting-started.md) and open `http://127.0.0.1:8000` | Submit SQL, change planner settings, and compare automatically saved runs. |
| **Archive mode** | Run `./run_live.sh --archive` after [local setup](docs/getting-started.md#replay-without-a-database) | Replay checked-in Faker and JOB traces, compare planner modes, and inspect actual PostgreSQL cardinalities. |
| **Standalone HTML** | Open the [offline explorer](report/optimizer_studio_offline.html) | Replay the six saved JOB experiments in a browser without running a local service. |
| **Reports and figures** | Open the [report and screenshot index](report/README.md) | Read the methodology, reproducibility notes, and annotated walkthrough of a live run. |

### Example queries

- **Faker demos.** Three, four, or five tables in `adbms_sim`, using a deterministic academic dataset. The five-table example is small enough to trace by hand. The four-table example shows how two plans can have the same output row estimate and choose different join groupings. [Schema, seed, and estimates](docs/simulation.md)
- **Join Order Benchmark (JOB).** Six queries against the IMDb benchmark schema: [1a](queries/job/1a.sql), [2a](queries/job/2a.sql), [3a](queries/job/3a.sql), [3b](queries/job/3b.sql), [5b](queries/job/5b.sql), and [6f](queries/job/6f.sql). These use explicit `JOIN … ON` syntax. The live picker lists all six separately from Faker. Live execution of these examples requires a loaded JOB database.

### Follow a planning decision

1. Select **Enrollment path** in the Faker dataset and click **Run query**.
2. Open a PostgreSQL relation set such as `{e, s}` to inspect surviving paths, precheck rejections, and dominance decisions.
3. Open a Calcite RelSet to see equivalent expressions and the one used by the selected plan. Use **Fullscreen** to inspect a larger graph.
4. Read **Final optimizer summary** to compare join grouping, methods, estimates, and pruning shares. Expand **Compare operators by relation set** to align operators that cover the same tables.

## Ten-minute demo

| Time | Show | What to explain |
|---|---|---|
| 0:00–1:00 | Open the Studio and pick the Faker enrollment path. | A single SQL query can have many equivalent physical plans. The project makes both optimizers’ decisions observable. |
| 1:00–2:30 | Replay a PostgreSQL relation set and select a rejected path. | Dynamic programming builds larger relation sets from smaller ones. Startup cost, total cost, sort order, and parameterization influence which paths survive. |
| 2:30–4:00 | Open a Calcite group and inspect an alternative, then use **Search trace events** to find a dropped duplicate. | Volcano collects equivalent expressions in a memo. Explain how a RelSet represents equivalent expressions, how physical traits distinguish subsets, and how archived expressions can be grouped by their recorded relations. |
| 4:00–5:30 | Set **JOB 1a, Bottom-up** as the baseline and replay **JOB 1a, Top-down**. | The SQL fingerprint is unchanged. Compare Calcite search counts and plan shape against the same PostgreSQL capture. Each engine has its own definition of a candidate. |
| 5:30–7:00 | In live mode, run the Faker enrollment path with defaults, use the saved run as baseline, then discourage hash joins and rerun. | Session-scoped PostgreSQL settings let you see how join choices, estimated cost, and search counts respond. The disposable demo fixture went from hash joins to merge joins. In archive mode, use this time to drill into the operator comparison for JOB 1a. |
| 7:00–8:30 | On archived JOB 1a, open **PostgreSQL cardinality diagnostics**. | Q-error measures the size of an estimate miss in either direction. Discuss a high-error join, why actual rows are per loop, and why runtime and planner cost answer different questions. |
| 8:30–10:00 | Download the evidence JSON and reopen a capture from its URL. | Walk through capture → normalization → storage → replay. Describe the tradeoffs in trace caps, SQL fingerprinting, per-engine cost scales, and the optional pg_lab experiment. |

**Resume bullet**

Built an optimizer observability workbench that streams and replays instrumented PostgreSQL and Apache Calcite traces, supports controlled planner experiments with SQLite-backed comparisons, and diagnoses cardinality estimation errors from execution plans.

## How it works

```mermaid
flowchart LR
    UI["Optimizer Studio · React / TypeScript"] -->|SQL| API["FastAPI"]
    API -->|EXPLAIN and path instrumentation| PG["PostgreSQL 16"]
    PG -->|Catalog statistics, estimates, cost settings| VC["Calcite Volcano · Java"]
    PG -->|Selected plan and trace| API
    VC -->|Selected plan and memo trace| API
    API -->|Stream of JSON events| UI
    API -->|Completed runs and settings| DB[SQLite]
```

PostgreSQL and Calcite plan the same SQL. Calcite reuses matching PostgreSQL row estimates and selected cost parameters. The planner logs and completed plans feed the UI and the offline analysis. Search trace events by operator, set, or reason, compare baselines, and export an evidence bundle with plans, events, and settings.

## What the experiments show

PostgreSQL recorded a higher pruning share on all six archived JOB queries under the project’s definitions. Its counters track rejected or removed paths. Calcite’s counters track duplicate and recorded cost-bound productions, and its retained count tracks best expressions across memo subsets. The [recorded results](data/README.md) keep these units explicit.

Matching row estimates can still yield different physical plans. The [Calcite calibration](docs/cost_model.md) covers selected costs and estimates. PostgreSQL index access paths, parallel overhead, and spill costs are outside the shared model.

The live app can export hints for supported Calcite plans. With a configured `pg_lab` server, it can also execute and verify the native and hinted variants on the same PostgreSQL instance. The archived GUC fallback used a different procedure. [Plan forcing and timing methods](docs/forcing_limits.md)

## Repository map

| Path | Contents |
| --- | --- |
| [`backend/`](backend/) · [`ui/live-app/`](ui/live-app/) | Live API, trace normalization, React interface, and replay. |
| [`src/main/`](src/main/) · [`pg/`](pg/) | Calcite runner and metadata providers, plus the PostgreSQL instrumentation patch. |
| [`queries/`](queries/) · [`simulation/`](simulation/) | JOB examples, Faker demo SQL, and the seeded data generator. |
| [`analysis/`](analysis/) · [`data/`](data/) · [`ui/`](ui/) | Trace validation, benchmark artifacts, and archived visualization tools. |
| [`docs/`](docs/) · [`report/`](report/) · [`brain/`](brain/) | Setup and technical notes, reports and screenshots, and project history. |

## References

[System R access path selection](https://doi.org/10.1145/582095.582099) · [Volcano Optimizer Generator](https://doi.org/10.1109/ICDE.1993.344061) · [Join Order Benchmark paper](https://www.vldb.org/pvldb/vol9/p204-leis.pdf) · [Apache Calcite](https://calcite.apache.org/) · [pg_lab](https://github.com/Optimizer-Playground/pg_lab)
