package org.example;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.calcite.plan.volcano.RelSubset;
import org.apache.calcite.rel.RelNode;
import org.apache.calcite.plan.hep.HepRelVertex;
import org.apache.calcite.rel.core.Aggregate;
import org.apache.calcite.rel.core.Calc;
import org.apache.calcite.rel.core.Filter;
import org.apache.calcite.rel.core.Join;
import org.apache.calcite.rel.core.TableScan;
import org.apache.calcite.rel.metadata.BuiltInMetadata;
import org.apache.calcite.rel.metadata.RelMdRowCount;
import org.apache.calcite.rel.metadata.RelMetadataProvider;
import org.apache.calcite.rel.metadata.ReflectiveRelMetadataProvider;
import org.apache.calcite.rel.metadata.RelMetadataQuery;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.function.Consumer;
import java.util.concurrent.atomic.AtomicBoolean;

/** Supplies PostgreSQL row estimates by alias set; absent entries fall through to Calcite. */
final class PgEstimateMetadataProvider {
    private PgEstimateMetadataProvider() {}

    static RelMetadataProvider create(String query, Map<String, String> aliases,
                                      Consumer<RelNode> fallbackLogger) throws IOException {
        Map<String, Double> estimates = load(query);
        Handler handler = new Handler(estimates, aliases, fallbackLogger);
        return ReflectiveRelMetadataProvider.reflectiveSource(handler, BuiltInMetadata.RowCount.Handler.class);
    }

    private static Map<String, Double> load(String query) throws IOException {
        ObjectMapper mapper = new ObjectMapper();
        Map<String, Map<Double, Integer>> candidates = new HashMap<>();
        Path file = Path.of(System.getenv().getOrDefault("ADBMS_LIVE_PG_LOG",
                Path.of("data/logs", "pg_" + query + ".jsonl").toString()));
        for (String line : Files.readAllLines(file)) {
            JsonNode row = mapper.readTree(line);
            String event = row.path("event").asText();
            if (!(event.equals("generated") || event.equals("retained") || event.equals("chosen"))) continue;
            String set = canonicalSet(row.path("set").asText());
            double rows = row.path("rows").asDouble(Double.NaN);
            if (!Double.isFinite(rows)) continue;
            int level = row.path("level").asInt();
            if (level == 1) {
                double base = row.path("extra").path("base_rows").asDouble(Double.NaN);
                if (Double.isFinite(base)) add(candidates, "base:" + set, base);
                if (Double.isFinite(base) && rows >= 0 && rows < base)
                    add(candidates, "filtered:" + set, rows);
            } else {
                add(candidates, "join:" + set, rows);
            }
        }
        Map<String, Double> result = new HashMap<>();
        candidates.forEach((key, frequencies) -> result.put(key, frequencies.entrySet().stream()
                .max(Map.Entry.<Double, Integer>comparingByValue().thenComparing(Map.Entry::getKey))
                .orElseThrow().getKey()));
        // Chosen-plan EXPLAIN rows disambiguate the same relation set when PG applies
        // clauses at different levels for alternative paths. Keep standalone filter
        // estimates from SeqScan path logs; EXPLAIN scans may be parameterized.
        Path explain = Path.of(System.getenv().getOrDefault("ADBMS_LIVE_PG_PLAN",
                Path.of("data/plans", "pg_" + query + ".json").toString()));
        if (Files.exists(explain)) collectExplainJoins(mapper.readTree(explain.toFile()), result);
        return result;
    }

    private static void add(Map<String, Map<Double, Integer>> candidates, String key, double rows) {
        candidates.computeIfAbsent(key, ignored -> new HashMap<>()).merge(rows, 1, Integer::sum);
    }

    private static void collectExplainJoins(JsonNode explain, Map<String, Double> estimates) {
        JsonNode root = explain.isArray() ? explain.path(0).path("Plan") : explain.path("Plan");
        collectExplainJoinsNode(root, estimates);
    }

    private static Set<String> collectExplainJoinsNode(JsonNode node, Map<String, Double> estimates) {
        if (node == null || node.isMissingNode()) return Collections.emptySet();
        Set<String> aliases = new TreeSet<>();
        JsonNode children = node.path("Plans");
        if (children.isArray()) {
            for (JsonNode child : children) aliases.addAll(collectExplainJoinsNode(child, estimates));
        }
        String nodeType = node.path("Node Type").asText();
        if (node.hasNonNull("Alias") && (nodeType.contains("Scan") || nodeType.contains("Index"))) {
            String alias = node.path("Alias").asText().toLowerCase(Locale.ROOT);
            aliases.add(alias);
        }
        boolean join = node.hasNonNull("Join Type") || nodeType.contains("Join");
        if (join && aliases.size() > 1 && node.hasNonNull("Plan Rows")) {
            String set = "{" + String.join(",", aliases) + "}";
            estimates.put("join:" + set, node.path("Plan Rows").asDouble());
        }
        if (nodeType.contains("Aggregate") && !aliases.isEmpty() && node.hasNonNull("Plan Rows")) {
            String set = "{" + String.join(",", aliases) + "}";
            estimates.put("aggregate:" + set, node.path("Plan Rows").asDouble());
        }
        return aliases;
    }

