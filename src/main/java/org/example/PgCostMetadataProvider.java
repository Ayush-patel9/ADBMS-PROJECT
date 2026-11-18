package org.example;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.calcite.plan.RelOptCost;
import org.apache.calcite.rel.RelNode;
import org.apache.calcite.rel.core.Calc;
import org.apache.calcite.rel.core.Filter;
import org.apache.calcite.rel.core.Join;
import org.apache.calcite.rel.core.Project;
import org.apache.calcite.rel.core.Sort;
import org.apache.calcite.rel.core.TableScan;
import org.apache.calcite.rel.metadata.BuiltInMetadata;
import org.apache.calcite.rel.metadata.MetadataHandler;
import org.apache.calcite.rel.metadata.RelMetadataProvider;
import org.apache.calcite.rel.metadata.RelMetadataQuery;
import org.apache.calcite.rel.metadata.ReflectiveRelMetadataProvider;

import java.io.IOException;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** PostgreSQL cost-GUC scalar model for Calcite's non-cumulative operator costs.
 *
 * <p>This is an explicit Phase-2 approximation: it shares PG's scalar cost units and
 * constants, but cannot reproduce every PostgreSQL Path-specific detail (index
 * correlation, parameterized paths, visibility maps, hash batches, etc.).</p>
 */
final class PgCostMetadataProvider {
    private PgCostMetadataProvider() {}

    static RelMetadataProvider create() throws IOException {
        ObjectMapper mapper = new ObjectMapper();
        Path statsDir = Path.of(System.getenv().getOrDefault("ADBMS_STATS_DIR", "data/stats"));
        JsonNode statsDoc = mapper.readTree(statsDir.resolve("pg_stats.json").toFile());
        Map<String, TableStats> tables = new HashMap<>();
        for (JsonNode relation : statsDoc.path("relations")) {
            tables.put(relation.path("table").asText().toLowerCase(Locale.ROOT),
                    new TableStats(relation.path("reltuples").asDouble(0), relation.path("relpages").asDouble(0)));
        }
        JsonNode params = mapper.readTree(statsDir.resolve("pg_cost_params.json").toFile()).path("parameters");
        PgCostHandler handler = new PgCostHandler(tables,
                params.path("seq_page_cost").asDouble(1),
                params.path("cpu_tuple_cost").asDouble(0.01),
                params.path("cpu_operator_cost").asDouble(0.0025));
        return ReflectiveRelMetadataProvider.reflectiveSource(handler,
                BuiltInMetadata.NonCumulativeCost.Handler.class);
    }

    private record TableStats(double rows, double pages) {}

    private static final class PgCostHandler implements BuiltInMetadata.NonCumulativeCost.Handler {
        private final Map<String, TableStats> tables;
        private final double seqPageCost;
        private final double cpuTupleCost;
        private final double cpuOperatorCost;

        private PgCostHandler(Map<String, TableStats> tables, double seqPageCost,
                              double cpuTupleCost, double cpuOperatorCost) {
            this.tables = tables;
            this.seqPageCost = seqPageCost;
            this.cpuTupleCost = cpuTupleCost;
            this.cpuOperatorCost = cpuOperatorCost;
        }

        @Override public org.apache.calcite.rel.metadata.MetadataDef<BuiltInMetadata.NonCumulativeCost> getDef() {
            return BuiltInMetadata.NonCumulativeCost.DEF;
        }

        @Override public RelOptCost getNonCumulativeCost(RelNode rel, RelMetadataQuery mq) {
            double rows = value(mq.getRowCount(rel));
            double cost = 0;
            if (rel instanceof TableScan scan) {
                var names = scan.getTable().getQualifiedName();
                TableStats stats = tables.get(names.get(names.size() - 1).toLowerCase(Locale.ROOT));
                if (stats == null) {
                    throw new IllegalStateException("PostgreSQL table stats missing for " + names);
                }
                cost = stats.pages * seqPageCost + stats.rows * cpuTupleCost;
            } else if (rel instanceof Join join) {
                double left = value(mq.getRowCount(join.getLeft()));
                double right = value(mq.getRowCount(join.getRight()));
                double pairs = left * right;
                String kind = rel.getRelTypeName().toLowerCase(Locale.ROOT);
                if (kind.contains("hashjoin")) {
                    // PG hash join: build inner, probe outer, evaluate hash/join quals.
                    cost = right * (cpuTupleCost + cpuOperatorCost)
                            + left * cpuOperatorCost + rows * cpuTupleCost;
                } else if (kind.contains("mergejoin")) {
                    // Assumes inputs are already ordered. Explicit sort costs are handled
                    // by Sort nodes in the relational tree.
                    cost = (left + right) * cpuOperatorCost + rows * cpuTupleCost;
                } else {
                    // Nested loop / logical join fallback: compare candidate pairs.
                    cost = pairs * cpuOperatorCost + rows * cpuTupleCost;
                }
            } else if (rel instanceof Filter filter) {
                cost = value(mq.getRowCount(filter.getInput())) * cpuOperatorCost;
            } else if (rel instanceof Calc calc) {
                cost = value(mq.getRowCount(calc.getInput())) * cpuOperatorCost;
            } else if (rel instanceof Project) {
                cost = rows * cpuTupleCost;
            } else if (rel instanceof Sort sort) {
                double input = value(mq.getRowCount(sort.getInput()));
                cost = input * Math.max(1, Math.log(Math.max(2, input)) / Math.log(2)) * cpuOperatorCost;
            }
            // Store the single PostgreSQL scalar in the CPU component. With IO=0 and
            // rows=0, Volcano compares one additive scalar instead of a 3-D heuristic.
            return rel.getCluster().getPlanner().getCostFactory().makeCost(0, cost, 0);
        }

        private static double value(Double number) {
            return number == null || !Double.isFinite(number) ? 0 : Math.max(0, number);
        }
    }
}
