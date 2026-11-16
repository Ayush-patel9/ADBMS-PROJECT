SELECT MIN(mc."note") AS production_note,
       MIN(t."title") AS movie_title,
       MIN(t."production_year") AS movie_year
FROM "company_type" AS ct
JOIN "movie_companies" AS mc
  ON ct."id" = mc."company_type_id"
JOIN "movie_info_idx" AS mi_idx
  ON mc."movie_id" = mi_idx."movie_id"
JOIN "title" AS t
  ON t."id" = mc."movie_id"
 AND t."id" = mi_idx."movie_id"
JOIN "info_type" AS it
  ON it."id" = mi_idx."info_type_id"
WHERE ct."kind" = 'production companies'
  AND it."info" = 'top 250 rank'
  AND mc."note" NOT LIKE '%(as Metro-Goldwyn-Mayer Pictures)%'
  AND (mc."note" LIKE '%(co-production)%'
       OR mc."note" LIKE '%(presents)%');
