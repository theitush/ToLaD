"""Body mass and generation length for the birds and reptiles (ToLaD#630; research/amniote-sources.md, build order
step 7 and §8), in the fields the mammals' come in (dated.MASS_HOW / GEN_HOW, the dated sidecars' `mass` and `gen`).

**Mass.**
- Birds: AVONET (Tobias et al. 2022), its eBird-taxonomy sheet's `Mass`, the species' mean adult mass. `Mass.Source`
  says where each came from: measured (Dunning 2008, newer literature, live birds), the species it was split from
  ("DataFromSplit"), or inferred (AVONET's own inference, EltonTraits' genus average or model): three MASS_HOW
  entries, so the card says which.
- Reptiles: ReptTraits 1.2 (Oskyrko et al. 2024), `Maximum body mass (g)`: the *largest* individual's mass, most of
  them computed from maximum length (Slavenko et al. 2019, Feldman et al.'s length-mass equations); never a mean adult
  mass, and the card says so ("ReptTraits maximum").
- Joined to our list species by name: the list's own name; for birds then AVONET's Avibase concept id (AvesData's
  crosswalk carries Clements 2025's); then one list species through Open Tree synonyms (amniotes.match_callaghan's
  rule), when no other row took it.

**Generation length.**
- Reptiles: the IUCN Red List assessment's own (`GenerationLength.range`, pipeline/generation_length_redlist.toml,
  rlgen.py's one rule), joined to our species by the reptiles' Red List name matching (amniotes.red_list_names).
  Every other reptile keeps the assumed figure (amniotes.ASSUMED_GEN_YR) and says it is assumed: no reptile model,
  nothing guessed from longevity or mass (Ita).
- Birds: Bird et al. 2020 (Conservation Biology 34: 1252-1261), not yet on disk (the publisher refuses automated
  downloads; SOURCES.md): until it is, every bird keeps the assumed figure.

Fossils (PBDB grafts) get neither: they keep the assumed generation and no mass.
"""

from __future__ import annotations

import math
from collections import Counter
from pathlib import Path

from . import rlgen
from .tree import Node

AVONET_HOW = {"Dunning": "AVONET", "Updated_literature": "AVONET", "Updated_live.sample": "AVONET",
              "DataFromSplit": "AVONET, from before a split", "Inferred": "AVONET, inferred",
              "EltonTraits_GenAvg": "AVONET, inferred", "EltonTraits_Model": "AVONET, inferred",
              "EltonTraits_model": "AVONET, inferred", "EltonTraits_Other": "AVONET, inferred"}
REPT_HOW = "ReptTraits maximum"
GEN_REDLIST = "IUCN Red List assessment"
CITES = {
    "avonet": "Tobias, J.A., Sheard, C., Pigot, A.L. et al. (2022). AVONET: morphological, ecological and geographical "
              "data for all birds. Ecology Letters 25: 581-597. Supplementary dataset 1, eBird sheet, `Mass` "
              "(figshare 16586228 v7); CC BY 4.0",
    "repttraits": "Oskyrko, O., Mi, C., Meiri, S. & Du, W. (2024). ReptTraits: a comprehensive dataset of ecological "
                  "traits in reptiles. Scientific Data 11: 243. v1.2, `Maximum body mass (g)`, mostly computed from "
                  "maximum length (figshare 24572683 v4); CC BY 4.0",
    "redlist_gen": "IUCN (2026). The IUCN Red List of Threatened Species, version 2026-1: each assessment's "
                   "GenerationLength (search download for Reptilia, 2026-12-01; pipeline/generation_length_redlist.toml)",
}


def group_of(n: Node) -> str:
    """The coverage group: birds, lizards (amphisbaenians in), snakes, turtles, crocodilians, tuatara."""
    g = n.data.get("group")
    if g == "Squamata":
        return "snakes" if n.data.get("order") == "Serpentes" else "lizards"
    return {"Aves": "birds", "Testudines": "turtles", "Crocodylia": "crocodilians",
            "Rhynchocephalia": "tuatara"}.get(g, "?")


def _num(x) -> float | None:
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return v if v > 0 and math.isfinite(v) else None


def load_avonet(raw: Path) -> dict[str, dict]:
    """AVONET's eBird sheet: name -> {g, how, avibase}."""
    import openpyxl
    ws = openpyxl.load_workbook(raw / "amniotes" / "avonet" / "AVONET_Supplementary_dataset_1.xlsx",
                                read_only=True)["AVONET2_eBird"]
    it = ws.iter_rows(values_only=True)
    ix = {h: i for i, h in enumerate(next(it))}
    out = {}
    for r in it:
        nm, g = r[ix["Species2"]], _num(r[ix["Mass"]])
        if not nm or g is None:
            continue
        out[" ".join(str(nm).split())] = {"g": g, "how": AVONET_HOW.get(str(r[ix["Mass.Source"]]), "AVONET, inferred"),
                                          "avibase": str(r[ix["Avibase.ID2"]] or "").lower()}
    return out


