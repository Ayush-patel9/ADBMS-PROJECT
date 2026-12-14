package org.example;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.calcite.adapter.enumerable.EnumerableRules;
import org.apache.calcite.plan.RelOptCost;
import org.apache.calcite.plan.RelOptListener;
import org.apache.calcite.plan.RelOptPlanner;
import org.apache.calcite.plan.RelOptRuleCall;
import org.apache.calcite.plan.RelOptUtil;
import org.apache.calcite.plan.volcano.VolcanoPlanner;
import org.apache.calcite.plan.volcano.RelSubset;
import org.apache.calcite.rel.RelNode;
import org.apache.calcite.rel.RelVisitor;
import org.apache.calcite.rel.metadata.ChainedRelMetadataProvider;
import org.apache.calcite.rel.core.TableScan;
import org.apache.calcite.rel.core.Join;
import org.apache.calcite.rel.rules.CoreRules;
import org.apache.calcite.runtime.Hook;
import org.apache.calcite.sql.SqlExplainLevel;
import org.apache.calcite.tools.Program;
import org.apache.calcite.util.Holder;

import java.io.IOException;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Properties;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/** Plans a JOB SQL file with Volcano and records memo listener events as JSONL. */
public final class JobCalciteRunner {
    private JobCalciteRunner() {}

