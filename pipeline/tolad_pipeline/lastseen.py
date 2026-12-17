"""The year a species lost since 1500 CE was last seen, as its IUCN Red List assessment gives it (ToLaD#624): the
`yearLastSeen` field of the Red List search downloads, written to pipeline/last_seen_redlist.toml, the table every
tree's build reads (merge.lost_end: a leaf a list marks lost ends there; with no year, at its own last fossil
brought forward to 1500 CE, else a century ago).

    uv run python -I -m tolad_pipeline.lastseen [--raw data/raw]      (make last-seen-redlist)

The downloads (`ZIPS`, SOURCE.txt beside each: the mammals', ToLaD#507, and the reptiles', ToLaD#623) are Ita's, by
request to an IUCN account, under IUCN's Terms and Conditions of Use: read in place, never copied; only each species'
field, the year read from it and its assessment's citation go into the repo. No bird download: a lost bird keeps the
century-ago end. Not run by the build: the build reads the committed table.

The rule (`year`), one for every row: the band ends at the latest year the field's **first date** allows.
- The first date in reading order: the Red List writes the confirmed record first and a later, unconfirmed one after it
  ("1935 (confirmed); 1975 (unconfirmed)" is 1935; "1874 (with certainty); observations from the 1890s" is 1874).
- A date is a year ("1768", "27 August 2009", "c. 1900", "around 1700"), a range ("1799-1800", "1464–1636",
  "1969/70"), a decade ("1930s", "early 1950s") or a century ("19th Century", "late nineteenth century"); its latest
  year is the year itself, the range's end, the decade's or century's last year, or for "early" / "mid" / "late" the
  end of its first, middle or last third ("early 1950s" 1953, "early 18th century" 1733, "mid-19th Century" 1866).
  A species outlives its last sighting, so the band ends at the latest year the field allows, never the earliest.
- "before 1874" / "pre 1658" is that year; "post-1500" / "after 1550" bounds it from below only and dates nothing.
- A field with no date ("known only from recent fossil deposits", "uncertain", "Quaternary", "N/A") gives no year:
  the leaf ends at its own last fossil, brought forward to 1500 CE where older, else a century ago
  (`merge.lost_end`).
"""

from __future__ import annotations

import argparse
import csv
import io
import re
import sys
import zipfile
from functools import cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ZIPS = ("redlist/search-2026-11-17/bb932246-d11d-47af-9f8c-0912eabf1f5a.zip",  # mammals (ToLaD#507)
        "redlist/search-2026-12-01-reptilia/73d6fd62-55ce-47da-81bd-e5d373dec8d9.zip")  # reptiles (ToLaD#623)
OUT = Path(__file__).resolve().parents[1] / "last_seen_redlist.toml"

_ORD = {"sixteenth": 16, "seventeenth": 17, "eighteenth": 18, "nineteenth": 19, "twentieth": 20, "twenty-first": 21}
_PART = r"(?:(?P<{0}>early|mid|late)[- ]?)?"
DATE = re.compile(
    r"(?P<lower>post|after)?[- ]?(?:"
    + _PART.format("cp") + r"(?:(?P<cn>\d{2})(?:st|nd|rd|th)|(?P<cw>" + "|".join(_ORD) + r"))[- ]century"
    + r"|" + _PART.format("dp") + r"(?P<dec>1[5-9]\d|20[0-2])0'?s"
    + r"|(?P<ra>1[0-9]\d\d|20[0-2]\d)\s*(?:-|–|/|to)\s*(?P<rb>1[0-9]\d\d|20[0-2]\d|\d\d)\b"
    + r"|(?P<y>1[0-9]\d\d|20[0-2]\d)\b)", re.I)
# a century or decade's first, middle or last third ends here (years after its start)
THIRD_END = {None: 1.0, "early": 1 / 3, "mid": 2 / 3, "late": 1.0}


def year(field: str) -> int | None:
    """The latest year the field's first date allows, or None (module docstring)."""
    for m in DATE.finditer(field or ""):
        if m.group("lower"):
            continue  # "post-1500": a lower bound, no end
        if m.group("cn") or m.group("cw"):
            c = int(m.group("cn")) if m.group("cn") else _ORD[m.group("cw").lower()]
            return (c - 1) * 100 + round(99 * THIRD_END[(m.group("cp") or "").lower() or None])
        if m.group("dec"):
            return int(m.group("dec")) * 10 + round(9 * THIRD_END[(m.group("dp") or "").lower() or None])
        if m.group("ra"):
            a, b = m.group("ra"), m.group("rb")
            return int(a[: 4 - len(b)] + b) if len(b) < 4 else int(b)
        return int(m.group("y"))
    return None


