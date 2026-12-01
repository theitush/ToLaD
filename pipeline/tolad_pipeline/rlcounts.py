"""The reptiles' numbers of mature individuals in their IUCN Red List assessments (ToLaD#623): the search download's
`PopulationSize.range`, written as cited counts to pipeline/reptile_counts_redlist.toml, the table the amniote build
reads beside #578's (reptcounts.load, reptcounts.join).

    uv run python -I -m tolad_pipeline.rlcounts [--raw data/raw]      (make reptile-counts-redlist)

The download (`ZIP`, SOURCE.txt beside it) is Ita's, by request to an IUCN account, under IUCN's Terms and Conditions of
Use: it is read in place and never copied; only each species' figure, its year and its citation go into the repo, as
for the mammals' IUCN 2026 range codes (SOURCES.md). Not run by the build: the build reads the committed table.

The rules, one each, applied to every row alike:
- What it counts: mature individuals (the Red List's `PopulationSize`), used as the assessment gives it, not converted
  to all ages (#578: no cited rule for it exists).
- The figure as the Red List gives it: "N" is N; "A-B" is the range, its geometric middle the number (reptcounts.load,
  as #578's ranges); "A-B, C" is the range with the assessors' best estimate C as the number.
- A range from 0 is read from 1: a species the Red List does not call Extinct has at least one.
- A bound: a single figure the assessment's own population or rationale text gives as a bound ("exceeds 100,000",
  "more than 20,000", "at least 10,000"; "fewer than 1,000" for 999 or 1,000) is that bound, said on the card
  ("mature individuals (at least)") and graded D (#578's grade for a rough bound). An open range in the field itself
  (">10000", "<250") is the same bound. Its error is the narrowest a published count has (reptcounts.load).
- Held out (stays unknown, listed with why): an Extinct species' 0 (a lost species, not a count of the living); and a
  Least Concern or Near Threatened species whose single figure is one of the Red List's own population thresholds
  (criteria C and D: 50, 250, 1,000, 2,500, 10,000 mature individuals): the bound the assessors say it is not below,
  not a count (the black caiman's "10000" over 7 million km2, which #578 also left out).
- `year` is the assessment's (the year it was published, as #578's Red List rows); the year the population was
  estimated, when the Red List gives one, is in `note`, and an estimate more than 10 years before its assessment is
  flagged `stale` (audit.py's #174 rule), listed, not held.
- Its source: the assessment, its assessors and DOI as the Red List cites it; `url` the species' Red List page.
"""

from __future__ import annotations

import argparse
import csv
import html
import io
import math
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ZIP = "redlist/search-2026-12-01-reptilia/73d6fd62-55ce-47da-81bd-e5d373dec8d9.zip"
OUT = Path(__file__).resolve().parents[1] / "reptile_counts_redlist.toml"
THRESHOLDS = (50, 250, 1_000, 2_500, 10_000)  # IUCN Categories and Criteria v3.1, criteria C and D's population bounds
NOT_THREATENED = ("LC", "NT")
STALE_YR = 10  # audit.py's #174 rule: a count more than 10 years before the figure it stands for
FIELD = re.compile(r"^(?P<op>[<>≤≥]?)(?P<a>\d+)(?:-(?P<b>\d+))?(?:,(?P<c>\d+))?$")
NUM = r"(\d{1,3}(?:[ ,]\d{3})+|\d+(?:\.\d+)?)(\s*million)?"
QUAL = r"(?:about |approximately |roughly |an estimated |c\. ?|ca\. ?)?"
NOT = r"(?:not|unlikely to|never)"  # "may not exceed 200", "unlikely to exceed 500": an upper bound
LOWER = re.compile(r"(?<!no )(?<!not )(?<!unlikely to )(?<!never )"
                   r"(?:more than|exceeds?|exceeding|at least|over|greater than|in excess of|>|≥)\s*" + QUAL + NUM, re.I)
UPPER = re.compile(r"(?:fewer than|less than|no more than|maximum of|at most|up to|" + NOT + r" exceed|<|≤)\s*" + QUAL
                   + NUM, re.I)


def _val(num: str, mil: str | None) -> float:
    v = float(re.sub(r"[ ,]", "", num))
    return v * 1e6 if mil else v


def plain(s: str) -> str:
    """An assessment's text field without its HTML."""
    return " ".join(re.sub(r"<[^>]+>", " ", html.unescape(s or "")).split())


