"""Discover local workloads and keep completed Studio runs available for replay."""

from __future__ import annotations

import json
import os
import re
import sqlite3
import zlib
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from typing import Any, Iterator, Literal

from pydantic import BaseModel, Field, model_validator

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
PlannerMode = Literal["bottomup", "topdown"]
JOIN_METHODS = {
    "hash": ("enable_hashjoin", "Hash join"),
    "merge": ("enable_mergejoin", "Merge join"),
    "nestloop": ("enable_nestloop", "Nested loop"),
}


class PlannerSettings(BaseModel):
    calcite_mode: PlannerMode = "bottomup"
    disabled_pg_joins: list[Literal["hash", "merge", "nestloop"]] = Field(default_factory=list)

    @model_validator(mode="after")
    def check_join_methods(self) -> PlannerSettings:
        disabled = set(self.disabled_pg_joins)
        if len(disabled) == len(JOIN_METHODS):
            raise ValueError("Keep at least one PostgreSQL join method enabled.")
        self.disabled_pg_joins = [key for key in JOIN_METHODS if key in disabled]
        return self


def query_fingerprint(query: str) -> str:
    return sha256(query.strip().removesuffix(";").rstrip().encode()).hexdigest()


def replay_paths(stem: str, mode: PlannerMode) -> tuple[Path, Path, Path, Path]:
    suffix = "_topdown" if mode == "topdown" else ""
    return (DATA / "logs" / f"pg_{stem}.jsonl", DATA / "plans" / f"pg_{stem}.json",
            DATA / "logs" / f"calcite_{stem}{suffix}.jsonl",
            DATA / "plans" / f"calcite_{stem}{suffix}.txt")


def examples() -> list[dict[str, Any]]:
    catalog = []
    stems: dict[str, int] = {}
    paths = sorted(ROOT.glob("queries/*/*.sql"))
    for path in paths:
        stems[path.stem] = stems.get(path.stem, 0) + 1
    for path in paths:
        if not all(re.fullmatch(r"[a-zA-Z0-9_-]+", part) for part in (path.parent.name, path.stem)):
            continue
        statement = path.read_text()
        if statement.lstrip().startswith("/*=pg_lab=") or path.stem.endswith(("_forced", "_pglab")):
            continue
        group = path.parent.name
        modes = [mode for mode in ("bottomup", "topdown")
                 if stems[path.stem] == 1 and all(item.is_file() for item in replay_paths(path.stem, mode))]
        catalog.append({"id": f"{group}/{path.stem}", "label": path.stem.replace("_", " ").capitalize(),
                        "workload": group, "sql": statement, "replay_modes": modes})
    return catalog


def trace_records(path: Path) -> Iterator[dict[str, Any]]:
    with path.open() as source:
        for line in source:
            if line.strip():
                yield json.loads(line)


def live_data_root() -> Path:
    return Path(os.environ.get("ADBMS_DATA_DIR", DATA)).expanduser().resolve()


def saved_runs_connection() -> sqlite3.Connection:
    directory = live_data_root() / "studio"
    directory.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(directory / "runs.sqlite3")
    try:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS runs (
                id TEXT PRIMARY KEY, created_at TEXT NOT NULL, metadata TEXT NOT NULL, payload BLOB NOT NULL
            )
        """)
    except Exception:
        connection.close()
        raise
    return connection


def live_metadata(query: str, run_id: str, settings: PlannerSettings, schema: str) -> dict[str, Any]:
    fingerprint = query_fingerprint(query)
    example = next((item for item in examples() if query_fingerprint(item["sql"]) == fingerprint), None)
    return {
        "run_id": run_id, "source": "live", "created_at": datetime.now(timezone.utc).isoformat(),
        "label": example["label"] if example else "Custom SQL", "workload": example["workload"] if example else None,
        "query_fingerprint": fingerprint, "settings": settings.model_dump(), "schema": schema,
    }


def save_run(result: dict[str, Any]) -> None:
    metadata = result["metadata"]
    payload = zlib.compress(json.dumps(result, separators=(",", ":"), allow_nan=False).encode())
    with closing(saved_runs_connection()) as connection, connection:
        connection.execute("INSERT INTO runs (id, created_at, metadata, payload) VALUES (?, ?, ?, ?)",
                           (metadata["run_id"], metadata["created_at"], json.dumps(metadata), payload))


def list_runs() -> list[dict[str, Any]]:
    with closing(saved_runs_connection()) as connection:
        rows = connection.execute("SELECT metadata FROM runs ORDER BY created_at DESC LIMIT 100").fetchall()
    return [json.loads(row[0]) for row in rows]


def get_run(run_id: str) -> dict[str, Any] | None:
    with closing(saved_runs_connection()) as connection:
        row = connection.execute("SELECT payload FROM runs WHERE id = ?", (run_id,)).fetchone()
    return json.loads(zlib.decompress(row[0])) if row else None