    public static void main(String[] args) throws Exception {
        if (args.length < 1 || args.length > 2) {
            throw new IllegalArgumentException("usage: JobCalciteRunner <query-name> [topdown|pgcost]");
        }
        String queryName = args[0];
        boolean pgCostRun = args.length == 2 && args[1].equalsIgnoreCase("pgcost");
        boolean live = args.length == 2 && args[1].equalsIgnoreCase("live");
        boolean topDown = live ? "topdown".equals(System.getenv("ADBMS_CALCITE_MODE"))
                : args.length == 2 && args[1].equalsIgnoreCase("topdown");
        String suffix = topDown && !live ? "_topdown" : pgCostRun ? "_pgcost" : "";
        Path sqlPath = Path.of(System.getenv().getOrDefault("ADBMS_QUERY_DIR", "queries/job"), queryName + ".sql");
        Path planDir = Path.of(System.getenv().getOrDefault("ADBMS_PLAN_DIR", "data/plans"));
        Path logDir = Path.of(System.getenv().getOrDefault("ADBMS_LOG_DIR", "data/logs"));
        Path planPath = planDir.resolve("calcite_" + queryName + suffix + ".txt");
        Path logPath = System.getenv().containsKey("ADBMS_LIVE_CALCITE_LOG")
                ? Path.of(System.getenv("ADBMS_LIVE_CALCITE_LOG"))
                : logDir.resolve("calcite_" + queryName + suffix + ".jsonl");
        Files.createDirectories(planPath.getParent());
        Files.createDirectories(logPath.getParent());
        String sql = Files.readString(sqlPath).trim().replaceFirst(";\\s*$", "");
        String explainSql = "EXPLAIN PLAN INCLUDING ALL ATTRIBUTES WITH IMPLEMENTATION FOR " + sql;

        Map<String, String> aliases = live ? aliasesFromLivePlan() : aliasesFromSql(sql);
        CalciteTraceListener listener = new CalciteTraceListener(queryName, logPath, aliases, topDown, live);
        Pattern exclude = Pattern.compile(".*(Jdbc(Join|Sort|Filter|Project)Rule|Enumerable(Project|Filter)Rule).*");
        Consumer<RelOptPlanner> plannerHook = planner -> {
            planner.setRuleDescExclusionFilter(exclude);
            if (planner instanceof VolcanoPlanner volcano) {
                volcano.setTopDownOpt(topDown);
            }
            planner.addRule(CoreRules.PROJECT_TO_CALC);
            planner.addRule(CoreRules.FILTER_TO_CALC);
            planner.addRule(CoreRules.CALC_MERGE);
            planner.addRule(CoreRules.FILTER_INTO_JOIN);
            planner.addRule(CoreRules.JOIN_TO_MULTI_JOIN);
            planner.addRule(CoreRules.MULTI_JOIN_OPTIMIZE);
            planner.addRule(EnumerableRules.ENUMERABLE_CALC_RULE);
        };
        Program volcanoOnly = (planner, rel, requiredTraits, materializations, lattices) -> {
            var cluster = rel.getCluster();
            var previousProvider = cluster.getMetadataProvider();
            try {
                cluster.setMetadataProvider(ChainedRelMetadataProvider.of(java.util.List.of(
                        PgEstimateMetadataProvider.create(queryName, aliases, listener::fallback),
                        PgCostMetadataProvider.create(), previousProvider)));
                cluster.invalidateMetadataQuery();
                System.err.println("PG_ROWCOUNT_PROVIDER_PROBE rows=" + cluster.getMetadataQuery().getRowCount(rel));
                TableScan probeScan = firstScan(rel);
                if (probeScan != null) {
                    System.err.println("PG_COST_PROVIDER_PROBE scan=" + probeScan.getTable().getQualifiedName()
                            + " self_cost=" + cluster.getMetadataQuery().getNonCumulativeCost(probeScan));
                }
            } catch (IOException e) {
                throw new RuntimeException("could not load PostgreSQL row estimates", e);
            }
            // Ignore preparatory SQL-to-Rel events emitted before the shared metadata
            // providers are installed; the trace should cover Volcano search only.
            planner.addListener(listener);
            // Install PG cardinality/cost metadata before root registration and trait
            // conversion, because both can register alternatives and request estimates.
            planner.setRoot(rel);
            RelNode root = rel.getTraitSet().equals(requiredTraits)
                    ? rel : planner.changeTraits(rel, requiredTraits);
            planner.setRoot(root);
            RelOptPlanner delegate = planner.chooseDelegate();
            if (delegate instanceof VolcanoPlanner volcano) listener.observeWinners(volcano);
            RelNode best = delegate.findBestExp();
            StringBuilder output = new StringBuilder("=== CHOSEN PLAN (Volcano " + (topDown ? "top-down" : "bottom-up") + ") ===\n")
                    .append(RelOptUtil.toString(best, SqlExplainLevel.ALL_ATTRIBUTES))
                    .append("\n=== VOLCANO MEMO DUMP ===\n");
            if (delegate instanceof VolcanoPlanner volcano) {
                StringWriter memo = new StringWriter();
                volcano.dump(new PrintWriter(memo));
                String memoText = memo.toString();
                output.append(memoText);
                listener.memoSnapshot(memoText);
            }
            try {
                Files.writeString(planPath, output.toString());
            } catch (IOException e) {
                throw new RuntimeException("could not write Calcite plan output", e);
            }
            System.out.println(output);
            return best;
        };

        Properties info = new Properties();
        info.setProperty("model", System.getenv().getOrDefault("ADBMS_CALCITE_MODEL", "src/main/resources/model.json"));
        info.setProperty("caseSensitive", "false");
        try (Hook.Closeable plannerHookHandle = Hook.PLANNER.addThread(plannerHook);
             Hook.Closeable programHookHandle = Hook.PROGRAM.addThread(
                     (Consumer<Holder<Program>>) holder -> holder.set(volcanoOnly));
             java.sql.Connection connection = java.sql.DriverManager.getConnection("jdbc:calcite:", info);
             java.sql.Statement statement = connection.createStatement()) {
            try (java.sql.ResultSet result = statement.executeQuery(explainSql)) {
                while (result.next()) {
                    System.out.println(result.getString(1));
                }
            }
        } finally {
            listener.close();
        }
        System.out.printf("wrote %s and %s%n", planPath, logPath);
    }

    private static Map<String, String> aliasesFromSql(String sql) {
        Map<String, String> aliases = new HashMap<>();
        var matcher = Pattern.compile("(?i)(?:FROM|JOIN)\\s+(?:(?:\\\"?[a-zA-Z0-9_]+\\\"?)\\s*\\.\\s*)?"
                + "\\\"?([a-zA-Z][a-zA-Z0-9_]*)\\\"?\\s+(?:AS\\s+)?([a-zA-Z][a-zA-Z0-9_]*)").matcher(sql);
        while (matcher.find()) aliases.put(matcher.group(1).toLowerCase(), matcher.group(2).toLowerCase());
        return aliases;
    }

