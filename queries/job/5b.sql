SELECT MIN(t."title") AS american_vhs_movie
FROM "company_type" AS ct
JOIN "movie_companies" AS mc
  ON ct."id" = mc."company_type_id"
JOIN "movie_info" AS mi
  ON mc."movie_id" = mi."movie_id"
JOIN "title" AS t
  ON t."id" = mi."movie_id"
 AND t."id" = mc."movie_id"
JOIN "info_type" AS it
  ON it."id" = mi."info_type_id"
WHERE ct."kind" = 'production companies'
  AND mc."note" LIKE '%(VHS)%'
  AND mc."note" LIKE '%(USA)%'
  AND mc."note" LIKE '%(1994)%'
  AND mi."info" IN ('USA', 'America')
  AND t."production_year" > 2010;