def bound(n: int, text: str) -> tuple[str | None, str | None]:
    """('at least' | 'at most' | None, the passage): a single figure the text gives as a bound (module docstring)."""
    lo = [m for m in LOWER.finditer(text) if _val(m.group(1), m.group(2)) == n]
    hi = [m for m in UPPER.finditer(text) if _val(m.group(1), m.group(2)) in (n, n + 1)]
    if bool(lo) == bool(hi):  # neither, or both (the text says both ways: no bound read)
        return None, None
    m = (lo or hi)[0]
    a, b = max(0, m.start() - 60), min(len(text), m.end() + 40)
    passage = ("..." if a else "") + text[a:b].strip() + ("..." if b < len(text) else "")
    return ("at least" if lo else "at most"), passage


def parse(field: str) -> dict:
    """PopulationSize.range -> {n?, lo?, hi?, op?}: "N", "A-B", "A-B, C", ">N" / "<N" (module docstring)."""
    m = FIELD.match(field.replace(" ", ""))
    if m is None:
        raise ValueError(f"PopulationSize.range {field!r}: not a figure, a range or a range with its best estimate")
    a, b, c = (int(m.group(k)) if m.group(k) else None for k in "abc")
    if b is None:
        return {"n": a, "op": {">": "at least", "≥": "at least", "<": "at most", "≤": "at most"}.get(m.group("op"))}
    if m.group("op") or not a <= b or (c is not None and not a <= c <= b):
        raise ValueError(f"PopulationSize.range {field!r}: a range out of order")
    return {"lo": a, "hi": b, **({"n": c} if c is not None else {})}


def read(zpath: Path) -> list[dict]:
    """Every species with a PopulationSize.range: the field, its assessment's category, year and texts, its credits."""
    csv.field_size_limit(1 << 30)
    with zipfile.ZipFile(zpath) as z:
        def rows(name: str):
            return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8"))
        aof = {r["assessmentId"]: r for r in rows("all_other_fields.csv") if r["PopulationSize.range"].strip()}
        ass = {r["assessmentId"]: r for r in rows("assessments.csv") if r["assessmentId"] in aof}
        doi = {r["assessmentId"]: r["doi"] for r in rows("dois.csv") if r["assessmentId"] in aof}
        who = {r["assessmentId"]: r["full"] for r in rows("credits.csv")
               if r["assessmentId"] in aof and r["type"] == "RedListAssessors"}
    out = []
    for aid, f in aof.items():
        a = ass[aid]
        out.append({"species": f["scientificName"].strip(), "taxon": int(f["internalTaxonId"]), "assessment": int(aid),
                    "field": f["PopulationSize.range"].strip(), "estimated": f["YearOfPopulationEstimate.value"].strip(),
                    "category": a["redlistCategory"].strip(), "year": int(a["yearPublished"]),
                    "text": plain(a["population"]) + " " + plain(a["rationale"]), "doi": doi.get(aid, ""),
                    "assessors": who.get(aid, "").strip()})
    return sorted(out, key=lambda r: r["species"])


def cite(r: dict) -> str:
    """The assessment as the Red List asks to be cited: its assessors, year, name, code and DOI."""
    m = re.search(r"RLTS\.(T\d+A\d+)", r["doi"])
    code = m.group(1) if m else f"T{r['taxon']}A{r['assessment']}"
    d = re.sub(r"^https?://(?:dx\.)?doi\.org/", "", r["doi"])
    return (f"{r['assessors'] or 'IUCN'} ({r['year']}). {r['species']}. The IUCN Red List of Threatened Species "
            f"{r['year']}: e.{code}." + (f" doi:{d}" if d else ""))