    private static Map<String, String> aliasesFromLivePlan() throws IOException {
        Path path = Path.of(System.getenv("ADBMS_LIVE_PG_PLAN"));
        JsonNode plan = new ObjectMapper().readTree(path.toFile()).path("Plan");
        Map<String, Set<String>> names = new HashMap<>();
        collectPlanAliases(plan, names);
        Map<String, String> aliases = new HashMap<>();
        names.forEach((table, values) -> {
            if (values.size() == 1) aliases.put(table, values.iterator().next());
        });
        return aliases;
    }

    private static void collectPlanAliases(JsonNode plan, Map<String, Set<String>> names) {
        String table = plan.path("Relation Name").asText();
        if (!table.isEmpty()) {
            names.computeIfAbsent(table.toLowerCase(Locale.ROOT), key -> new TreeSet<>())
                    .add(plan.path("Alias").asText(table));
        }
        for (JsonNode child : plan.path("Plans")) collectPlanAliases(child, names);
    }

    private static TableScan firstScan(RelNode rel) {
        if (rel instanceof TableScan scan) return scan;
        for (RelNode input : rel.getInputs()) {
            TableScan scan = firstScan(input);
            if (scan != null) return scan;
        }
        return null;
    }

    private static final class CalciteTraceListener implements RelOptListener, AutoCloseable {
        private final String query;
        private final PrintWriter writer;
        private final AtomicInteger sequence = new AtomicInteger();
        private final Map<String, String> aliases;
        private final Set<String> registeredNodeIds = new java.util.HashSet<>();
        private final Set<String> chosenNodeIds = new java.util.HashSet<>();
        private final Set<String> newlyRegisteredSinceProduction = new java.util.HashSet<>();
        private final Map<String, BestChoice> bestBySet = new HashMap<>();
        private boolean suppressMetadata;
        private final boolean topDown;
        private final boolean live;
        private final Map<String, RelSubset> observedSubsets = new LinkedHashMap<>();
        private final Map<String, RelNode> observedWinners = new HashMap<>();
        private final ArrayDeque<Integer> productionStarts = new ArrayDeque<>();
        private int expressionRegistrations;

        private CalciteTraceListener(String query, Path output, Map<String, String> aliases,
                                     boolean topDown, boolean live) throws IOException {
            this.query = query;
            this.writer = new PrintWriter(Files.newBufferedWriter(output));
            this.aliases = aliases;
            this.topDown = topDown;
            this.live = live;
            writeRecord("rule_fired", 0, "{}", "RunHeader", "", null, null, null,
                    "not_pruned", null, "{\"source\":\"run_header\",\"planner_mode\":" + quote(topDown ? "topdown" : "bottomup")
                            + ",\"cost_model\":\"pg_scalar_v1\"}");
        }

        @Override
        public void relEquivalenceFound(RelEquivalenceEvent event) {
            if (event.getRel() != null) {
                String id = nodeId(event.getRel());
                if (registeredNodeIds.add(id) && !(event.getRel() instanceof RelSubset)) {
                    expressionRegistrations++;
                }
                if (!live) newlyRegisteredSinceProduction.add(id);
            }
            Object equivalence = event.getEquivalenceClass();
            RelSubset subset = equivalence instanceof RelSubset s ? s : null;
            if (live && event.getRel() instanceof RelSubset s) subset = s;
            if (live && subset != null) observedSubsets.put(nodeId(subset), subset);
            String memo = "";
            if (live && subset != null) {
                memo = ",\"memo_set_id\":" + memoSetId(subset) + ",\"subset_id\":" + quote(nodeId(subset));
            } else if (live && equivalence instanceof String name && name.startsWith("equivalence class ")) {
                memo = ",\"memo_set_id\":" + quote(name.substring("equivalence class ".length()));
            }
            emit("generated", event.getRel(), "memo_registration",
                    "{\"physical\":" + event.isPhysical() + memo + "}");
        }

        @Override
        public void ruleAttempted(RuleAttemptedEvent event) {
            if (event.isBefore()) {
                emit("rule_fired", event.getRel(), "rule_attempt",
                        "{\"rule\":" + quote(event.getRuleCall().getRule().toString()) + ",\"phase\":\"attempted\"}");
            }
        }

