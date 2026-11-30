# ADBMS Project: PostgreSQL (System-R) vs Apache Calcite (Volcano) Search-Space Pruning

> Historical setup and debugging guide. For the current application, see [Run Optimizer Studio locally](../getting-started.md).

The project compares PostgreSQL's dynamic-programming join search with Calcite Volcano using structured JSONL optimizer logs. The eight-view presentation and analysis pipeline discover completed query artifacts instead of assuming only `1a`/`2a`/`3a`. The additional reproducible demo sample is `3b`, `5b`, and `6f`; see [the demo results and presentation guide](../../report/DEMO_RUN.md). The original Phase 1 report remains scoped to `1a`/`2a`/`3a` and its source CSVs are preserved under `data/results/baseline_phase1/`.

Each of the six JOB SQL files uses explicit `JOIN ... ON` syntax, with filters in `WHERE`. The JOB PostgreSQL database is `job` on localhost port 5434. Shared log format and validation are in [docs/log_schema.md](../../docs/log_schema.md) and [analysis/validate_log.py](../../analysis/validate_log.py). Query discovery and reproducible run commands are documented in [brain/05_RUNBOOK.md](../../brain/05_RUNBOOK.md). Calcite's row-count provider injects PostgreSQL estimates for matched scan/filter/join-set keys; this is calibration, not a PostgreSQL selectivity implementation.

## 🔬 Research Objectives

1. **Extract Statistics & Cost Parameters**: Bridge PostgreSQL's table catalog statistics (`pg_class`, `pg_stats`) and cost parameters (`seq_page_cost`, `random_page_cost`, `cpu_tuple_cost`) into Calcite's metadata provider (`RelMdRowCount`, cost models) so both optimizers evaluate queries with the same cost foundations.
2. **Trace Plan Generation on JOB Queries**: Execute Join Order Benchmark (JOB / IMDB schema) queries on both engines and compare join order trees and operator selections.
3. **Physical Plan Enforcement via `pg_lab`**: Force Calcite's generated physical plan onto PostgreSQL for actual execution using `pg_lab`, measuring estimated costs versus actual runtime.
4. **Candidate Plan Counting & Pruning Analysis**: Instrument both engines to record the number of candidate plans generated versus retained, explaining which engine prunes more effectively and why.

---

## 🛠️ Environment Setup

### Prerequisites
- macOS Apple Silicon (arm64) or Linux
- Docker Desktop (for DevContainer)
- Clang / GCC, GNU Make, Bison, Flex, Readline, ICU4C, OpenSSL

### Option 1: Native macOS Debug Build (Fastest)

```bash
# Start the debug server (runs on port 5433 to avoid port conflicts)
./pg-debug-setup.sh start

# Connect to the debug database
./pg-debug-setup.sh connect

# Stop the debug server
./pg-debug-setup.sh stop

# Check status
./pg-debug-setup.sh status
```

### Option 2: VS Code DevContainer (Linux Ubuntu 22.04)

1. Open this directory in VS Code.
2. Press `Cmd+Shift+P` (or `Ctrl+Shift+P` on Linux/Windows).
3. Select **Dev Containers: Reopen in Container**.
4. The container automatically builds PostgreSQL with debug flags (`-O0 -g3 -ggdb -fno-omit-frame-pointer`).

---

## 🐞 Tracing Queries in PostgreSQL

### Key Source Files & Execution Pipeline

| Phase | Key File | Key Function | Purpose |
|---|---|---|---|
| Query Entry | `src/backend/tcop/postgres.c` | `exec_simple_query()` | Top-level SQL command processing |
| Parser & Analyzer | `src/backend/parser/analyze.c` | `parse_analyze()` | Transforms parse tree to semantic `Query` tree |
| Planner Entry | `src/backend/optimizer/plan/planner.c` | `standard_planner()` | Entry point for query optimization |
| Query Optimization | `src/backend/optimizer/plan/planner.c` | `query_planner()` | Top-level optimization loop |
| Path Generation | `src/backend/optimizer/path/allpaths.c` | `make_one_rel()` | Enumerates base relations & join paths |
| **Search Pruning** | `src/backend/optimizer/util/pathnode.c` | `add_path()` | **Cost-dominance pruning (System-R core)** |
| Join Search (DP) | `src/backend/optimizer/path/joinpath.c` | `join_search_one_level()` | Level-by-level join enumeration |
| Cost Modeling | `src/backend/optimizer/path/costsize.c` | `cost_seqscan()`, `cost_index()` | Disk page & CPU cost formulas |
| Executor | `src/backend/executor/execMain.c` | `ExecutorRun()` | Executes plan nodes via Volcano iterator model |

### Debugging with LLDB / GDB

1. Start PostgreSQL: `./pg-debug-setup.sh start`
2. Connect in a terminal: `./pg-debug-setup.sh connect`
3. Get the backend PID:
   ```sql
   SELECT pg_backend_pid();
   ```
4. In VS Code, go to **Run & Debug** → select **Attach to postgres backend (pick PID)** → select the PID.
5. Set breakpoints in `src/backend/tcop/postgres.c` or `src/backend/optimizer/util/pathnode.c` (`add_path`).
6. Run any query in `psql` to trigger the debugger.

---

## 📂 Repository Structure

```
.
├── README.md                      # Project documentation and guide
├── pg-debug-setup.sh              # Management script (start/stop/connect/status)
├── pom.xml                        # Apache Calcite Maven configuration
├── .devcontainer/                 # Docker container environment definition
│   ├── Dockerfile
│   └── devcontainer.json
├── .vscode/                       # Debugging & IntelliSense configurations
│   ├── launch.json
│   ├── c_cpp_properties.json
│   └── settings.json
├── .clangd                        # clangd language server configuration
├── compile_commands.json          # Compilation database for language servers
├── postgres-src/                  # PostgreSQL 16.15 source tree
└── src/                           # Java / Calcite optimizer experiments
```

---

## 📚 References
- P. G. Selinger et al., *Access Path Selection in a Relational Database Management System* (System-R), SIGMOD 1979.
- G. Graefe, *The Volcano Optimizer Generator: Extensibility and Efficient Search*, ICDE 1993.
- V. Leis et al., *How Good Are Query Optimizers, Really?* (JOB benchmark), PVLDB 2015.
- [pg_lab: Optimizer Playground](https://github.com/Optimizer-Playground/pg_lab)
- [Apache Calcite Documentation](https://calcite.apache.org/)
