#!/usr/bin/env python3
"""Compare cardinalities using only PostgreSQL and Calcite JSONL files."""
import csv, json, statistics
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
QUERIES = ("1a", "2a", "3a")


def load(path): return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
def canonical(value): return "{" + ",".join(sorted(x.strip().lower() for x in value.strip("{}").split(",") if x.strip())) + "}"


def main():
    rows=[]
    for q in QUERIES:
        pg, ca = load(ROOT/"data/logs"/f"pg_{q}.jsonl"), load(ROOT/"data/logs"/f"calcite_{q}.jsonl")
        pg_est={}
        for r in pg:
            if r["event"] not in ("generated","retained","chosen"): continue
            s=canonical(r["set"]); level=r["level"]
            if level==1 and r["op"]=="SeqScan":
                base=r["extra"].get("base_rows")
                if base is not None: pg_est[("base",s)]=base
                if r["rows"] is not None and base is not None and r["rows"] < base:
                    pg_est.setdefault(("filtered",s),[]).append(r["rows"])
            elif level>1 and r["event"]=="retained" and not r["extra"].get("snapshot"):
                pg_est.setdefault(("join",s),[]).append(r["rows"])
        pg_est={k:(statistics.median(v) if isinstance(v,list) else v) for k,v in pg_est.items()}
        ca_values={}
        for r in ca:
            if r["event"] not in ("generated", "chosen") or r["rows"] is None: continue
            s=canonical(r["set"])
            op=r["op"]
            if r["level"]==1 and op=="JdbcTableScan": ca_values.setdefault(("base",s),[]).append(r["rows"])
            elif r["level"]==1 and op in ("EnumerableCalc","LogicalCalc","EnumerableFilter","LogicalFilter"):
                ca_values.setdefault(("filtered",s),[]).append(r["rows"])
            elif r["level"]>1 and "Join" in op:
                ca_values.setdefault(("join",s),[]).append(r["rows"])
        ca_est={k:statistics.median(v) for k,v in ca_values.items()}
        for kind,s in sorted(pg_est):
            p=pg_est[(kind,s)]; c=ca_est.get((kind,s)); diff=abs(p-c)/abs(p)*100 if c is not None and p else None
            why = ("No matching Calcite relation set appears in this query's log." if c is None else
                   "PG cardinality injection is not active; Calcite native filter/join heuristics remain." if diff is None or diff>10 else
                   "")
            rows.append(dict(query=q,alias_set=s,node=kind,pg_estimated_rows=p,calcite_estimated_rows=c,
                             percent_difference=diff,over_10_percent="unknown" if diff is None else "yes" if diff>10 else "no",
                             reason=why))
    out=ROOT/"data/results/estimates_alignment.csv"; out.parent.mkdir(exist_ok=True,parents=True)
    with out.open("w",newline="") as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
    print(f"wrote {out} ({len(rows)} scan/filter/join-set comparisons from JSONL only)")

if __name__=="__main__": main()
