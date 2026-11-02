package org.example;

import org.apache.calcite.rel.RelNode;
import org.apache.calcite.runtime.Hook;
import org.apache.calcite.tools.Program;
import org.apache.calcite.util.Holder;

import java.sql.*;
import java.util.Properties;
import java.util.function.Consumer;

public class NoHep {
    static final String SQL =
            "SELECT chn.\"name\" AS uncredited_voiced_character, t.\"title\" AS movie_title " +
                    "FROM \"char_name\" chn " +
                    "JOIN \"cast_info\" ci ON chn.\"id\" = ci.\"person_role_id\" " +
                    "JOIN \"title\" t ON t.\"id\" = ci.\"movie_id\" " +
                    "WHERE ci.\"note\" LIKE '%(voice)%' AND ci.\"note\" LIKE '%(uncredited)%' " +
                    "AND t.\"production_year\" > 2005 " +
                    "ORDER BY t.\"title\"";

    public static void main(String[] args) throws Exception {
        // Volcano only: same steps as Programs.standard's Volcano lambda, no Hep before or after
        Program volcanoOnly = (planner, rel, requiredTraits, materializations, lattices) -> {
            planner.setRoot(rel);
            RelNode root2 = rel.getTraitSet().equals(requiredTraits)
                    ? rel : planner.changeTraits(rel, requiredTraits);
            planner.setRoot(root2);
            return planner.chooseDelegate().findBestExp();
        };

        Properties info = new Properties();
        info.setProperty("model", "src/main/resources/model.json");

        // The hook is thread-local and must be open while the query is prepared
        try (Hook.Closeable ignored = Hook.PROGRAM.addThread(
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