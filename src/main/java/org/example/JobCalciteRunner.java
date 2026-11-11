package org.example;

import org.apache.calcite.adapter.enumerable.EnumerableRules;
import org.apache.calcite.plan.RelOptCost;
import org.apache.calcite.plan.RelOptListener;
import org.apache.calcite.plan.RelOptPlanner;
import org.apache.calcite.plan.RelOptRuleCall;
import org.apache.calcite.plan.RelOptUtil;
import org.apache.calcite.plan.volcano.VolcanoPlanner;
import org.apache.calcite.rel.RelNode;
import org.apache.calcite.rel.RelVisitor;
import org.apache.calcite.rel.core.TableScan;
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
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/** Plans a JOB SQL file with Volcano and records memo listener events as JSONL. */
public final class JobCalciteRunner {
    private JobCalciteRunner() {}

    public static void main(String[] args) throws Exception {
        if (args.length != 1) {
            throw new IllegalArgumentException("usage: JobCalciteRunner <query-name: 1a|2a|3a>");
        }
        String queryName = args[0];
        Path sqlPath = Path.of("queries/job", queryName + ".sql");
        Path planPath = Path.of("data/plans", "calcite_" + queryName + ".txt");
        Path logPath = Path.of("data/logs", "calcite_" + queryName + ".jsonl");
        Files.createDirectories(planPath.getParent());
        Files.createDirectories(logPath.getParent());
        String sql = Files.readString(sqlPath).trim().replaceFirst(";\\s*$", "");
        String explainSql = "EXPLAIN PLAN INCLUDING ALL ATTRIBUTES WITH IMPLEMENTATION FOR " + sql;

        CalciteTraceListener listener = new CalciteTraceListener(queryName, logPath);
        Pattern exclude = Pattern.compile(".*(Jdbc(Join|Sort|Filter|Project)Rule|Enumerable(Project|Filter)Rule).*");
        Consumer<RelOptPlanner> plannerHook = planner -> {
            planner.setRuleDescExclusionFilter(exclude);
            planner.addListener(listener);
            if (planner instanceof VolcanoPlanner volcano) {
                volcano.setTopDownOpt(false);
            }
            planner.addRule(CoreRules.PROJECT_TO_CALC);
            planner.addRule(CoreRules.FILTER_TO_CALC);
            planner.addRule(CoreRules.CALC_MERGE);
            planner.addRule(EnumerableRules.ENUMERABLE_CALC_RULE);
        };
        Program volcanoOnly = (planner, rel, requiredTraits, materializations, lattices) -> {
            planner.setRoot(rel);
            RelNode root = rel.getTraitSet().equals(requiredTraits)
                    ? rel : planner.changeTraits(rel, requiredTraits);
            planner.setRoot(root);
            RelOptPlanner delegate = planner.chooseDelegate();
            RelNode best = delegate.findBestExp();
            StringBuilder output = new StringBuilder("=== CHOSEN PLAN (Volcano bottom-up) ===\n")
                    .append(RelOptUtil.toString(best, SqlExplainLevel.ALL_ATTRIBUTES))
                    .append("\n=== VOLCANO MEMO DUMP ===\n");
            if (delegate instanceof VolcanoPlanner volcano) {
                StringWriter memo = new StringWriter();
                volcano.dump(new PrintWriter(memo));
                output.append(memo);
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
        info.setProperty("model", "src/main/resources/model.json");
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

    private static final class CalciteTraceListener implements RelOptListener, AutoCloseable {
        private final String query;
        private final PrintWriter writer;

        private CalciteTraceListener(String query, Path output) throws IOException {
            this.query = query;
            this.writer = new PrintWriter(Files.newBufferedWriter(output));
        }

        @Override
        public void relEquivalenceFound(RelEquivalenceEvent event) {
            emit("generated", event.getRel(), "memo_registration",
                    "{\"physical\":" + event.isPhysical() + "}");
        }

        @Override
        public void ruleAttempted(RuleAttemptedEvent event) {
            if (event.isBefore()) {
                emit("rule_fired", event.getRel(), "rule_attempt",
                        "{\"rule\":" + quote(event.getRuleCall().getRule().toString()) + ",\"phase\":\"start\"}");
            }
        }

        @Override
        public void ruleProductionSucceeded(RuleProductionEvent event) {
            if (!event.isBefore()) {
                emit("rule_fired", event.getRel(), "rule_produced",
                        "{\"rule\":" + quote(event.getRuleCall().getRule().toString()) + ",\"success\":true}");
            }
        }

        @Override
        public void relDiscarded(RelDiscardedEvent event) {
            emit("pruned", event.getRel(), "rel_discarded", "{}");
        }

        @Override
        public void relChosen(RelChosenEvent event) {
            emit("chosen", event.getRel(), "best_expression", "{}");
        }

        private void emit(String event, RelNode rel, String reason, String extra) {
            Set<String> relations = new TreeSet<>();
            if (rel != null) {
                new RelVisitor() {
                    @Override
                    public void visit(RelNode node, int ordinalInParent, RelNode parent) {
                        if (node instanceof TableScan scan) {
                            relations.add(String.join(".", scan.getTable().getQualifiedName()));
                        }
                        super.visit(node, ordinalInParent, parent);
                    }
                }.go(rel);
            }
            int level = relations.size();
            double rows = Double.NaN;
            double costRows = Double.NaN;
            double costCpu = Double.NaN;
            double costIo = Double.NaN;
            try {
                if (rel == null) throw new IllegalStateException("event has no relational node");
                Double rowEstimate = rel.getCluster().getMetadataQuery().getRowCount(rel);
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
            writer.printf(
                    "{\"engine\":\"calcite\",\"query\":%s,\"ts\":%d,\"event\":%s,"
                            + "\"level\":%d,\"set\":%s,\"op\":%s,\"cost\":null,\"rows\":%s,"
                            + "\"reason\":%s,\"extra\":%s}%n",
                    quote(query), System.currentTimeMillis(), quote(event), level, quote(set),
                    quote(rel == null ? "Unknown" : rel.getRelTypeName()), number(rows), quote(reason),
                    withCost(extra, costRows, costCpu, costIo));
            writer.flush();
        }

        private static String withCost(String extra, double rows, double cpu, double io) {
            String body = extra.substring(0, extra.length() - 1);
            if (!body.equals("{")) body += ",";
            return body + "\"calciteCost\":{" + "\"rows\":" + number(rows)
                    + ",\"cpu\":" + number(cpu) + ",\"io\":" + number(io) + "}}";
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
