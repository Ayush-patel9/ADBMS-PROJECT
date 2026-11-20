-- Join forced order matching Calcite 3a: (((k mk) mi) t)
SELECT MIN(t."title") AS movie_title
FROM (
  (
    (
      "keyword" AS k
      JOIN "movie_keyword" AS mk ON k."id" = mk."keyword_id"
    )
    JOIN "movie_info" AS mi ON mk."movie_id" = mi."movie_id"
  )
  JOIN "title" AS t ON mi."movie_id" = t."id"
)
WHERE k."keyword" LIKE '%sequel%'
  AND mi."info" IN ('Sweden',
                     'Norway',
                     'Germany',
                     'Denmark',
                     'Swedish',
                     'Denish',
                     'Norwegian',
                     'German')
  AND t."production_year" > 2005;
