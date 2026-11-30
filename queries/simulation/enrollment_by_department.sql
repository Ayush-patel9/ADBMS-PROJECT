SELECT s."full_name", c."course_code", d."department_name", e."term"
FROM "adbms_sim"."enrollment" AS e
INNER JOIN "adbms_sim"."student" AS s ON s."student_id" = e."student_id"
INNER JOIN "adbms_sim"."course" AS c ON c."course_id" = e."course_id"
INNER JOIN "adbms_sim"."department" AS d ON d."department_id" = c."department_id"
WHERE d."department_code" = 'D001';
