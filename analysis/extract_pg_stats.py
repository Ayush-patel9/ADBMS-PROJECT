#!/usr/bin/env python3
"""Export PostgreSQL relation/column statistics and planner cost settings."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path


QUERY_RELATIONS = {
    "1a": ["company_type", "info_type", "movie_companies", "movie_info_idx", "title"],
    "2a": ["company_name", "keyword", "movie_companies", "movie_keyword", "title"],
    "3a": ["keyword", "movie_info", "movie_keyword", "title"],
}

COST_SETTINGS = [
    "seq_page_cost", "random_page_cost", "cpu_tuple_cost",
    "cpu_index_tuple_cost", "cpu_operator_cost", "effective_cache_size",
    "work_mem", "enable_seqscan", "enable_indexscan", "enable_indexonlyscan",
    "enable_bitmapscan", "enable_nestloop", "enable_hashjoin", "enable_mergejoin",
    "join_collapse_limit", "from_collapse_limit", "geqo_threshold", "geqo",
]


def psql_json(args: argparse.Namespace, sql: str) -> object:
    command = [args.psql, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"]
    if args.host:
        command += ["-h", args.host]
    if args.port:
        command += ["-p", str(args.port)]
    if args.user:
        command += ["-U", args.user]
    command += ["-d", args.database, "-c", sql]
    env = os.environ.copy()
    result = subprocess.run(command, check=True, text=True, capture_output=True, env=env)
    return json.loads(result.stdout)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default=os.environ.get("PGHOST", "localhost"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PGPORT", "5433")))
    parser.add_argument("--user", default=os.environ.get("PGUSER"))
    parser.add_argument("--database", default=os.environ.get("PGDATABASE", "job"))
    parser.add_argument("--schema", default="public")
    parser.add_argument("--output-dir", type=Path, default=Path("data/stats"))
    parser.add_argument("--psql", default="psql")
    args = parser.parse_args()

    relations = sorted({name for names in QUERY_RELATIONS.values() for name in names})
    relation_sql = ", ".join("'" + name.replace("'", "''") + "'" for name in relations)
    schema_literal = "'" + args.schema.replace("'", "''") + "'"
    stats_sql = f"""
      SELECT jsonb_pretty(jsonb_build_object(
        'database', current_database(),
        'schema', {schema_literal},
        'captured_at', clock_timestamp(),
        'queries', '{json.dumps(QUERY_RELATIONS)}'::jsonb,
        'relations', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'table', c.relname,
            'reltuples', c.reltuples,
            'relpages', c.relpages,
            'columns', COALESCE((
              SELECT jsonb_object_agg(s.attname, jsonb_build_object(
                'n_distinct', s.n_distinct,
                'null_frac', s.null_frac,
                'most_common_vals', s.most_common_vals::text,
                'most_common_freqs', s.most_common_freqs,
                'histogram_bounds', s.histogram_bounds::text,
                'correlation', s.correlation
              ))
              FROM pg_stats s
              WHERE s.schemaname = n.nspname AND s.tablename = c.relname
            ), '{{}}'::jsonb)
          ) ORDER BY c.relname)
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = {schema_literal}
            AND c.relkind IN ('r', 'm')
            AND c.relname = ANY (ARRAY[{relation_sql}]::text[])
        ), '[]'::jsonb)
      ));
    """
    setting_names = ", ".join("'" + name + "'" for name in COST_SETTINGS)
    settings_sql = f"""
      SELECT jsonb_pretty(jsonb_build_object(
        'database', current_database(),
        'captured_at', clock_timestamp(),
        'parameters', (SELECT jsonb_object_agg(name, setting ORDER BY name)
                       FROM pg_settings WHERE name = ANY (ARRAY[{setting_names}]::text[]))
      ));
    """
    stats = psql_json(args, stats_sql)
    settings = psql_json(args, settings_sql)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / "pg_stats.json").write_text(json.dumps(stats, indent=2) + "\n")
    (args.output_dir / "pg_cost_params.json").write_text(json.dumps(settings, indent=2) + "\n")
    print(f"wrote {args.output_dir / 'pg_stats.json'} ({len(stats['relations'])} relations)")
    print(f"wrote {args.output_dir / 'pg_cost_params.json'} ({len(settings['parameters'])} settings)")


if __name__ == "__main__":
    main()