        @Override
        public void ruleProductionSucceeded(RuleProductionEvent event) {
            if (event.isBefore()) {
                if (live) productionStarts.push(expressionRegistrations);
            } else {
                String rule = event.getRuleCall().getRule().toString();
                emit("rule_fired", event.getRel(), "rule_produced",
                        "{\"rule\":" + quote(rule) + ",\"phase\":\"produced\"}");
                // Registration can copy the output to replace its inputs with subsets.
                // A different object ID alone is insufficient evidence of a duplicate.
                boolean noNewExpression = live ? productionStarts.pop() == expressionRegistrations
                        : event.getRel() != null && !newlyRegisteredSinceProduction.remove(nodeId(event.getRel()));
                if (event.getRel() != null && noNewExpression) {
                    RelSubset match = live ? subsetOf(event.getRuleCall().rel(0)) : null;
                    String memo = match == null ? "" : ",\"memo_set_id\":" + memoSetId(match);
                    emit("pruned", event.getRel(), "duplicate",
                            "{\"source\":\"duplicate_production\",\"rule\":" + quote(rule) + memo + "}");
                }
                if (live && event.getSource() instanceof VolcanoPlanner volcano) observeWinners(volcano);
            }
        }

        void observeWinners(VolcanoPlanner planner) {
            if (!live) return;
            RelNode root = planner.getRoot();
            for (var entry : observedSubsets.entrySet()) {
                RelSubset subset = entry.getValue();
                RelNode winner = subset.getBest();
                if (winner == null || observedWinners.put(entry.getKey(), winner) == winner) continue;
                emit("rule_fired", winner, "not_pruned",
                        "{\"source\":\"subset_winner\",\"memo_set_id\":" + memoSetId(subset)
                                + ",\"subset_id\":" + quote(entry.getKey())
                                + ",\"root_subset\":" + (root == subset) + "}");
            }
        }

        @Override
        public void relDiscarded(RelDiscardedEvent event) {
            emit("pruned", event.getRel(), "not_pruned", "{\"source\":\"rel_discarded\",\"cause\":\"not exposed by listener\"}");
        }

        @Override
        public void relChosen(RelChosenEvent event) {
            if (event.getRel() != null) {
                RelNode rel = event.getRel();
                String id = nodeId(rel);
                chosenNodeIds.add(id);
                Set<String> names = new TreeSet<>();
                collectRelations(rel, names, java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>()));
                String set = "{" + String.join(",", names) + "}";
                double cost = nodeCost(rel);
                BestChoice previous = bestBySet.put(set, new BestChoice(id, cost));
                String oldId = previous == null ? null : previous.nodeId;
                double oldCost = previous == null ? Double.NaN : previous.cost;
                emit("chosen", rel, "best_expression",
                        "{\"old_best_node_id\":" + (oldId == null ? "null" : quote(oldId))
                                + ",\"new_best_node_id\":" + quote(id)
                                + ",\"old_best_cost\":" + number(oldCost)
                                + ",\"new_best_cost\":" + number(cost) + "}");
            }
        }

        private record BestChoice(String nodeId, double cost) {}

        void memoSnapshot(String memo) {
            long setCount = java.util.regex.Pattern.compile("(?m)^Set#").matcher(memo).results().count();
            long subsetCount = java.util.regex.Pattern.compile("RelSubset#").matcher(memo).results().count();
            TreeSet<String> names = new TreeSet<>(aliases.values());
            String set = "{" + String.join(",", names) + "}";
            writeRecord("retained", names.size(), set, "MemoStats", "", null, null, null,
                    "not_pruned", null, "{\"source\":\"memo_snapshot\",\"planner_mode\":"
                            + quote(topDown ? "topdown" : "bottomup") + ",\"unique_rel_nodes\":"
                            + registeredNodeIds.size() + ",\"rel_sets\":" + setCount + ",\"rel_subsets\":"
                            + subsetCount + ",\"best_per_subset_retained\":" + chosenNodeIds.size() + "}");
        }

        private static String nodeId(RelNode rel) { return Integer.toHexString(System.identityHashCode(rel)); }

        private void writeRecord(String event, int level, String set, String op, String order,
                                 Double cost, Double startup, Double rows, String reason,
                                 String dominatedBy, String extra) {
            writer.printf("{\"engine\":\"calcite\",\"query\":%s,\"seq\":%d,\"event\":%s,\"level\":%d,\"set\":%s,\"op\":%s,\"join_order\":%s,\"cost\":%s,\"startup_cost\":%s,\"rows\":%s,\"reason\":%s,\"dominated_by\":%s,\"extra\":%s}%n",
                    quote(query), sequence.incrementAndGet(), quote(event), level, quote(set), quote(op), quote(order),
                    number(cost == null ? Double.NaN : cost), number(startup == null ? Double.NaN : startup),
                    number(rows == null ? Double.NaN : rows), quote(reason),
                    dominatedBy == null ? "null" : quote(dominatedBy), extra);
            writer.flush();
        }

