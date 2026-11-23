# This Project, Explained Simply — For Your Viva/Presentation

This file exists so you can explain **every word on the screen** and **why the numbers are what they are**, in plain English. Read it top to bottom once, and you will be able to answer almost any question your professor asks.

---

## 1. The one-sentence version

> We gave the **same SQL query** and the **same table statistics** to **two different database "brains"** (PostgreSQL and Apache Calcite), watched *how each one thinks* while it decides the cheapest way to run the query, and built a website that shows that thinking process live, side by side.

---

## 2. The Problem Statement (PS), in plain words

Every database needs an **optimizer**: a part of the system that decides *how* to run your SQL query. For a query like "find all movies made after 2010 directed by X", there are hundreds or thousands of possible ways to do it (which table to read first, which join method to use, in what order to join 5 tables, etc). The optimizer's job is to pick a good (cheap) way without trying literally every possibility — that would take forever.

Two famous strategies exist for doing this search cheaply:

- **PostgreSQL** uses a strategy from a 1979 paper called **System-R**: build bigger and bigger combinations of tables step by step (1 table, then 2 tables, then 3...), and at every step throw away ("prune") any option that is clearly worse than one you already have.
- **Apache Calcite** uses a strategy called **Volcano/Cascades**: keep a shared notebook ("memo") of every different way to compute the same piece of the query, mark duplicates, and gradually pick the best recipe for each piece.

**The assignment (from `agent.md`) asks us to:**
1. Give both optimizers the **same statistics and cost numbers** (so neither one is cheating with better information).
2. Run the same SQL queries on both and **compare the plans** they pick (same join order? same operators?).
3. (Phase 2) Force PostgreSQL to actually run the plan that Calcite picked, and compare real execution time vs estimated cost.
4. Count, for each optimizer: how many candidate plans it **looked at** ("generated"), how many it **kept**, and how many it **threw away** ("pruned") — and explain *why* one search strategy throws away more than the other.

Everything in this repo — the PostgreSQL patch, the Calcite Java code, the backend server, and the website — exists to make those four numbered things visible and provable, not just claimed.

---

## 3. The "restaurant delivery" analogy

Imagine you need to deliver a package that passes through 5 cities, and you want the cheapest total travel cost.

- **PostgreSQL's way (System-R / Dynamic Programming):** Start by costing a van from each single city. Then combine pairs of cities ("city A then city B") and keep only the cheapest way to connect each pair. Then combine those pairs into triples, always keeping only the cheapest way to reach each *set* of cities, discarding any route that's provably worse (more expensive AND no better in any other way) than one you already found for that same set of cities. Repeat until all 5 cities are combined into one final route.
- **Calcite's way (Volcano/Cascades):** Keep one big notebook. Every time you discover "a route from A to C", write it as a page. If two different explorers write down *the same* route independently, merge their pages (that's a "duplicate"). For every page, remember the single cheapest version seen so far ("best in subset"). Rules (like "you can swap the order of two cities" or "you can merge three legs into one bigger leg") keep generating new candidate pages until no new cheaper ideas appear.

Both end up picking **one final order to visit the cities** (that's the "join order" you'll see in the UI) — they just explore the space of possibilities differently, and that's exactly what this project measures.

---

## 4. What actually happens when you click "Run query"

```
 You type SQL
     │
     ▼
 Browser (the website) sends the SQL to the backend
     │
     ▼
 FastAPI backend (backend/server.py)
     │
     ├──► 1. Sends the SQL to real PostgreSQL (port 5434), which has been
     │        specially patched to print out EVERY decision it makes while
     │        planning (every path it builds, keeps, or throws away).
     │        PostgreSQL also runs EXPLAIN to get its final chosen plan.
     │
     ├──► 2. Takes PostgreSQL's table statistics (row counts, cost settings)
     │        from that same request and hands them to a small Java program
     │        (Apache Calcite) so Calcite plans the SAME query using the
     │        SAME numbers — this is the "same statistics and cost model"
     │        requirement from the problem statement.
     │
     ├──► 3. Calcite also prints out every decision it makes (every memo
     │        entry it registers, every duplicate it drops, every time the
     │        "best" plan for a piece of the query changes).
     │
     └──► 4. All of these decisions are streamed back to the browser, live,
             as they happen — like a sports commentary — not just the final
             answer. That's why the UI can "replay" the whole thought process.
     │
     ▼
 The website draws two panels (PostgreSQL and Calcite) that fill in live,
 plus a final "Final optimizer summary" comparison table once both finish.
```

