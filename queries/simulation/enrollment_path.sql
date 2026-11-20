SELECT d."department_name", c."course_code", COUNT(*) AS enrollment_count
FROM "adbms_sim"."enrollment" AS e
INNER JOIN "adbms_sim"."student" AS s ON s."student_id" = e."student_id"
INNER JOIN "adbms_sim"."course" AS c ON c."course_id" = e."course_id"
INNER JOIN "adbms_sim"."instructor" AS i ON i."instructor_id" = c."instructor_id"
INNER JOIN "adbms_sim"."department" AS d ON d."department_id" = c."department_id"
WHERE e."term" = '2026FA'
GROUP BY d."department_name", c."course_code";
