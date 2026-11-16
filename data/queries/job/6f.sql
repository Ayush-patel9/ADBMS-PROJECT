SELECT MIN(k."keyword") AS movie_keyword,
       MIN(n."name") AS actor_name,
       MIN(t."title") AS hero_movie
FROM "keyword" AS k
JOIN "movie_keyword" AS mk
  ON k."id" = mk."keyword_id"
JOIN "title" AS t
  ON t."id" = mk."movie_id"
JOIN "cast_info" AS ci
  ON t."id" = ci."movie_id"
 AND ci."movie_id" = mk."movie_id"
JOIN "name" AS n
  ON n."id" = ci."person_id"
WHERE k."keyword" IN ('superhero',
                       'sequel',
                       'second-part',
                       'marvel-comics',
                       'based-on-comic',
                       'tv-special',
                       'fight',
                       'violence')
  AND t."production_year" > 2000;