Nothing on the page is pre-canned for a typed query — the SQL you type is actually planned by a real PostgreSQL server and a real Calcite program each time you click Run.

---

## 5. What is "cost"? (In plain words)

"Cost" is **not** time in seconds. It's a made-up unit both optimizers use internally to compare options — think of it like "effort points". Smaller cost = optimizer believes this plan is cheaper to run. The formulas (see `docs/cost_model.md`) are simplified versions of PostgreSQL's real formulas, translated into Calcite so both sides use the same arithmetic:

| Operation (in plain words) | How its cost is estimated |
|---|---|
| **Reading a whole table from disk** (a "scan") | (number of disk pages the table takes up) × (cost of reading one page) + (number of rows) × (cost of touching one row with the CPU) |
| **Filtering rows** (a `WHERE` condition) | (rows coming in) × (cost of checking one row's condition) |
| **Hash Join** (build a hash table from one side, probe with the other) | cost to build the hash table from the smaller side + cost to probe it with the bigger side + cost to produce the output rows |
| **Merge Join** (both sides already sorted, walk them together) | cost proportional to (rows on both sides) + cost to produce output; if not already sorted, add a separate Sort cost |
| **Nested Loop Join** (for every row on one side, scan the other side) | (rows on side A) × (rows on side B) × per-row cost — this is why it gets very expensive for big tables |
| **Sort** | (rows) × log₂(rows) × per-comparison cost — classic sorting cost |

Both engines add up ("accumulate") these self-costs from the bottom of a plan tree to the top. The number you see in the UI next to any box (e.g. "Cost 1234.5") is the **total accumulated cost of that box and everything below it**.

**Important honesty point for your professor:** this is *not* a perfect clone of PostgreSQL's real cost engine. It deliberately leaves out index scans, parallel workers, caching effects, etc. (documented in `docs/cost_model.md`). This is good to say out loud — it shows you understand the limitation rather than overclaiming.

---

## 6. What do "Generated", "Kept", and "Pruned" mean?

These three words are the heart of the whole project (the "counting" requirement):

- **Generated** = every candidate option the optimizer *considered at all*, even ones it immediately rejected. (In the restaurant analogy: every route anyone proposed.)
- **Kept / Retained** = candidates that survived and are still "in the running" (they could still end up in the final plan, or feed into a bigger combination).
- **Pruned** = candidates that were thrown away because something provably better already existed for that same job.

**Why one isn't simply "better" at pruning than the other** — this is a subtlety your professor will likely probe:
- PostgreSQL's "kept" = paths still sitting in that table-combination's shortlist (`pathlist`) right now. A path can get kept, and *later* thrown out when an even better one shows up.
- Calcite's "kept" = the single best-known recipe for each *subset* of the query right now, plus a lot of bookkeeping entries (memo registrations) that aren't really alternative plans, just internal notes.

So the two engines don't count the exact same kind of thing — the UI and report are careful to say "recorded prune share" rather than claiming a perfectly fair race. That nuance is explicitly called out in `docs/log_schema.md` and in the UI's final comparison note.

---

## 7. Touring the website, word by word

### 7.1 Top of the page

- **"Optimizer Studio"** — the name of this tool (just a brand/title, top-left).
- **"Live planner traces"** — a status pill confirming the page is showing a *live* run, not a recorded demo video.
- **"Query optimizer explorer"** — page heading.
- **"Choose an example"** dropdown — lets you pick one of the pre-written sample SQL queries (from `queries/job/` or the simulation schema) instead of typing your own.
- **SQL query** text box — where you type/paste the SQL you want both engines to plan.
- **"▶ Run query" button** — sends your SQL to the backend and starts the live stream described in Section 4.
- **"PostgreSQL is planning…" / "Calcite is planning…"** — status text telling you which engine is currently working (PostgreSQL always goes first because Calcite needs PostgreSQL's statistics first).
- **"The trace reached its capture limit…"** — a safety message: for very large queries, the backend stops recording after a lot of events so the browser doesn't choke; the counts shown are then only for the part that was captured.
- **"Jump to final summary ↓"** — a shortcut link down to the comparison table once both engines finish.

### 7.2 Each engine's panel (PostgreSQL panel and Calcite panel look almost the same, side by side)

**Header row:**
- **"Pg" / "Ca"** — a little colored badge, just a visual label for each engine.
- **"PostgreSQL" / "Apache Calcite"** — engine name.
- **"Join search & pruning" / "Volcano exploration"** — subtitle describing what that engine is doing.
- **"Dynamic programming" / "Memo-based search"** — the one-phrase name of each engine's search *strategy* (see Section 3's analogy).

**Metric cards (the big numbers at the top of each panel):**
- PostgreSQL side: **Generated / Kept / Pruned** — defined in Section 6.
- Calcite side: **RelSets / Expressions shown / Duplicates in shown sets**
  - **RelSet** = one "slot" in Calcite's notebook for one specific *piece* of the query (e.g., "the join of tables A and B"). Every unique logical piece of the query gets its own RelSet.
  - **Expressions shown** = how many different ways-to-compute-that-piece (recipes) have been registered so far.
  - **Duplicates** = how many times a newly produced recipe turned out to be identical to one already written down, so it was merged instead of kept as a separate option.
- **"X% pruned"** meter bar — just Pruned ÷ Generated, drawn as a progress bar, for PostgreSQL.

**The Timeline / replay controls (works the same for both engines):**
- **"▶ Play replay" / "Ⅱ Pause"** — auto-advances through every decision the optimizer made, one event at a time, like a video.
- **"←" / "→" (Previous/Next decision)** — step back or forward through the recorded events one at a time, by hand.
- **Speed dropdown (1×, 2×, 4×...)** — how fast "Play" steps through events.
- **The slider** — drag to jump directly to any point in the optimizer's thought process.
- **"All sets" button** — appears once you've narrowed the replay to a single relation-set; click to go back to watching everything.
- **"X / Y" counter / "Live" / "Complete"** — tells you exactly which step you're viewing out of the total, or that the engine is still actively planning ("Live"), or that you've scrubbed all the way to the end ("Complete").
- **"Final plan" / "View final plan" link** — jump straight to the end result, skipping the replay.

**"Operator tree build"** (shown while you are mid-replay, before reaching the end):
This is a growing picture of the query plan **as it is being assembled**, piece by piece, as of whatever replay step you're looking at. Each box is one operator (a scan, a join, a filter); arrows point from the inputs *up into* the operator that consumes them — i.e. the arrow shows "this data flows into this step."

**"Final extracted plan"** (shown once replay reaches the end):
The actual plan the engine finally chose, drawn as a tree, with each box's accumulated **Cost** labeled. This is the real, executable plan — for PostgreSQL this *is* the plan PostgreSQL would really run; for Calcite it's the best plan Calcite found under this project's simplified cost model.

**"Join derivations" / "RelSet graph"** — the big node-and-arrow diagram (this is the "arrows" you specifically asked about — see Section 8 below for a full explanation).
- **"Select a set to see what survived and why."** — instruction text; click any box in the diagram.
- **"Clear selection"** — un-click/deselect.
- **"All dependencies" (Calcite only)** — toggle to show *every* arrow pointing into the selected box, not only the ones that actually matter to the chosen plan.

**"Set inspector"** (appears below the diagram once you click a box):
- Shows the chosen box's label, e.g. `{a, b}` meaning "the combination of table-alias a and table-alias b".
- **"N kept · M pruned · P pending"** — how many candidate ways to build *this specific* combination were kept/pruned/not-yet-decided.
- **"Replay this set"** button — restart the replay timeline, but zoomed into only this one combination's history.
- **"Kept paths" / "Plan alternatives"** column — clickable list of the actual candidate recipes for this combination; clicking one shows its small plan-tree preview below.
- **"Pruning decisions" / "Dropped alternatives"** column — a tally of *why* candidates got thrown away for this combination (e.g. "dominated_by_cheaper" meaning a cheaper equivalent already existed; "duplicate" meaning Calcite found the exact same recipe twice).
- **"Inspect pruned paths"** (expandable) — lets you actually click on a discarded candidate and see its tree too, along with the note of why it lost and against which cheaper rival ("dominator").

### 7.3 "Final optimizer summary" (appears once both engines finish)

This is the head-to-head scorecard. Each row, in plain words:

| Row in the table | What it tells you |
|---|---|
| **Search strategy** | Just restates the two strategies from Section 3. |
| **Join order** | The actual order in which tables got joined, written like `(a, (b, c))` — read inner-to-outer; tells you if both engines agreed on the order. |
| **Join methods** | Which physical operators were used (Hash Join, Merge Join, Nested Loop) and how many of each. |
| **Root estimated rows** | How many rows each engine *thinks* the final query result will have. |
| **Root estimated cost** | The final total "effort points" (Section 5) each engine computed for its own chosen plan — not directly comparable in absolute terms across engines, only useful to compare each engine against itself. |
| **Generated / Retained / Pruned** | The three counts from Section 6, now shown side by side, with a small caption reminding you the definitions differ per engine. |
| **Why pruned** | A breakdown of the *reasons* paths/expressions were rejected (e.g., a cheaper rival existed, it was a duplicate, or it failed a cost-bound check). |
| **Recorded prune share** | Pruned ÷ Generated as a percentage, for each engine, with the caveat note underneath. |

Below the table:
- **"Compare operators by relation set"** (expandable) — a detailed table matching up, for every table/combination that both engines touched, which scan or join operator each one chose and its estimated row count.
- **"Shared statistics, costs, and comparison limits"** (expandable) — the honest disclaimer paragraph: both engines used the same PostgreSQL statistics snapshot and cost settings, but this is a partial model (no index scans, no parallelism, etc.) — read this out loud if your professor asks "is this a fair comparison?"
- **"Saved execution benchmark"** (only shown for certain archived demo queries) — real measured run times from an earlier experiment where PostgreSQL's own plan was timed against a version of PostgreSQL forced to mimic Calcite's chosen shape — this is the Phase 2 "force the plan and measure real time" deliverable.
- **"pg_lab plan forcing"** (expandable) — explains that turning Calcite's chosen plan into something PostgreSQL will actually execute (instead of just estimating) needs an extra tool called `pg_lab`; the **"Download pg_lab SQL"** button saves a file of hint commands you'd feed to that tool.

---

## 8. What do the arrows actually mean? (the two different diagrams)

There are **two different kinds of diagrams** in this project, and their arrows mean different things — this is a common point of confusion, so be precise about it:

### A) The "Join derivations" / "RelSet graph" diagram (the wide one, organized in columns)

- Each **box** = one *combination of tables* (e.g. "just table `a`", or "`a` joined with `b`"), not one specific plan. Think of each box as a labelled drawer that may contain several candidate plans inside it.
- The columns are labelled **"Base relations"**, **"2 relations"**, **"3 relations"**, etc. — this is literally the number of tables combined so far, going left (fewer tables) to right (more tables). This mirrors PostgreSQL's level-by-level dynamic programming and Calcite's growing memo.
- An **arrow between two boxes** means: *"the bigger combination on the right was built by joining the two smaller combinations the arrow comes from."* E.g., an arrow from `{a}` and from `{b}` both pointing into `{a,b}` means "the plan for `a` and `b` together was assembled from a plan for `a` alone and a plan for `b` alone."
- Clicking a box highlights only the arrows relevant to it and dims the rest, so you can trace exactly which smaller pieces fed into the one you're inspecting.
- Color: each table gets its own color (a small colored strip on each box), so you can visually track "does this combination contain table X?" just by color, without reading every label.

### B) The "Operator tree build" / "Final extracted plan" diagram (the narrow tree, one box per operator)

- Each **box** here is one actual **physical operator** in a *real* plan — e.g. "Seq Scan on movie_info", "Hash Join", "Sort".
- An **arrow** here means **data flow**: the arrow points from a child operator *up into* its parent — i.e. "rows produced by this box are consumed by the box the arrow points to." This is the classic way database query plans are drawn (sometimes you'll see it drawn upside down elsewhere, with scans at the bottom feeding joins above them — same idea here, just always drawn left children → right parent).
- The small **"Cost ..."** text under each box is that box's running total cost (Section 5), already including everything that feeds into it.
- The text under the operator name (e.g. table names, or "Hash Join") tells you *which tables* that box represents, which is also reflected by its colored border matching the table-color legend from diagram A.

So, in one sentence: **diagram A's arrows show how bigger table-combinations are built from smaller ones (the search process); diagram B's arrows show how data actually flows through the one final chosen plan (the execution order).**

---

## 9. "Zero to hero" — a script you can literally say out loud

1. "This project compares how two different database query optimizers — PostgreSQL and Apache Calcite — decide the cheapest way to run a SQL query."
2. "A query optimizer can't try every possible plan, because the number of possibilities explodes as you add more tables — so each optimizer uses a *search strategy* to avoid wasting time on bad options. We're measuring and visualizing exactly how each strategy throws options away."
3. "PostgreSQL builds plans bottom-up, table by table, and discards any plan that's clearly worse than one it already has for the same set of tables — that's called dominance pruning."
4. "Calcite keeps one shared notebook of every way to compute every piece of the query, merges exact duplicates, and tracks the best-known recipe for each piece — rules keep generating new candidate recipes until nothing cheaper is found."
5. "To make the comparison fair, we feed both optimizers the *same* PostgreSQL table statistics and the *same* cost formulas, so differences in their final plans come from their search strategy, not from different information."
6. "When you type a SQL query and click Run, the backend actually runs that query's planning phase on a real, specially patched PostgreSQL server, and on a real Calcite Java program, and streams every single decision they make back to this web page live."
7. "The diagram with columns shows the search process: each box is a combination of tables, and arrows show how bigger combinations were assembled from smaller ones."
8. "The narrow tree diagram shows the actual final plan: each box is a real operation like a scan or a join, and arrows show the direction data flows."
9. "At the bottom, the Final optimizer summary tells you, honestly, which engine kept more of its candidates versus throwing them away — with a clear caveat that 'generated/kept/pruned' is defined slightly differently for each engine, which is an inherent limit of comparing two different algorithms."
10. "Phase 2 of the project goes one step further: instead of just estimating cost, we used `pg_lab` to literally force PostgreSQL to execute the plan shape that Calcite picked, and timed it for real, to see whether Calcite's 'on paper' choice is actually fast in practice."

---

## 10. Quick glossary (A–Z)

| Term | Plain-English meaning |
|---|---|
| **Add path / `add_path()`** | The PostgreSQL function every candidate way-to-access-data passes through; it's the exact checkpoint where PostgreSQL decides to keep or throw away a candidate. |
| **Alias** | A short nickname for a table in the query, e.g. `t` for `title`. |
| **Candidate** | One specific proposed way to compute something (a specific plan fragment), as opposed to a RelSet which groups many candidates for the same job. |
| **Chosen plan** | The single plan the optimizer finally decided to use. |
| **Cost** | A made-up "effort score" used to compare plans; lower is better; not real seconds (see Section 5). |
| **Dominance / dominated_by** | "This candidate is strictly worse than another one we already have, in every way that matters, so we can safely delete it." |
| **Dynamic programming (DP)** | Solve a big problem by solving and reusing solutions to smaller sub-problems — PostgreSQL's core strategy. |
| **EXPLAIN** | PostgreSQL's command to show you the plan (and optionally measured runtime) it would use/used for a query. |
| **Generated / Kept (Retained) / Pruned** | See Section 6. |
| **Hash Join** | A join method: build a quick lookup table from one side, then stream through the other side checking matches against it. |
| **JOB (Join Order Benchmark)** | A well-known standard set of test queries (on a movie-database schema) researchers use to study join ordering; this project's `queries/job/` files come from it. |
| **Join order** | The sequence in which tables get combined, e.g. "join a and b first, then join the result with c." |
| **Level** | How many tables have been combined so far (level 1 = single tables, level 2 = pairs, etc.). |
| **Memo (RelSet / RelSubset)** | Calcite's shared notebook; a RelSet is one "slot" for a specific logical piece of the query, a RelSubset is that slot narrowed to one particular physical property (like sort order). |
| **Merge Join** | A join method where both sides are already sorted by the join key and get walked together like a zipper. |
| **Nested Loop Join** | A join method: for every row on one side, scan the other side looking for matches — simple but can be slow on large tables. |
| **Operator** | One step in a plan: a scan, a join, a filter, a sort, etc. |
| **pg_lab** | An external tool used in Phase 2 to force real PostgreSQL to execute a specific plan shape (instead of letting PostgreSQL choose its own), so we can time it for real. |
| **Plan tree** | The full query plan drawn as a tree of operators. |
| **RelNode** | Calcite's name for one node/expression inside its planning memo. |
| **Rule (Calcite)** | A rewrite recipe Calcite applies to generate new candidate expressions, e.g. "you may swap the two sides of a join." |
| **Scan** | Reading rows directly from a table. |
| **System-R** | The 1979 research paper/approach that PostgreSQL's join planner is based on. |
| **Volcano / Cascades** | The research approach (memo + rules + cost-based pruning) that Calcite's planner is based on. |

---

## 11. Where to point your professor if they want proof, not just explanation

- `agent.md` — the original assignment/plan this whole project was built to satisfy.
- `docs/log_schema.md` — the exact, frozen definition of every logged event and why generated/retained/pruned differ per engine (this *is* the honesty document).
- `docs/cost_model.md` — the exact cost formulas used and their explicitly stated limits.
- `data/results/*.csv` and `report/REPORT.md` — the actual numbers computed from real runs, not invented.
- `backend/server.py` — the backend code that really talks to PostgreSQL and Calcite per request.
- `src/main/java/org/example/JobCalciteRunner.java` — the actual Calcite program being driven.
- `ui/live-app/src/` — the website source code referenced throughout Section 7.
