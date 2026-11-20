-- Left-deep join forced order matching Calcite 2a: ((((k mk) t) mc) cn)
SELECT MIN(t."title") AS movie_title
FROM (
  (
    (
      (
        "keyword" AS k
        JOIN "movie_keyword" AS mk ON k."id" = mk."keyword_id"
      )
      JOIN "title" AS t ON mk."movie_id" = t."id"
    )
    JOIN "movie_companies" AS mc ON t."id" = mc."movie_id"
  )
  JOIN "company_name" AS cn ON mc."company_id" = cn."id"
)
WHERE cn."country_code" = '[de]'
  AND k."keyword" = 'character-name-in-title';
