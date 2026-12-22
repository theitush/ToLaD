"""The year a species lost since 1500 CE was last seen, as its IUCN Red List assessment gives it (ToLaD#624; the
birds', from Cooke et al. 2023, below): the `yearLastSeen` field of the Red List search downloads, written to
pipeline/last_seen_redlist.toml, the table every tree's build reads (merge.lost_end: a leaf a list marks lost ends
there; with no year, at its own last fossil brought forward to 1500 CE, else a century ago).

    uv run python -I -m tolad_pipeline.lastseen [--raw data/raw]      (make last-seen-redlist)

The downloads (`ZIPS`, SOURCE.txt beside each: the mammals', ToLaD#507, and the reptiles', ToLaD#623) are Ita's, by
request to an IUCN account, under IUCN's Terms and Conditions of Use: read in place, never copied; only each species'
field, the year read from it and its assessment's citation go into the repo. Not run by the build: the build reads the
committed table.

The birds (`read_birds`, ToLaD#636; no Red List bird download): Cooke et al. 2023's table of the extinct birds (CC BY
4.0, data/raw/amniotes/cooke2023/bird.csv, `make fetch-amniotes`), written to pipeline/last_seen_birds.toml by

    uv run python -I -m tolad_pipeline.lastseen --birds           (make last-seen-birds)

Its year is the latest it allows, as below: `ext_date_max` (the extinction's, by observation; "1726-1761" is 1761), or
`year_last_recorded` for a species it has as possibly extinct. A bird it gives neither has no row. Its names are
BirdLife's of its day: each row's `synonyms` are the names the other checklists give the same species, from IOC 15.2's
comparison of the lists (IOC_15.2_vs_other_lists.xlsx, one row a species).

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
BIRDS = "amniotes/cooke2023/bird.csv"
CROSSWALK = "amniotes/ioc/IOC_15.2_vs_other_lists.xlsx"
OUT_BIRDS = Path(__file__).resolve().parents[1] / "last_seen_birds.toml"
CITE_BIRDS, URL_BIRDS = "Cooke et al. 2023", "https://doi.org/10.1038/s41467-023-43445-2"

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


def bird_field(r: dict) -> tuple[str, int] | None:
    """A Cooke et al. row's date as it gives it, and its latest year (module docstring), or None."""
    lo, hi, last = (r[k].strip() for k in ("ext_date_min", "ext_date_max", "year_last_recorded"))
    if hi not in ("", "NA"):
        return (hi if lo in ("", "NA", hi) else f"{lo}-{hi}"), int(hi)
    return (last, int(last)) if last not in ("", "NA") else None


def crosswalk(rows) -> dict[str, set[str]]:
    """Each species name of IOC's comparison of the checklists -> every name its row's lists give that species; a name
    two rows hold (one list's lump, a homonym) names neither."""
    it = iter(rows)
    head = [str(x or "") for x in next(it)]
    cols = [i for i, h in enumerate(head) if i in (1, 4) or i > 5 and i < head.index("Family IOC 15.2")
            and not h.startswith("Group")]
    out: dict[str, set[str] | None] = {}
    for r in it:
        if r[2] != "species":
            continue
        names = {" ".join(str(r[i]).split()) for i in cols if r[i]}
        names = {n for n in names if n.count(" ") == 1}
        for n in names:
            out[n] = None if n in out else names
    return {n: s for n, s in out.items() if s}


def read_birds(raw: Path) -> list[dict]:
    """Every bird Cooke et al. 2023 give a last year, with its names in the other checklists."""
    import openpyxl
    best: dict[str, tuple[str, int]] = {}
    with open(raw / BIRDS, encoding="latin-1", newline="") as f:
        for r in csv.DictReader(f):
            d, sp = bird_field(r), " ".join(r["species"].split())
            if d and (sp not in best or d[1] > best[sp][1]):  # (one row an archipelago)
                best[sp] = d
    xw = crosswalk(openpyxl.load_workbook(raw / CROSSWALK, read_only=True).worksheets[0].iter_rows(values_only=True))
    out = []
    for sp, (field, y) in best.items():
        row = {"species": sp, "year": y, "field": field, "cite": CITE_BIRDS, "url": URL_BIRDS}
        syn = sorted(n for n in xw.get(sp, ()) if n != sp and n not in best and n in xw)
        if syn:
            row["synonyms"] = syn
        out.append(row)
    return out


ORDER = ("species", "year", "field", "category", "assessed", "cite", "url", "doi", "synonyms")
HEADER_BIRDS = """\
# The year each lost bird was last seen (ToLaD#636), from Cooke, R., Sayol, F., Andermann, T. et al. (2023).
# Undiscovered bird extinctions obscure the true magnitude of human-driven extinction waves. Nature Communications 14:
# 8116, doi:10.1038/s41467-023-43445-2; data doi:10.5281/zenodo.10014585 (CC BY 4.0). WRITTEN BY `make last-seen-birds`
# (tolad_pipeline/lastseen.py, whose docstring has the rule). Do not edit by hand.
#
# Read by the build beside last_seen_redlist.toml (merge.lost_end): a bird a list marks lost since 1500 CE ends at `year`.
#
# {n} species.
"""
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


def write(rows: list[dict], path: Path = OUT, header: str = HEADER) -> None:
    dated = sum(1 for r in rows if "year" in r)
    parts = [header.format(n=len(rows), dated=dated, undated=len(rows) - dated)]
    for r in rows:
        parts.append("\n[[seen]]\n" + "".join(f"{k} = {toml_str(r[k])}\n" for k in ORDER if k in r))
    path.write_text("".join(parts), encoding="utf-8")


@cache
def load(paths: tuple[Path, ...] = (OUT, OUT_BIRDS)) -> dict[str, dict]:
    """Name (a table's own, then its synonyms where no row holds them as its own) -> row: the Red List's mammals and
    reptiles, Cooke et al.'s birds."""
    import tomllib
    rows = [r for p in paths for r in tomllib.loads(p.read_text(encoding="utf-8")).get("seen", [])]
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
    ap.add_argument("--birds", action="store_true", help="the birds' table (Cooke et al. 2023), not the Red List's")
    ap.add_argument("--out", type=Path)
    a = ap.parse_args(argv)
    rows = sorted(read_birds(a.raw) if a.birds else (r for z in ZIPS for r in read(a.raw / z)),
                  key=lambda r: r["species"])
    out = a.out or (OUT_BIRDS if a.birds else OUT)
    write(rows, out, HEADER_BIRDS if a.birds else HEADER)
    print(f"{out}: {len(rows)} species, {sum(1 for r in rows if 'year' in r)} with a year", file=sys.stderr)
    for r in rows:
        print(f"  {r.get('category', ''):2} {r.get('year', '-'):>4}  {r['species']}: {r['field']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