    private static String canonicalSet(String braceSet) {
        String body = braceSet.replace("{", "").replace("}", "").trim();
        if (body.isEmpty()) return "{}";
        List<String> names = new ArrayList<>(Arrays.asList(body.split(",")));
        names.replaceAll(s -> s.trim().toLowerCase(Locale.ROOT));
        Collections.sort(names);
        return "{" + String.join(",", names) + "}";
    }

    private static final class Handler extends RelMdRowCount {
        private final Map<String, Double> values;
        private final Map<String, String> aliases;
        private final Consumer<RelNode> fallbackLogger;
        private final AtomicBoolean debugPrinted = new AtomicBoolean();

        Handler(Map<String, Double> values, Map<String, String> aliases, Consumer<RelNode> fallbackLogger) {
            this.values = values;
            this.aliases = aliases;
            this.fallbackLogger = fallbackLogger;
        }

        private Double estimate(RelNode rel) {
            RelNode actual = unwrap(rel);
            if (actual == null) return null;
            Set<String> names = new TreeSet<>();
            collect(actual, names, Collections.newSetFromMap(new IdentityHashMap<>()));
            String set = "{" + String.join(",", names) + "}";
            String kind = actual instanceof Aggregate ? "aggregate" :
                    actual instanceof TableScan ? "base" :
                    (actual instanceof Filter || actual instanceof Calc) && names.size() == 1 ? "filtered" :
                    (actual instanceof Join || names.size() > 1) ? "join" : null;
            Double estimate = kind == null ? null : values.get(kind + ":" + set);
            if (estimate == null) {
                if (kind != null) fallbackLogger.accept(rel);
                return null;
            }
            if (debugPrinted.compareAndSet(false, true)) {
                System.err.println("PG_ROWCOUNT_PROVIDER_CALLED kind=" + kind + " set=" + set + " rows=" + estimate);
            }
            return estimate;
        }

        private static RelNode unwrap(RelNode rel) {
            Set<RelNode> seen = Collections.newSetFromMap(new IdentityHashMap<>());
            RelNode current = rel;
            while (current != null && seen.add(current)) {
                if (current instanceof RelSubset subset) {
                    current = Optional.ofNullable(subset.getBest()).orElse(subset.getOriginal());
                } else if (current instanceof HepRelVertex vertex) {
                    current = vertex.getCurrentRel();
                } else {
                    return current;
                }
            }
            return current;
        }

        @Override public Double getRowCount(RelNode rel, RelMetadataQuery mq) {
            Double value = estimate(rel);
            return value != null ? value : super.getRowCount(rel, mq);
        }
        @Override public Double getRowCount(Aggregate rel, RelMetadataQuery mq) {
            Double value = estimate(rel);
            return value != null ? value : super.getRowCount(rel, mq);
        }
        @Override public Double getRowCount(TableScan rel, RelMetadataQuery mq) {
            Double value = estimate(rel);
            return value != null ? value : super.getRowCount(rel, mq);
        }
        @Override public Double getRowCount(Filter rel, RelMetadataQuery mq) {
            Double value = estimate(rel);
            return value != null ? value : super.getRowCount(rel, mq);
        }
        @Override public Double getRowCount(Calc rel, RelMetadataQuery mq) {
            Double value = estimate(rel);
            return value != null ? value : super.getRowCount(rel, mq);
        }
        @Override public Double getRowCount(Join rel, RelMetadataQuery mq) {
            Double value = estimate(rel);
            return value != null ? value : super.getRowCount(rel, mq);
        }
        @Override public Double getRowCount(RelSubset rel, RelMetadataQuery mq) {
            Double value = estimate(rel);
            return value != null ? value : super.getRowCount(rel, mq);
        }

        private void collect(RelNode rel, Set<String> names, Set<RelNode> seen) {
            if (rel == null || !seen.add(rel)) return;
            if (rel instanceof RelSubset subset) {
                collect(Optional.ofNullable(subset.getBest()).orElse(subset.getOriginal()), names, seen);
                return;
            }
            if (rel instanceof HepRelVertex vertex) {
                collect(vertex.getCurrentRel(), names, seen);
                return;
            }
            if (rel instanceof TableScan scan) {
                List<String> qn = scan.getTable().getQualifiedName();
                String table = qn.get(qn.size() - 1).toLowerCase(Locale.ROOT);
                names.add(aliases.getOrDefault(table, table));
            }
            for (RelNode input : rel.getInputs()) collect(input, names, seen);
        }
    }
}