def load_repttraits(raw: Path) -> dict[str, dict]:
    """ReptTraits 1.2: name -> {g (maximum body mass), how}."""
    import openpyxl
    ws = openpyxl.load_workbook(raw / "amniotes" / "repttraits" / "ReptTraits_v1-2.xlsx", read_only=True)["Data"]
    it = ws.iter_rows(values_only=True)
    hdr = [str(h).strip() if h else "" for h in next(it)]
    c = next(i for i, h in enumerate(hdr) if h.startswith("Maximum body mass"))
    out = {}
    for r in it:
        g = _num(r[c]) if r[0] else None
        if g is not None:
            out[" ".join(str(r[0]).split())] = {"g": g, "how": REPT_HOW}
    return out


def match(table: dict[str, dict], ours: dict[str, dict], lists, avibase: dict[str, str] | None = None
          ) -> tuple[dict[str, dict], dict]:
    """A source's rows -> our list species: the same name; else (birds) the same Avibase concept; else one species of
    ours through Open Tree synonyms (amniotes.match_callaghan's rule), not one another row took."""
    out, how = {}, Counter()
    rest = []
    for nm, e in table.items():
        if nm in ours:
            out[nm] = e
            how["name"] += 1
        else:
            rest.append(nm)
    later = []
    for nm in rest:
        sp = (avibase or {}).get(table[nm].get("avibase", ""))
        if sp and sp in ours and sp not in out:
            out[sp] = table[nm]
            how["Avibase id"] += 1
        else:
            later.append(nm)
    for nm in later:
        hits = sorted({x for u in lists.uids.get(nm, ()) for x in lists.name_of_uid.get(u, ()) if x in ours})
        if len(hits) == 1 and hits[0] not in out:
            out[hits[0]] = table[nm]
            how["Open Tree synonym"] += 1
        else:
            how["already taken" if len(hits) == 1 else "two or more of ours" if hits else "no match"] += 1
    return out, {"rows": len(table), "joined": len(out), "by": dict(how)}


def gen_redlist(names: dict[str, tuple[str | None, str]], ours: set[str]) -> tuple[dict[str, dict], dict]:
    """The Red List's generation lengths (rlgen.load), keyed by our reptile species through the reptiles' name
    matching (`names`: amniotes.red_list_names), else the same name."""
    red = rlgen.load()
    of = {n: sp for sp, (n, _) in names.items() if n is not None}
    out, unmatched = {}, []
    for rn, e in sorted(red.items()):
        sp = of.get(rn) or (rn if rn in ours else None)
        if sp is None:
            unmatched.append(rn)
        else:
            out[sp] = {**e, "red_list_name": rn}
    return out, {"table": "pipeline/generation_length_redlist.toml (rlgen.py)", "rows": len(red), "joined": len(out),
                 "unmatched": unmatched}


def apply(top: Node, mass: dict[str, dict], gen: dict[str, dict], log: dict) -> None:
    """Every bird and reptile list leaf under `top` (not the fossils) its mass and generation length where a source
    gives one (`log_mass`, `mass_src`; `gen_yr`, `gen_how`, `gen_src`), and the coverage per group (stats.json)."""
    cov: dict[str, Counter] = {}
    rows: dict[str, list] = {"mass": [], "gen": []}
    for n in top.preorder():
        if not n.is_leaf or n.kind == "graft" or not n.data.get("list"):
            continue
        grp = group_of(n)
        c = cov.setdefault(grp, Counter())
        c["species"] += 1
        m = mass.get(n.name)
        if m is not None:
            n.data["log_mass"], n.data["mass_src"] = math.log10(m["g"]), m["how"]
            c["mass: " + m["how"]] += 1
            rows["mass"].append((grp, m["g"], n.name, m["how"]))
        g = gen.get(n.name)
        if g is not None:
            n.data.update(gen_yr=g["years"], gen_how=GEN_REDLIST, gen_src=g)
            c["generation: " + GEN_REDLIST] += 1
            rows["gen"].append((grp, g["years"], n.name, g["field"]))
        else:
            c["generation: assumed"] += 1
    ext = {}
    for k, rs in rows.items():
        by: dict[str, list] = {}
        for r in rs:
            by.setdefault(r[0], []).append(r[1:])
        ext[k] = {grp: {"largest": [list(x) for x in sorted(v, key=lambda x: -x[0])[:20]],
                        "smallest": [list(x) for x in sorted(v, key=lambda x: x[0])[:20]]} for grp, v in sorted(by.items())}
    log["coverage"] = {g: dict(sorted(c.items())) for g, c in sorted(cov.items())}
    log["extremes"] = ext
    log["cites"] = CITES