def read(zpath: Path) -> list[dict]:
    """Every species whose assessment has a yearLastSeen: the field, its category and assessment, its synonyms."""
    csv.field_size_limit(1 << 30)
    with zipfile.ZipFile(zpath) as z:
        def rows(name: str):
            return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8"))
        ass = [r for r in rows("assessments.csv") if r["yearLastSeen"].strip()]
        ids = {r["internalTaxonId"] for r in ass}
        syn: dict[str, list[str]] = {}
        for r in rows("synonyms.csv"):
            if r["internalTaxonId"] in ids and r["genusName"] and r["speciesName"] and not r["infraType"]:
                b = f"{r['genusName'].strip()} {r['speciesName'].strip()}"
                if b != r["scientificName"].strip():
                    syn.setdefault(r["internalTaxonId"], []).append(b)
        doi = {r["assessmentId"]: r["doi"] for r in rows("dois.csv") if r["internalTaxonId"] in ids}
    out = []
    for r in ass:
        tid, aid = r["internalTaxonId"], r["assessmentId"]
        f = " ".join(r["yearLastSeen"].split())
        row = {"species": r["scientificName"].strip(), "field": f, "category": r["redlistCategory"].strip(),
               "assessed": int(r["yearPublished"]), "url": f"https://www.iucnredlist.org/species/{tid}/{aid}",
               "doi": re.sub(r"^https?://(?:dx\.)?doi\.org/", "", doi.get(aid, ""))}
        y = year(f)
        if y is not None:
            row["year"] = y
        if syn.get(tid):
            row["synonyms"] = sorted(set(syn[tid]))
        out.append(row)
    return out


ORDER = ("species", "year", "field", "category", "assessed", "url", "doi", "synonyms")
HEADER = """\
# The year each species was last seen, as its IUCN Red List assessment gives it (`yearLastSeen`; ToLaD#624). WRITTEN
# BY `make last-seen-redlist` (tolad_pipeline/lastseen.py, whose docstring has the rule that reads `year` from `field`)
# from Ita's Red List search downloads for the mammals (data/raw/redlist/search-2026-11-17/) and the reptiles
# (data/raw/redlist/search-2026-12-01-reptilia/); not in the repo: IUCN's terms forbid redistributing them. Only each
# species' field, the year read from it and its assessment are here. Do not edit by hand.
#
# Read by every tree's build (merge.assign_bands): a leaf a list marks lost since 1500 CE ends at `year`, found by its
# name, an alternative name or the Red List's synonyms; with no `year`, or no row, at its own last fossil brought
# forward to 1500 CE, else a century ago (merge.lost_end).
#
# {n} species have the field; {dated} give a year, {undated} do not.
"""


def toml_str(v) -> str:
    if isinstance(v, list):
        return "[" + ", ".join(toml_str(x) for x in v) + "]"
    if isinstance(v, int):
        return str(v)
    return '"' + str(v).replace("\\", "\\\\").replace('"', '\\"') + '"'


def write(rows: list[dict], path: Path = OUT) -> None:
    dated = sum(1 for r in rows if "year" in r)
    parts = [HEADER.format(n=len(rows), dated=dated, undated=len(rows) - dated)]
    for r in rows:
        parts.append("\n[[seen]]\n" + "".join(f"{k} = {toml_str(r[k])}\n" for k in ORDER if k in r))
    path.write_text("".join(parts), encoding="utf-8")


@cache
def load(path: Path = OUT) -> dict[str, dict]:
    """Name (the Red List's, then its synonyms where no row holds them as its own) -> row."""
    import tomllib
    rows = tomllib.loads(path.read_text(encoding="utf-8")).get("seen", [])
    out = {r["species"]: r for r in rows}
    for r in rows:
        for s in r.get("synonyms", ()):
            out.setdefault(s, r)
    return out


def find(names) -> dict | None:
    """The row for the first of `names` (a leaf's name, then its alternative names) the table holds, or None."""
    t = load()
    return next((t[n] for n in names if n and n in t), None)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--raw", type=Path, default=ROOT / "data" / "raw")
    ap.add_argument("--out", type=Path, default=OUT)
    a = ap.parse_args(argv)
    rows = sorted((r for z in ZIPS for r in read(a.raw / z)), key=lambda r: r["species"])
    write(rows, a.out)
    print(f"{a.out}: {len(rows)} species, {sum(1 for r in rows if 'year' in r)} with a year", file=sys.stderr)
    for r in rows:
        print(f"  {r['category']:2} {r.get('year', '-'):>4}  {r['species']}: {r['field']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
