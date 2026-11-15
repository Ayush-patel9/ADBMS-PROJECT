package org.example;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.calcite.adapter.jdbc.JdbcSchema;
import org.apache.calcite.adapter.jdbc.JdbcTable;
import org.apache.calcite.plan.RelOptTable;
import org.apache.calcite.rel.RelNode;
import org.apache.calcite.rel.type.RelDataType;
import org.apache.calcite.schema.Schema;
import org.apache.calcite.schema.SchemaFactory;
import org.apache.calcite.schema.SchemaPlus;
import org.apache.calcite.schema.Statistic;
import org.apache.calcite.schema.Statistics;
import org.apache.calcite.schema.TranslatableTable;
import org.apache.calcite.schema.impl.AbstractSchema;
import org.apache.calcite.schema.impl.AbstractTable;

import java.io.IOException;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** JDBC schema with PostgreSQL row counts and column statistics attached to tables. */
public final class StatsJdbcSchemaFactory implements SchemaFactory {
    @Override
    public Schema create(SchemaPlus parent, String name, Map<String, Object> operand) {
        try {
            JdbcSchema source = JdbcSchema.create(parent, name + "_source", operand);
            JsonNode document = new ObjectMapper().readTree(Path.of(
                    String.valueOf(operand.getOrDefault("statsFile", "data/stats/pg_stats.json"))).toFile());
            Map<String, JsonNode> tableStats = new LinkedHashMap<>();
            for (JsonNode relation : document.path("relations")) {
                tableStats.put(relation.path("table").asText().toLowerCase(), relation);
            }
            return new StatsSchema(source, tableStats);
        } catch (IOException e) {
            throw new IllegalStateException("could not load PostgreSQL statistics", e);
        }
    }

    private static final class StatsSchema extends AbstractSchema {
        private final JdbcSchema source;
        private final Map<String, JsonNode> stats;

        private StatsSchema(JdbcSchema source, Map<String, JsonNode> stats) {
            this.source = source;
            this.stats = stats;
        }

        @Override protected Map<String, org.apache.calcite.schema.Table> getTableMap() {
            Map<String, org.apache.calcite.schema.Table> tables = new LinkedHashMap<>();
            for (String tableName : source.getTableNames()) {
                JdbcTable table = (JdbcTable) source.getTable(tableName);
                JsonNode tableStats = stats.get(tableName.toLowerCase());
                if (tableStats != null) tables.put(tableName, new StatsTable(table, tableStats));
            }
            return tables;
        }
    }

    private static final class StatsTable extends AbstractTable implements TranslatableTable {
        private final JdbcTable source;
        private final JsonNode stats;

        private StatsTable(JdbcTable source, JsonNode stats) {
            this.source = source;
            this.stats = stats;
        }

        @Override public RelDataType getRowType(org.apache.calcite.rel.type.RelDataTypeFactory typeFactory) {
            return source.getRowType(typeFactory);
        }

        @Override public Statistic getStatistic() {
            return Statistics.of(stats.path("reltuples").asDouble(0.0), List.of());
        }

        @Override public RelNode toRel(RelOptTable.ToRelContext context, RelOptTable relOptTable) {
            return source.toRel(context, relOptTable);
        }

        @Override public <C> C unwrap(Class<C> clazz) {
            if (clazz.isInstance(source)) return clazz.cast(source);
            return super.unwrap(clazz);
        }

        JsonNode columnStats(String name) {
            return stats.path("columns").path(name);
        }
    }
}