        private void emit(String event, RelNode rel, String reason, String extra) {
            Set<String> relations = new TreeSet<>();
            if (rel != null) collectRelations(rel, relations, java.util.Collections.newSetFromMap(
                    new java.util.IdentityHashMap<>()));
            int level = relations.size();
            double rows = Double.NaN;
            double costRows = Double.NaN;
            double costCpu = Double.NaN;
            double costIo = Double.NaN;
            try {
                if (rel == null) throw new IllegalStateException("event has no relational node");
                Double rowEstimate = suppressMetadata ? null : rel.getCluster().getMetadataQuery().getRowCount(rel);
                if (rowEstimate != null) rows = rowEstimate;
                RelOptCost cost = rel.getCluster().getPlanner().getCost(rel);
                if (cost != null) {
                    costRows = cost.getRows();
                    costCpu = cost.getCpu();
                    costIo = cost.getIo();
                }
            } catch (RuntimeException ignored) {
                // Metadata may be unavailable for an intermediate registration event.
            }
            String set = "{" + String.join(",", relations) + "}";
            String schemaReason = Set.of("dominated_by_cheaper", "dominated_by_pathkeys", "precheck_reject",
                    "duplicate", "cost_bound", "not_pruned").contains(reason) ? reason : "not_pruned";
            double totalCost = Double.isFinite(costCpu) && Double.isFinite(costIo)
                    ? costCpu + costIo : Double.NaN;
            String joinOrder = rel == null ? "" : joinOrder(rel);
            String recordExtra = withCost(extra, costRows, costCpu, costIo, rel, set);
            writer.printf(
                    "{\"engine\":\"calcite\",\"query\":%s,\"seq\":%d,\"event\":%s,"
                            + "\"level\":%d,\"set\":%s,\"op\":%s,\"join_order\":%s,"
                            + "\"cost\":%s,\"startup_cost\":null,\"rows\":%s,"
                            + "\"reason\":%s,\"dominated_by\":null,\"extra\":%s}%n",
                    quote(query), sequence.incrementAndGet(), quote(event), level, quote(set),
                    quote(rel == null ? "Unknown" : rel.getRelTypeName()), quote(joinOrder),
                    number(totalCost), number(rows), quote(schemaReason), recordExtra);
            writer.flush();
        }

        void fallback(RelNode rel) {
            Set<String> names = new TreeSet<>();
            if (rel != null) collectRelations(rel, names, java.util.Collections.newSetFromMap(
                    new java.util.IdentityHashMap<>()));
            String key = "{" + String.join(",", names) + "}";
            suppressMetadata = true;
            try {
                emit("generated", rel, "not_pruned",
                        "{\"source\":\"pg_rowcount_fallback\",\"missing_key\":" + quote(key) + "}");
            } finally { suppressMetadata = false; }
        }

        private String withCost(String extra, double rows, double cpu, double io, RelNode rel, String set) {
            String body = extra.substring(0, extra.length() - 1);
            if (!body.equals("{")) body += ",";
            StringBuilder inputs = new StringBuilder("[");
            StringBuilder inputSets = new StringBuilder("[");
            StringBuilder inputMemos = new StringBuilder("[");
            if (rel != null) {
                for (int i = 0; i < rel.getInputs().size(); i++) {
                    if (i > 0) { inputs.append(','); inputSets.append(','); inputMemos.append(','); }
                    inputs.append(quote(nodeId(rel.getInput(i))));
                    inputSets.append(inputSetId(rel.getInput(i)));
                    if (live) inputMemos.append(memoSetId(subsetOf(rel.getInput(i))));
                }
            }
            inputs.append(']');
            inputSets.append(']');
            inputMemos.append(']');
            RelSubset subset = live ? subsetOf(rel) : null;
            if (subset != null && !extra.contains("\"memo_set_id\"")) {
                body += "\"memo_set_id\":" + memoSetId(subset) + ",\"subset_id\":" + quote(nodeId(subset)) + ",";
            }
            return body + "\"node_id\":" + quote(rel == null ? "planner" : nodeId(rel))
                    + ",\"set_id\":" + quote(set) + ",\"input_node_ids\":" + inputs
                    + ",\"input_set_ids\":" + inputSets
                    + (live ? ",\"input_memo_set_ids\":" + inputMemos
                            + ",\"rel_id\":" + (rel == null ? "null" : rel.getId()) : "")
                    + ",\"calciteCost\":{" + "\"rows\":" + number(rows)
                    + ",\"cpu\":" + number(cpu) + ",\"io\":" + number(io)
                    + "},\"cost_model\":\"pg_scalar_v1\"}";
        }

