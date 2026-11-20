#!/usr/bin/env python3
"""Generate a deterministic small relational dataset for optimizer demos."""

from __future__ import annotations

import argparse
import json
import random
import sqlite3
from datetime import date, timedelta
from pathlib import Path

import faker
from faker import Faker

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "simulation"
SEED = 20261118

DDL = """CREATE SCHEMA IF NOT EXISTS adbms_sim;
CREATE TABLE IF NOT EXISTS adbms_sim.department (
  department_id INTEGER PRIMARY KEY,
  department_code VARCHAR(8) NOT NULL UNIQUE,
  department_name VARCHAR(80) NOT NULL,
  campus VARCHAR(40) NOT NULL
);
CREATE TABLE IF NOT EXISTS adbms_sim.student (
  student_id INTEGER PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  birth_date DATE NOT NULL,
  city VARCHAR(80) NOT NULL
);
CREATE TABLE IF NOT EXISTS adbms_sim.instructor (
  instructor_id INTEGER PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES adbms_sim.department(department_id),
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  hired_on DATE NOT NULL
);
CREATE TABLE IF NOT EXISTS adbms_sim.course (
  course_id INTEGER PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES adbms_sim.department(department_id),
  instructor_id INTEGER NOT NULL REFERENCES adbms_sim.instructor(instructor_id),
  course_code VARCHAR(12) NOT NULL UNIQUE,
  title VARCHAR(120) NOT NULL,
  credits SMALLINT NOT NULL CHECK (credits BETWEEN 1 AND 6)
);
CREATE TABLE IF NOT EXISTS adbms_sim.enrollment (
  student_id INTEGER NOT NULL REFERENCES adbms_sim.student(student_id),
  course_id INTEGER NOT NULL REFERENCES adbms_sim.course(course_id),
  term CHAR(6) NOT NULL,
  enrolled_on DATE NOT NULL,
  grade NUMERIC(4,1),
  PRIMARY KEY (student_id, course_id, term)
);
"""

TABLE_SPECS = {
    "department": {"rows": 120, "columns": {"department_id": "INTEGER PK", "department_code": "VARCHAR(8) UNIQUE", "department_name": "VARCHAR(80)", "campus": "VARCHAR(40)"}, "fds": ["department_id -> department_code, department_name, campus", "department_code -> department_id, department_name, campus"]},
    "student": {"rows": 150, "columns": {"student_id": "INTEGER PK", "full_name": "VARCHAR(100)", "email": "VARCHAR(160) UNIQUE", "birth_date": "DATE", "city": "VARCHAR(80)"}, "fds": ["student_id -> full_name, email, birth_date, city", "email -> student_id, full_name, birth_date, city"]},
    "instructor": {"rows": 120, "columns": {"instructor_id": "INTEGER PK", "department_id": "INTEGER FK department.department_id", "full_name": "VARCHAR(100)", "email": "VARCHAR(160) UNIQUE", "hired_on": "DATE"}, "fds": ["instructor_id -> department_id, full_name, email, hired_on", "email -> instructor_id, department_id, full_name, hired_on"]},
    "course": {"rows": 140, "columns": {"course_id": "INTEGER PK", "department_id": "INTEGER FK department.department_id", "instructor_id": "INTEGER FK instructor.instructor_id", "course_code": "VARCHAR(12) UNIQUE", "title": "VARCHAR(120)", "credits": "SMALLINT"}, "fds": ["course_id -> department_id, instructor_id, course_code, title, credits", "course_code -> course_id, department_id, instructor_id, title, credits"]},
    "enrollment": {"rows": 180, "columns": {"student_id": "INTEGER FK student.student_id", "course_id": "INTEGER FK course.course_id", "term": "CHAR(6)", "enrolled_on": "DATE", "grade": "NUMERIC(4,1)"}, "fds": ["(student_id, course_id, term) -> enrolled_on, grade"]},
}


