# Faker relational demo dataset

`simulation/generate_demo.py` creates a deterministic five-table academic dataset with Faker seed `20261118`. Every table has 120–180 rows. PostgreSQL DDL is written to `data/simulation/schema.sql`, insert statements to `data/simulation/seed_data.sql`, and row counts, SQL types, foreign keys, and functional dependencies to `data/simulation/manifest.json`. The generator also loads the rows into an in-memory SQLite database with foreign-key enforcement to validate keys and references.

The functional dependencies are primary key (or declared unique key) to the non-key columns for department, student, instructor, and course. Enrollment has the composite key `(student_id, course_id, term)` determining `enrolled_on` and `grade`. The full list and declared SQL types are in the manifest.

Generate or validate again:

```sh
python3 -m pip install -r requirements.txt
python3 simulation/generate_demo.py
```

Load it into a separate PostgreSQL schema on the JOB server (the seed uses `ON CONFLICT DO NOTHING`; it does not drop tables):

```sh
PGPORT=5434 PGUSER=ayushpatel PGDATABASE=job ./pg-debug-setup.sh start
psql -h localhost -p 5434 -U ayushpatel -d job -v ON_ERROR_STOP=1 -f data/simulation/seed_data.sql
psql -h localhost -p 5434 -U ayushpatel -d job -v ON_ERROR_STOP=1 -c 'ANALYZE adbms_sim.department; ANALYZE adbms_sim.student; ANALYZE adbms_sim.instructor; ANALYZE adbms_sim.course; ANALYZE adbms_sim.enrollment;'
```

The generated dataset was loaded into the separate `adbms_sim` schema in the existing JOB database, then analyzed. PostgreSQL reported exactly 120 department, 150 student, 120 instructor, 140 course, and 180 enrollment rows. PostgreSQL stats and cost settings are saved under `data/simulation/stats/`. The five-way query ran under the PG pruning instrumentation and produced `data/logs/pg_enrollment_path.jsonl` plus `data/plans/pg_enrollment_path.json`.

Calcite can plan the same SQL against the same database and these stats with:

```sh
ADBMS_QUERY_DIR=queries/simulation \
ADBMS_CALCITE_MODEL=src/main/resources/model_simulation.json \
ADBMS_STATS_DIR=data/simulation/stats \
mvn -q exec:java -Dexec.mainClass=org.example.JobCalciteRunner -Dexec.args=enrollment_path
```

This writes `data/logs/calcite_enrollment_path.jsonl` and `data/plans/calcite_enrollment_path.txt`. Both runs use the same PostgreSQL database rows and captured planner estimates for alias sets. `data/stats/` remains the JOB stats snapshot; the simulator's isolated stats are under `data/simulation/stats/`.

## Current shared-model run

The final shared-model traces validated with `analysis/validate_log.py`. PostgreSQL logged 1,575 events; Calcite logged 2,155. All five base scans use the PG counts (120–180 rows). The four join relation sets represented in Calcite generated events—`{e,s}`, `{c,e,s}`, `{c,e,i,s}`, and `{c,d,e,i,s}`—each have 50 rows in both engines' logs. The PG filtered enrollment scan and Calcite's filtered `{e}` candidate are both 50 rows. PostgreSQL EXPLAIN aggregate injection also makes the root estimate match at 50 rows. Calcite had no missing-rowcount fallback. Both chosen plans use `((((e,s),c),i),d)` with hash joins. PG estimated total cost is 25.57; Calcite's PG-scalar cumulative cost is 26.675, 4.32% higher. Filter placement still differs: PG applies `term` at the enrollment scan; Calcite's chosen plan keeps its Calc above the joins. These are current run outputs, not a claim of full formula parity; see [`cost_model.md`](cost_model.md).

`analysis/compare_simulation_estimates.py` reads the PG/Calcite logs and PG EXPLAIN, writing [`data/simulation/estimates_alignment.csv`](../data/simulation/estimates_alignment.csv). It has 19 estimate pairs: 11 represented pairs match exactly (five base scans, one filtered scan candidate, four join sets, aggregate output); eight PostgreSQL join sets have no corresponding Calcite generated node and remain unknown. The CSV does not treat absent nodes as zero or as mismatches.
