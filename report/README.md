# Reports and screenshots

| Report | Scope |
| --- | --- |
| [Viva field guide](ADBMS_Viva_Field_Guide.pdf) | Walk through Optimizer Studio, the backend pipeline, and the experiment evidence. |
| [Optimizer pruning reference](ADBMS_Optimizer_Pruning_Reference.pdf) | Study reference covering search, cost and estimate calibration, JOB results, and reproducibility. |
| [Illustrated viva guide](ADBMS_Viva_Guide.pdf) | Earlier visual guide for the live and archived interfaces. |
| [Phase 1 report](REPORT.md) · [extended JOB experiments](DEMO_RUN.md) | Original baseline methodology and the expanded workload. |
| [Project statement](materials/Project%20Statements.pdf) | Original course brief. |
| [Offline explorer](optimizer_studio_offline.html) | Download the HTML and open it locally to explore the saved JOB runs. |

The guides are snapshots from earlier runs. Use the [current setup instructions](../docs/getting-started.md) for this checkout. The [historical source patch](optimizer-studio-live-repro-27834b7.patch) is included for reproducing the guide's pinned revision `27834b7`.

## Five-table Faker walkthrough

The figures follow one synthetic academic query through both optimizers, from entering SQL to checking the benchmark. The first 14 figures are from planning run `671e1a575fdd`. The fullscreen capture shows the updated interface on the same SQL.

[Contact sheet for figures 1–14](figs/section-4-faker-contact-sheet.png) · [Download figures 1–14 and notes](section-4-faker-ui-figures.zip) · [Detailed figure notes](figs/section-4-faker/figure-notes.txt)

| Figure | What to look for |
| --- | --- |
| [SQL editor](figs/section-4-faker/01-sql-editor.png) | The five-table query, term filter, and grouping columns. |
| [Search replay](figs/section-4-faker/02-live-search-replay.png) | A paused planning event for the enrollment and student join. |
| [Final operator trees](figs/section-4-faker/03-final-plan-trees.png) | Scan colors, directed inputs, physical join methods, and full plan costs. |
| [PostgreSQL join derivations](figs/section-4-faker/04-postgresql-join-derivations.png) | How smaller relation sets feed larger groups. |
| [PostgreSQL pruning decisions](figs/section-4-faker/05-postgresql-pruning-decisions.png) | Kept and rejected paths for the same relation set. |
| [Kept candidate tree](figs/section-4-faker/06-kept-candidate-tree.png) | The scan inputs that feed a surviving Hash Join. |
| [Calcite RelSet graph](figs/section-4-faker/07-calcite-relset-graph.png) | Dependencies between memo groups. |
| [Calcite memo alternatives](figs/section-4-faker/08-calcite-memo-alternatives.png) | The final expression, other alternatives, and recorded duplicates. |
| [Calcite expression tree](figs/section-4-faker/09-calcite-expression-tree.png) | The inputs of a Merge Join alternative over three relations. |
| [Final optimizer summary](figs/section-4-faker/10-final-optimizer-summary.png) | Recorded pruning shares, selected joins, and estimates. |
| [Operators by relation set](figs/section-4-faker/11-operators-by-relation-set.png) | What each plan uses for the same table or group of tables. |
| [Calibration and scope](figs/section-4-faker/12-calibration-and-scope.png) | Where Calcite used PostgreSQL inputs and the limits of the shared model. |
| [Rendered pg_lab hints](figs/section-4-faker/13-exported-pg-lab-hints.png) | The directed join tree and scan and join requests in the [SQL export](figs/section-4-faker/faker-five-table-pg-lab.sql). |
| [Verified pg_lab benchmark](figs/section-4-faker/14-verified-pg-lab-benchmark.png) | Plan checks and measured execution times for the two variants. |
| [Calcite fullscreen view](figs/section-4-faker/15-calcite-fullscreen.png) | Graph controls, same-column arrows, and the full dependency graph. |

## Experiment figures

- [Six archived JOB plan comparisons](figs/section-2-4-archived-job-plans.png)
- [Live Faker and JOB plan comparison](figs/section-2-5-live-plan-comparison.png)
- [Investigation pipeline](figs/section-3-investigation-pipeline.png)
- [Historical debugger screenshot](figs/archive/postgresql-debugger.png) · [Archived UI capture guide](SCREENSHOT_GUIDE.md)
