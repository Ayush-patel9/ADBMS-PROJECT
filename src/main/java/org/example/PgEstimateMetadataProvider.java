package org.example;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.calcite.plan.volcano.RelSubset;
import org.apache.calcite.rel.RelNode;
import org.apache.calcite.rel.core.Calc;
import org.apache.calcite.rel.core.Filter;
import org.apache.calcite.rel.core.Join;
import org.apache.calcite.rel.core.TableScan;
import org.apache.calcite.rel.metadata.BuiltInMetadata;
import org.apache.calcite.rel.metadata.MetadataDef;
import org.apache.calcite.rel.metadata.MetadataHandler;
import org.apache.calcite.rel.metadata.RelMetadataProvider;
import org.apache.calcite.rel.metadata.ReflectiveRelMetadataProvider;
import org.apache.calcite.rel.metadata.RelMetadataQuery;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.function.Consumer;

/** Supplies PostgreSQL row estimates by alias set; absent entries fall through to Calcite. */
final class PgEstimateMetadataProvider {
    private PgEstimateMetadataProvider() {}

    static RelMetadataProvider create(String query, Map<String, String> aliases,
                                      Consumer<RelNode> fallbackLogger) throws IOException {
        Map<String, Double> estimates = load(query);
        Handler handler = new Handler(estimates, aliases, fallbackLogger);
        return ReflectiveRelMetadataProvider.reflectiveSource(handler, Handler.class);
    }

    private static Map<String, Double> load(String query) throws IOException {
        ObjectMapper mapper = new ObjectMapper();
        Map<String, List<Double>> candidates = new HashMap<>();
        Path file = Path.of("data/logs", "pg_" + query + ".jsonl");
        for (String line : Files.readAllLines(file)) {
            JsonNode row = mapper.readTree(line);
            String event = row.path("event").asText();
            if (!(event.equals("generated") || event.equals("retained") || event.equals("chosen"))) continue;
            String set = canonicalSet(row.path("set").asText());
            double rows = row.path("rows").asDouble(Double.NaN);
            if (!Double.isFinite(rows)) continue;
            int level = row.path("level").asInt();
            if (level == 1) {
                if (row.path("op").asText().equals("SeqScan")) {
                    double base = row.path("extra").path("base_rows").asDouble(Double.NaN);
                    if (Double.isFinite(base)) candidates.computeIfAbsent("base:" + set, k -> new ArrayList<>()).add(base);
                    if (rows < base) candidates.computeIfAbsent("filtered:" + set, k -> new ArrayList<>()).add(rows);
                }
            } else {
                candidates.computeIfAbsent("join:" + set, k -> new ArrayList<>()).add(rows);
            }
        }
        Map<String, Double> result = new HashMap<>();
        candidates.forEach((key, values) -> {
            values.sort(Double::compare);
            result.put(key, values.get(values.size() / 2));
        });
        return result;
    }

    private static String canonicalSet(String braceSet) {
        String body = braceSet.replace("{", "").replace("}", "").trim();
        if (body.isEmpty()) return "{}";
        List<String> names = new ArrayList<>(Arrays.asList(body.split(",")));
        names.replaceAll(s -> s.trim().toLowerCase(Locale.ROOT));
        Collections.sort(names);
        return "{" + String.join(",", names) + "}";
    }

    private static final class Handler implements BuiltInMetadata.RowCount.Handler {
        private final Map<String, Double> values;
        private final Map<String, String> aliases;
        private final Consumer<RelNode> fallbackLogger;

        Handler(Map<String, Double> values, Map<String, String> aliases, Consumer<RelNode> fallbackLogger) {
            this.values = values;
            this.aliases = aliases;
            this.fallbackLogger = fallbackLogger;
        }

        @Override public MetadataDef<BuiltInMetadata.RowCount> getDef() { return BuiltInMetadata.RowCount.DEF; }

        public Double getRowCount(RelNode rel, RelMetadataQuery mq) {
            RelNode actual = rel instanceof RelSubset subset
                    ? Optional.ofNullable(subset.getBest()).orElse(subset.getOriginal()) : rel;
            if (actual == null) return null;
            Set<String> names = new TreeSet<>();
            collect(actual, names, Collections.newSetFromMap(new IdentityHashMap<>()));
            String set = "{" + String.join(",", names) + "}";
            String kind = actual instanceof TableScan ? "base" :
                    (actual instanceof Filter || actual instanceof Calc) && names.size() == 1 ? "filtered" :
                    (actual instanceof Join || names.size() > 1) ? "join" : null;
            Double estimate = kind == null ? null : values.get(kind + ":" + set);
            if (estimate == null) {
                if (kind != null) fallbackLogger.accept(rel);
                return null;
            }
            return estimate;
        }

        public Double getRowCount(TableScan rel, RelMetadataQuery mq) { return getRowCount((RelNode) rel, mq); }
        public Double getRowCount(Filter rel, RelMetadataQuery mq) { return getRowCount((RelNode) rel, mq); }
        public Double getRowCount(Calc rel, RelMetadataQuery mq) { return getRowCount((RelNode) rel, mq); }
        public Double getRowCount(Join rel, RelMetadataQuery mq) { return getRowCount((RelNode) rel, mq); }
        public Double getRowCount(RelSubset rel, RelMetadataQuery mq) { return getRowCount((RelNode) rel, mq); }

        private void collect(RelNode rel, Set<String> names, Set<RelNode> seen) {
            if (rel == null || !seen.add(rel)) return;
            if (rel instanceof RelSubset subset) {
                collect(Optional.ofNullable(subset.getBest()).orElse(subset.getOriginal()), names, seen);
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