def row(r: dict) -> dict:
    """One table row (reptcounts.FIELDS), or one held out (`held`, why)."""
    p = parse(r["field"])
    flags: list[str] = []
    notes: list[str] = []
    out = {"species": r["species"], "counts": "mature individuals", "scope": "global", "year": r["year"],
           "grade": "C", "kind": "estimate", "cite": cite(r),
           "url": f"https://www.iucnredlist.org/species/{r['taxon']}/{r['assessment']}",
           "quote": f"PopulationSize.range: {r['field']}" + (f"; YearOfPopulationEstimate: {r['estimated']}"
                                                              if r["estimated"] else ""),
           "category": r["category"]}
    if r["category"] == "EX" or max(p.get("n", 0), p.get("hi", 0)) == 0:
        return {**out, "held": f"the Red List calls it {r['category']}: its {r['field']} says it is gone, not how many "
                               "live"}
    if "lo" in p:
        lo, hi = p["lo"], p["hi"]
        if lo == 0:
            lo = 1
            flags.append("from 0")
            notes.append("its range from 0 read from 1 (a species the Red List does not call Extinct has at least one)")
        out.update(lo=lo, hi=hi)
        if "n" in p:
            out["n"] = max(p["n"], lo)
            notes.append(f"{p['n']:,} the assessors' best estimate within the range")
        else:
            notes.append("the range's geometric middle the number")
    else:
        n = p["n"]
        if r["category"] in NOT_THREATENED and n in THRESHOLDS:
            return {**out, "n": n, "held": f"{r['category']} with {n:,}, one of the Red List's own population "
                                           "thresholds (criteria C and D): the bound the assessors say it is not "
                                           "below, not a count"}
        op, passage = (p["op"], None) if p.get("op") else bound(n, r["text"])
        out["n"] = n
        if op:
            out["counts"] = f"mature individuals ({op})"
            out["grade"] = "D"
            flags.append(f"bound: {op}")
            notes.append(f"a bound: {op} {n:,}" + (f", as its assessment says: \"{passage}\"" if passage else ""))
    if r["estimated"]:
        notes.append(f"the population estimated in {r['estimated']}")
        if r["year"] - int(r["estimated"]) > STALE_YR:
            flags.append(f"stale: estimated {r['estimated']}, assessed {r['year']}")
    if out.get("n", math.sqrt(out.get("lo", 1) * out.get("hi", 1))) < 10:
        flags.append("under 10")
    out["note"] = "The Red List's number of mature individuals (PopulationSize), " + "; ".join(notes) + "."
    if flags:
        out["flags"] = flags
    return out


def toml_str(v) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, list):
        return "[" + ", ".join(toml_str(x) for x in v) + "]"
    s = str(v).replace("\\", "\\\\").replace('"', '\\"')
    return '"' + re.sub(r"[\x00-\x1f]", " ", s) + '"'


ORDER = ("species", "n", "lo", "hi", "counts", "scope", "year", "grade", "kind", "category", "cite", "url", "quote",
         "note", "flags", "held")

HEADER = """\
# The reptiles' numbers of mature individuals in their IUCN Red List assessments (ToLaD#623). WRITTEN BY
# `make reptile-counts-redlist` (tolad_pipeline/rlcounts.py, whose docstring has the rules) from the Red List search
# download for Reptilia, data/raw/redlist/search-2026-12-01-reptilia/ (Ita, 2026-12-01; not in the repo: IUCN's terms
# forbid redistributing it): only each species' figure, its year and citation are here. Do not edit by hand.
#
# Read by the amniote build beside pipeline/reptile_counts.toml (#578), keyed by the Red List's name and joined to our
# species by the reptiles' name matching (amniotes.red_list_names, reptcounts.join). A #578 row that is itself a Red List
# assessment read through a summary gives way to the assessment's own figure here; a #578 row from a study of the
# species (a survey, a stock assessment, a status review) stays: it is the more specific.
#
# {n} species have the field; {used} rows give a count, {held} are held out (`held`: why). `flags` mark what a reader
# should know (a bound, a range from 0, an estimate more than 10 years older than its assessment, a count under 10).
"""


def write(rows: list[dict], path: Path = OUT) -> None:
    held = sum(1 for r in rows if "held" in r)
    parts = [HEADER.format(n=len(rows), used=len(rows) - held, held=held)]
    for r in rows:
        parts.append("\n[[count]]\n" + "".join(f"{k} = {toml_str(r[k])}\n" for k in ORDER if k in r))
    path.write_text("".join(parts), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--raw", type=Path, default=ROOT / "data" / "raw")
    ap.add_argument("--out", type=Path, default=OUT)
    a = ap.parse_args(argv)
    rows = [row(r) for r in read(a.raw / ZIP)]
    write(rows, a.out)
    held = [r for r in rows if "held" in r]
    print(f"{a.out}: {len(rows)} species, {len(rows) - len(held)} counted, {len(held)} held", file=sys.stderr)
    for r in rows:
        if "held" in r or r.get("flags"):
            print(f"  {r['species']}: {r.get('held') or '; '.join(r['flags'])}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
