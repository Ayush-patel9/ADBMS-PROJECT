"""Connection and capture defaults for the live Studio service."""

from __future__ import annotations

import os
from getpass import getuser
from urllib.parse import quote

EVENT_LIMIT = int(os.environ.get("ADBMS_EVENT_LIMIT", "20000"))
TIMEOUT_MS = int(os.environ.get("ADBMS_TIMEOUT_MS", "30000"))


def connection_kwargs() -> dict:
    kwargs = {
        "host": os.environ.get("PGHOST", "localhost"),
        "port": int(os.environ.get("PGPORT", "5434")),
        "user": os.environ.get("PGUSER", getuser()),
        "dbname": os.environ.get("PGDATABASE", "job"),
        "connect_timeout": 3,
    }
    if "PGPASSWORD" in os.environ:
        kwargs["password"] = os.environ["PGPASSWORD"]
    return kwargs


def calcite_model(schema, stats_file, connection):
    host = connection["host"]
    authority = f"[{host}]" if ":" in host and not host.startswith("[") else host
    database = quote(connection["dbname"], safe="")
    return {
        "version": "1.0", "defaultSchema": schema,
        "schemas": [{"name": schema, "type": "custom", "factory": "org.example.StatsJdbcSchemaFactory",
                     "operand": {"jdbcDriver": "org.postgresql.Driver",
                                 "jdbcUrl": f"jdbc:postgresql://{authority}:{connection['port']}/{database}",
                                 "jdbcUser": connection["user"],
                                 "jdbcPassword": connection.get("password", ""),
                                 "jdbcSchema": schema, "statsFile": str(stats_file)}}],
    }
