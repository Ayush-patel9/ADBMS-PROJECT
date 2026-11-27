SELECT c."course_code", s."city", COUNT(*) AS enrollment_count
FROM "adbms_sim"."enrollment" AS e
INNER JOIN "adbms_sim"."student" AS s ON s."student_id" = e."student_id"
INNER JOIN "adbms_sim"."course" AS c ON c."course_id" = e."course_id"
WHERE e."term" = '2026FA'
GROUP BY c."course_code", s."city";