def create_rows() -> dict[str, list[tuple]]:
    fake = Faker("en_US")
    fake.seed_instance(SEED)
    rng = random.Random(SEED)
    today = date(2026, 11, 18)
    depts = [(i, f"D{i:03}", fake.unique.bs().title()[:80], fake.city()) for i in range(1, 121)]
    students = [(i, fake.name(), f"student{i}@example.edu", today - timedelta(days=rng.randint(18 * 365, 35 * 365)), fake.city()) for i in range(1, 151)]
    instructors = [(i, rng.randint(1, 120), fake.name(), f"instructor{i}@example.edu", today - timedelta(days=rng.randint(365, 25 * 365))) for i in range(1, 121)]
    courses = [(i, rng.randint(1, 120), rng.randint(1, 120), f"CS{i:04}", fake.catch_phrase()[:120], rng.randint(1, 6)) for i in range(1, 141)]
    pairs: set[tuple[int, int, str]] = set()
    enrollments = []
    terms = ("2025FA", "2026SP", "2026FA")
    while len(enrollments) < 180:
        student_id, course_id, term = rng.randint(1, 150), rng.randint(1, 140), rng.choice(terms)
        key = (student_id, course_id, term)
        if key in pairs:
            continue
        pairs.add(key)
        enrollments.append((student_id, course_id, term, today - timedelta(days=rng.randint(1, 500)), rng.choice([None, 65.0, 72.5, 80.0, 87.5, 95.0])))
    return {"department": depts, "student": students, "instructor": instructors, "course": courses, "enrollment": enrollments}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=OUT)
    args = parser.parse_args()
    output = args.output
    output.mkdir(parents=True, exist_ok=True)
    rows = create_rows()

    # Validate key uniqueness and all foreign keys against an in-memory relational DB.
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys=ON")
    sqlite_ddl = DDL.replace("CREATE SCHEMA IF NOT EXISTS adbms_sim;", "").replace("adbms_sim.", "")
    db.executescript(sqlite_ddl)
    inserts = {
        "department": "INSERT INTO department VALUES (?,?,?,?)",
        "student": "INSERT INTO student VALUES (?,?,?,?,?)",
        "instructor": "INSERT INTO instructor VALUES (?,?,?,?,?)",
        "course": "INSERT INTO course VALUES (?,?,?,?,?,?)",
        "enrollment": "INSERT INTO enrollment VALUES (?,?,?,?,?)",
    }
    for table in ("department", "student", "instructor", "course", "enrollment"):
        sqlite_rows = [tuple(value.isoformat() if isinstance(value, date) else value for value in row)
                       for row in rows[table]]
        db.executemany(inserts[table], sqlite_rows)
    counts = {table: db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] for table in rows}

    columns = {"department": ["department_id", "department_code", "department_name", "campus"],
               "student": ["student_id", "full_name", "email", "birth_date", "city"],
               "instructor": ["instructor_id", "department_id", "full_name", "email", "hired_on"],
               "course": ["course_id", "department_id", "instructor_id", "course_code", "title", "credits"],
               "enrollment": ["student_id", "course_id", "term", "enrolled_on", "grade"]}
    sql_lines = ["-- Deterministic Faker demo seed; generated by simulation/generate_demo.py", "BEGIN;", DDL]
    for table, table_rows in rows.items():
        cols = ", ".join(columns[table])
        for row in table_rows:
            values = ", ".join("NULL" if value is None else ("'" + value.isoformat() + "'" if isinstance(value, date) else "'" + str(value).replace("'", "''") + "'" if isinstance(value, str) else str(value)) for value in row)
            sql_lines.append(f"INSERT INTO adbms_sim.{table} ({cols}) VALUES ({values}) ON CONFLICT DO NOTHING;")
    sql_lines += ["COMMIT;", ""]
    (output / "schema.sql").write_text(DDL)
    (output / "seed_data.sql").write_text("\n".join(sql_lines))
    manifest = {"generator": "Faker", "faker_version": faker.VERSION, "seed": SEED, "database_schema": "adbms_sim", "validated_with": "SQLite in-memory foreign-key enforcement", "row_counts": counts, "tables": TABLE_SPECS, "relationships": ["instructor.department_id -> department.department_id", "course.department_id -> department.department_id", "course.instructor_id -> instructor.instructor_id", "enrollment.student_id -> student.student_id", "enrollment.course_id -> course.course_id"]}
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print("Generated Faker simulation dataset")
    print("seed:", SEED)
    print("rows:", json.dumps(counts, sort_keys=True))
    print("all primary/unique constraints and foreign keys: passed")
    print("files:", output / "schema.sql", output / "seed_data.sql", output / "manifest.json")


if __name__ == "__main__":
    main()
