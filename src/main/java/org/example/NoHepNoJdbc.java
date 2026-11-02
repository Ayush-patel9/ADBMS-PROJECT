package org.example;

import org.apache.calcite.adapter.enumerable.EnumerableRules;
import org.apache.calcite.plan.RelOptPlanner;
import org.apache.calcite.plan.RelOptUtil;
import org.apache.calcite.rel.RelNode;
import org.apache.calcite.rel.rules.CoreRules;
import org.apache.calcite.runtime.Hook;
import org.apache.calcite.sql.SqlExplainLevel;
import org.apache.calcite.tools.Program;
import org.apache.calcite.util.Holder;

import java.sql.*;
import java.util.Properties;
import java.util.function.Consumer;
import java.util.regex.Pattern;

public class NoHepNoJdbc {
    static final String SQL =
            "SELECT chn.\"name\" AS uncredited_voiced_character, t.\"title\" AS movie_title " +
                    "FROM \"char_name\" chn " +
                    "JOIN \"cast_info\" ci ON chn.\"id\" = ci.\"person_role_id\" " +
                    "JOIN \"title\" t ON t.\"id\" = ci.\"movie_id\" " +
                    "WHERE ci.\"note\" LIKE '%(voice)%' AND ci.\"note\" LIKE '%(uncredited)%' " +
                    "AND t.\"production_year\" > 2005 " +
                    "ORDER BY t.\"title\"";

    // false: LIKE / year filters still run in PostgreSQL (JdbcFilter); joins, sort, projects in Calcite.
    // true : filters and projects also in Calcite. Loads WHOLE tables into the JVM: small copies only.
    static final boolean EXCLUDE_ALL_JDBC_OPERATORS = false;

    public static void main(String[] args) throws Exception {
        // Rules that must never fire:
        //  - JDBC join/sort: so Calcite's own Enumerable join and sort are used
        //  - EnumerableProject/Filter: they cannot generate code. Volcano must go through EnumerableCalc instead
        final String jdbcPart = EXCLUDE_ALL_JDBC_OPERATORS
                ? "Jdbc(Join|Sort|Filter|Project)Rule"
                : "Jdbc(Join|Sort)Rule";
        final Pattern exclude = Pattern.compile(
                ".*(" + jdbcPart + "|Enumerable(Project|Filter)Rule).*");

        // Planner hook: runs when the VolcanoPlanner is created, before setRoot()
        Consumer<RelOptPlanner> plannerHook = p -> {
            p.setRuleDescExclusionFilter(exclude);
            // Logical Project/Filter -> LogicalCalc -> EnumerableCalc, all inside Volcano (no Hep Calc pass)
            p.addRule(CoreRules.PROJECT_TO_CALC);
            p.addRule(CoreRules.FILTER_TO_CALC);
            p.addRule(CoreRules.CALC_MERGE);
            p.addRule(EnumerableRules.ENUMERABLE_CALC_RULE);
        };

        // Program = the Volcano step only (no sub-query, decorrelate, trim, or Calc Hep programs)
        Program volcanoOnly = (planner, rel, requiredTraits, materializations, lattices) -> {
            planner.setRoot(rel);
            RelNode root2 = rel.getTraitSet().equals(requiredTraits)
                    ? rel : planner.changeTraits(rel, requiredTraits);
            planner.setRoot(root2);
            RelNode best = planner.chooseDelegate().findBestExp();
            System.out.println("=== CHOSEN PLAN (Volcano only) ===");
            System.out.println(RelOptUtil.toString(best, SqlExplainLevel.ALL_ATTRIBUTES));
            return best;
        };

        Properties info = new Properties();
        info.setProperty("model", "src/main/resources/model.json");

        try (Hook.Closeable h1 = Hook.PLANNER.addThread(plannerHook);
             Hook.Closeable h2 = Hook.PROGRAM.addThread(
                     (Consumer<Holder<Program>>) h -> h.set(volcanoOnly));
             Connection conn = DriverManager.getConnection("jdbc:calcite:", info);
             Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(SQL)) {

            int n = 0;
            while (rs.next()) {
                n++;
                if (n <= 5) System.out.println(rs.getString(1) + " | " + rs.getString(2));
            }
            System.out.println("Row count = " + n);
        }
    }
}