#!/usr/bin/env python3
"""Validate JSONL optimizer logs against docs/log_schema.md's shared record."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path


FIELDS = {
    "engine", "query", "seq", "event", "level", "set", "op", "join_order",
    "cost", "startup_cost", "rows", "reason", "dominated_by", "extra",
}
EVENTS = {"generated", "retained", "pruned", "rule_fired", "chosen"}
REASONS = {
    "dominated_by_cheaper", "dominated_by_pathkeys", "precheck_reject",
    "duplicate", "cost_bound", "not_pruned",
}
NUMERIC = {"cost", "startup_cost", "rows"}


def reject_constant(value: str):
    raise ValueError(f"non-standard JSON number {value}")


def validate_record(record: object, line_number: int) -> list[str]:
    prefix = f"line {line_number}"
    if not isinstance(record, dict):
        return [f"{prefix}: expected a JSON object"]
    errors: list[str] = []
    missing, extra = FIELDS - record.keys(), record.keys() - FIELDS
    if missing:
        errors.append(f"{prefix}: missing fields: {', '.join(sorted(missing))}")
    if extra:
        errors.append(f"{prefix}: unexpected top-level fields: {', '.join(sorted(extra))}")

    for field in ("engine", "query", "set", "op"):
        if field in record and (not isinstance(record[field], str) or not record[field]):
            errors.append(f"{prefix}: {field} must be a non-empty string")
    if "join_order" in record and not isinstance(record["join_order"], str):
        errors.append(f"{prefix}: join_order must be a string")
    if record.get("engine") not in {"pg", "calcite"}:
        errors.append(f"{prefix}: engine must be 'pg' or 'calcite'")
    for field in ("seq", "level"):
        value = record.get(field)
        if isinstance(value, bool) or not isinstance(value, int):
            errors.append(f"{prefix}: {field} must be an integer")
        elif value < (1 if field == "seq" else 0):
            errors.append(f"{prefix}: {field} is out of range")
    if record.get("event") not in EVENTS:
        errors.append(f"{prefix}: event must be one of {', '.join(sorted(EVENTS))}")
    if record.get("reason") not in REASONS:
        errors.append(f"{prefix}: reason must be one of {', '.join(sorted(REASONS))}")
    for field in NUMERIC:
        value = record.get(field)
        if value is not None and (
            isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value)
        ):
            errors.append(f"{prefix}: {field} must be a finite number or null")
    dominated_by = record.get("dominated_by")
    if dominated_by is not None and (
        isinstance(dominated_by, bool) or not isinstance(dominated_by, (str, int))
    ):
        errors.append(f"{prefix}: dominated_by must be a string, integer, or null")
    if not isinstance(record.get("extra"), dict):
        errors.append(f"{prefix}: extra must be an object")
    return errors


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: python3 analysis/validate_log.py <file.jsonl>", file=sys.stderr)
        return 2
    path = Path(argv[1])
    if not path.is_file():
        print(f"error: file not found: {path}", file=sys.stderr)
        return 2
    errors: list[str] = []
    count = 0
    previous_seq = 0
    identity = None
    with path.open(encoding="utf-8") as stream:
        for count, raw in enumerate(stream, start=1):
            if not raw.strip():
                errors.append(f"line {count}: blank lines are not valid JSONL records")
                continue
            try:
                record = json.loads(raw, parse_constant=reject_constant)
            except (json.JSONDecodeError, ValueError) as exc:
                errors.append(f"line {count}: invalid JSON: {exc}")
                continue
            record_errors = validate_record(record, count)
            errors.extend(record_errors)
            if isinstance(record, dict):
                seq = record.get("seq")
                if isinstance(seq, int) and not isinstance(seq, bool):
                    if seq <= previous_seq:
                        errors.append(f"line {count}: seq must increase within the file")
                    previous_seq = seq
                current_identity = (record.get("engine"), record.get("query"))
                if identity is None:
                    identity = current_identity
                elif current_identity != identity:
                    errors.append(f"line {count}: engine/query must be consistent within the file")
    if errors:
        for error in errors:
            print(error)
        print(f"invalid: {len(errors)} error(s) across {count} line(s)")
        return 1
    print(f"valid: {path} ({count} record(s))")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
