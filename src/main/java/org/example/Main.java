package org.example;

import java.sql.*;
import java.util.Properties;

public class Main {
    static final String SQL =
            "SELECT chn.\"name\" AS uncredited_voiced_character, t.\"title\" AS movie_title " +
                    "FROM \"char_name\" chn " +
                    "JOIN \"cast_info\" ci ON chn.\"id\" = ci.\"person_role_id\" " +
                    "JOIN \"title\" t ON t.\"id\" = ci.\"movie_id\" " +
                    "WHERE ci.\"note\" LIKE '%(voice)%' AND ci.\"note\" LIKE '%(uncredited)%' " +
                    "AND t.\"production_year\" > 2005";

    public static void main(String[] args) throws Exception {
        Properties info = new Properties();
        info.setProperty("model", "src/main/resources/model.json");

        try (Connection conn = DriverManager.getConnection("jdbc:calcite:", info);
             Statement stmt = conn.createStatement()) {

            // 2. Final physical plan chosen by the planner, with costs/row counts
            printPlan(stmt, "EXPLAIN PLAN INCLUDING ALL ATTRIBUTES WITH IMPLEMENTATION FOR " + SQL);

            // 3. Actually run it, print all columns, count rows
            int n = 0;
            try (ResultSet rs = stmt.executeQuery(SQL)) {
                int cols = rs.getMetaData().getColumnCount();
                while (rs.next()) {
                    n++;
                    if (n <= 5) {
                        StringBuilder sb = new StringBuilder();
                        for (int i = 1; i <= cols; i++) sb.append(rs.getString(i)).append(" | ");
                        System.out.println(sb);
                    }
                }
            }
            System.out.println("Row count = " + n);
        } catch (Exception e) {
            e.printStackTrace();   // do not swallow this
        }
    }

    static void printPlan(Statement stmt, String explainSql) throws SQLException {
        System.out.println("=== " + explainSql.substring(0, explainSql.indexOf(" FOR ")) + " ===");
        try (ResultSet rs = stmt.executeQuery(explainSql)) {
            while (rs.next()) System.out.println(rs.getString(1));
        }
    }
}