        private static RelSubset subsetOf(RelNode rel) {
            if (rel instanceof RelSubset subset) return subset;
            return rel != null && rel.getCluster().getPlanner() instanceof VolcanoPlanner planner
                    ? planner.getSubset(rel) : null;
        }

        private static String memoSetId(RelSubset subset) {
            if (subset == null) return "null";
            // RelSubset's public digest starts with the Volcano set ID, followed by traits.
            String digest = subset.getDigest();
            return quote(digest.substring("RelSubset#".length(), digest.indexOf('.')));
        }

        private double nodeCost(RelNode rel) {
            try {
                RelOptCost cost = rel.getCluster().getPlanner().getCost(rel);
                return cost == null ? Double.NaN : cost.getCpu() + cost.getIo();
            } catch (RuntimeException ignored) {
                return Double.NaN;
            }
        }

        private String joinOrder(RelNode rel) {
            if (rel instanceof RelSubset subset) {
                RelNode best = subset.getBest();
                if (best == null) best = subset.getOriginal();
                return best == null || best == rel ? "" : joinOrder(best);
            }
            if (rel instanceof Join && rel.getInputs().size() == 2) {
                return "(" + joinOrder(rel.getInput(0)) + "," + joinOrder(rel.getInput(1)) + ")";
            }
            if (rel instanceof TableScan scan) {
                var names = scan.getTable().getQualifiedName();
                String table = names.get(names.size() - 1).toLowerCase();
                return aliases.getOrDefault(table, table);
            }
            if (rel.getInputs().size() == 1) return joinOrder(rel.getInput(0));
            return "";
        }

        private String inputSetId(RelNode input) {
            Set<String> relations = new TreeSet<>();
            collectRelations(input, relations,
                    java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>()));
            if (relations.isEmpty()) {
                Set<String> orderAliases = new java.util.HashSet<>(java.util.Arrays.asList(
                        joinOrder(input).toLowerCase().split("[^a-z0-9_$]+")));
                for (String alias : aliases.values()) {
                    if (orderAliases.contains(alias.toLowerCase())) relations.add(alias);
                }
            }
            return relations.isEmpty() ? "null" : quote("{" + String.join(",", relations) + "}");
        }

        private void collectRelations(RelNode rel, Set<String> relations, Set<RelNode> seen) {
            if (rel == null || !seen.add(rel)) return;
            if (rel instanceof RelSubset subset) {
                RelNode best = subset.getBest();
                if (best == null) best = subset.getOriginal();
                collectRelations(best, relations, seen);
                return;
            }
            if (rel instanceof TableScan scan) {
                var names = scan.getTable().getQualifiedName();
                String table = names.get(names.size() - 1).toLowerCase();
                relations.add(aliases.getOrDefault(table, table));
            }
            for (RelNode input : rel.getInputs()) collectRelations(input, relations, seen);
        }

        private static String number(double value) {
            return Double.isFinite(value) ? Double.toString(value) : "null";
        }

        private static String quote(String value) {
            StringBuilder out = new StringBuilder("\"");
            for (char c : value.toCharArray()) {
                switch (c) {
                    case '"' -> out.append("\\\"");
                    case '\\' -> out.append("\\\\");
                    case '\n' -> out.append("\\n");
                    case '\r' -> out.append("\\r");
                    case '\t' -> out.append("\\t");
                    default -> out.append(c < 0x20 ? String.format("\\u%04x", (int) c) : c);
                }
            }
            return out.append('"').toString();
        }

        @Override
        public void close() {
            writer.close();
        }
    }
}
