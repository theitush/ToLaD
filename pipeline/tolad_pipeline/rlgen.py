"""The reptiles' generation lengths in their IUCN Red List assessments (ToLaD#630): the search download's
`GenerationLength.range`, written to pipeline/generation_length_redlist.toml, the table the amniote build reads
(traits.py). 407 of the download's 10,371 species have the field.

    uv run python -I -m tolad_pipeline.rlgen [--raw data/raw]      (make generation-length-redlist)

The download (`rlcounts.ZIP`, SOURCE.txt beside it) is Ita's, under IUCN's Terms and Conditions of Use: it is read in
place and never copied; only each species' field, the years read from it and its assessment go into the repo, as for
the counts (rlcounts.py) and the years last seen (lastseen.py). Not run by the build: the build reads the table.

One parsing rule, every row alike (`years`): the field is "N", "A-B" or "A-B,C" years, as the Red List's form takes
it; "N" is N, "A-B" is the middle of the range, "A-B,C" is C, the assessors' best estimate within it. Words after the
figure ("42 years (by analogy with A. radiata)") stay in `field`, as written. Held out (`held`, why), the species
keeping the assumed figure: a range from 0 ("0-1,.5"): the parents' mean age is never 0, so the field is not a
generation length as entered.
"""

from __future__ import annotations

import argparse
import csv
import io
import re
import sys
import zipfile
from pathlib import Path

from .rlcounts import ZIP, toml_str

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parents[1] / "generation_length_redlist.toml"
FIELD = re.compile(r"^\s*(?P<a>\d*\.?\d+)\s*(?:-\s*(?P<b>\d*\.?\d+))?\s*(?:,\s*(?P<c>\d*\.?\d+))?(?P<rest>.*)$")


def years(field: str) -> tuple[float | None, str | None]:
    """The generation length (years) the field gives, by the module's one rule; or (None, why it is held)."""
    m = FIELD.match(field)
    if m is None:
        return None, "no figure in the field"
    a, b, c = (float(m[k]) if m[k] else None for k in "abc")
    if b is not None and a == 0:
        return None, "a range from 0: the parents' mean age is never 0, so the field is not a generation length"
    g = c if c is not None else (a + b) / 2 if b is not None else a
    return (g, None) if g > 0 else (None, "0 years")


def read(zpath: Path) -> list[dict]:
    """Every species with a GenerationLength.range: the field, its assessment's category, year and DOI."""
    csv.field_size_limit(1 << 30)
    with zipfile.ZipFile(zpath) as z:
        def rows(name: str):
            return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8"))
        aof = {r["assessmentId"]: r for r in rows("all_other_fields.csv") if r["GenerationLength.range"].strip()}
        ass = {r["assessmentId"]: r for r in rows("assessments.csv") if r["assessmentId"] in aof}
        doi = {r["assessmentId"]: r["doi"] for r in rows("dois.csv") if r["assessmentId"] in aof}
    out = []
    for aid, f in aof.items():
        a = ass[aid]
        field = " ".join(f["GenerationLength.range"].split())
        g, held = years(field)
        r = {"species": f["scientificName"].strip(), "field": field, "category": a["redlistCategory"].strip(),
             "assessed": int(a["yearPublished"]),
             "url": f"https://www.iucnredlist.org/species/{int(f['internalTaxonId'])}/{int(aid)}",
             "doi": re.sub(r"^https?://(?:dx\.)?doi\.org/", "", doi.get(aid, ""))}
        if g is None:
            r["held"] = held
        else:
            r["years"] = float(f"{g:.4g}")
        out.append(r)
    return sorted(out, key=lambda r: r["species"])


ORDER = ("species", "years", "field", "category", "assessed", "url", "doi", "held")
HEADER = """\
# The reptiles' generation lengths in their IUCN Red List assessments (`GenerationLength.range`; ToLaD#630). WRITTEN
# BY `make generation-length-redlist` (tolad_pipeline/rlgen.py, whose docstring has the one rule that reads `years`
# from `field`) from the Red List search download for Reptilia, data/raw/redlist/search-2026-12-01-reptilia/ (Ita,
# 2026-12-01; not in the repo: IUCN's terms forbid redistributing it): only each species' field, the years read from
# it and its assessment are here. Do not edit by hand.
#
# Read by the amniote build (traits.py), keyed by the Red List's name and joined to our species by the reptiles' name
# matching (amniotes.red_list_names). Every other reptile keeps the assumed generation length and says so.
#
# {n} species have the field; {used} give a generation length, {held} are held out (`held`: why).
"""


def write(rows: list[dict], path: Path = OUT) -> None:
    held = sum(1 for r in rows if "held" in r)
    parts = [HEADER.format(n=len(rows), used=len(rows) - held, held=held)]
    for r in rows:
        parts.append("\n[[gen]]\n" + "".join(f"{k} = {_v(r[k])}\n" for k in ORDER if k in r))
    path.write_text("".join(parts), encoding="utf-8")


def _v(x) -> str:
    return repr(x) if isinstance(x, float) else toml_str(x)


def load(path: Path = OUT) -> dict[str, dict]:
    """The table: Red List name -> its row (held rows left out)."""
    import tomllib
    with path.open("rb") as f:
        return {r["species"]: r for r in tomllib.load(f).get("gen", []) if "years" in r}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--raw", type=Path, default=ROOT / "data" / "raw")
    ap.add_argument("--out", type=Path, default=OUT)
    a = ap.parse_args(argv)
    rows = read(a.raw / ZIP)
    write(rows, a.out)
    held = [r for r in rows if "held" in r]
    print(f"{a.out}: {len(rows)} species, {len(rows) - len(held)} with a generation length, {len(held)} held",
          file=sys.stderr)
    for r in held:
        print(f"  {r['species']} ({r['field']}): {r['held']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
