package org.example;

import java.sql.*;
import java.util.Properties;

public class Best {
    // SELECT + PROJECT + JOIN + ORDER BY
    static final String SQL =
            "SELECT chn.\"name\" AS uncredited_voiced_character, t.\"title\" AS movie_title " +
                    "FROM \"char_name\" chn " +
                    "JOIN \"cast_info\" ci ON chn.\"id\" = ci.\"person_role_id\" " +
                    "JOIN \"title\" t ON t.\"id\" = ci.\"movie_id\" " +
                    "WHERE ci.\"note\" LIKE '%(voice)%' AND ci.\"note\" LIKE '%(uncredited)%' " +
                    "AND t.\"production_year\" > 2005 " +
                    "ORDER BY t.\"title\"";

    public static void main(String[] args) throws Exception {
        Properties info = new Properties();
        info.setProperty("model", "src/main/resources/model.json");

        try (Connection conn = DriverManager.getConnection("jdbc:calcite:", info);
             Statement stmt = conn.createStatement();
             ResultSet rs = stmt.executeQuery(SQL)) {   // planner runs once, here

            int n = 0;
            while (rs.next()) {
                n++;
                if (n <= 5) {
                    System.out.println(rs.getString(1) + " | " + rs.getString(2));
                }
            }
            System.out.println("Row count = " + n);
        }
    }
}