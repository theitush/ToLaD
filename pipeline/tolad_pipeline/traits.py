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
  A species of ours the Red List splits takes its parts' figure when they all agree (gen_redlist: ToLaD#606's
  lump rule).
- Birds (ToLaD#644): Bird et al. 2020 (Conservation Biology 34: 1252-1261), Appendix S4's G for BirdLife's 11,126
  species, each worked out from modelled age at first breeding, survival and longevity (the table marks none as
  observed), read from an open copy (SOURCES.md). Joined by name, by the BirdLife name AvesData's crosswalk gives the
  same concept, then by one Open Tree synonym (`match`). A species of ours BirdLife then kept inside another takes that
  one's figure (gen_birds, two published crosswalks), and the card says so. The rest keep the assumed figure.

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
# ReptTraits values held out (no mass on the card), each with why: a figure its own row contradicts (ToLaD#630)
REPT_HELD = {
    "Crocodylus porosus": "150 kg as the largest known, beside its own 6,000 mm maximum length; the species is "
                          "recorded past 1,000 kg (a citable weighed figure was not readable here, so none replaces it)",
    "Calamophis jobiensis": "its maximum length entered as 3,200 mm, ten times its congeners' (261 and 318 mm), and "
                            "the mass computed from it",
}
GEN_REDLIST = "IUCN Red List assessment"
GEN_LUMP = "IUCN Red List, its parts"
GEN_BIRD = "Bird et al. 2020"
GEN_BIRD_SPLIT = "Bird et al. 2020, from before a split"
CITES = {
    "avonet": "Tobias, J.A., Sheard, C., Pigot, A.L. et al. (2022). AVONET: morphological, ecological and geographical "
              "data for all birds. Ecology Letters 25: 581-597. Supplementary dataset 1, eBird sheet, `Mass` "
              "(figshare 16586228 v7); CC BY 4.0",
    "repttraits": "Oskyrko, O., Mi, C., Meiri, S. & Du, W. (2024). ReptTraits: a comprehensive dataset of ecological "
                  "traits in reptiles. Scientific Data 11: 243. v1.2, `Maximum body mass (g)`, mostly computed from "
                  "maximum length (figshare 24572683 v4); CC BY 4.0",
    "bird2020": "Bird, J.P., Martin, R., Akçakaya, H.R. et al. (2020). Generation lengths of the world's birds and their "
                "implications for extinction risk. Conservation Biology 34: 1252-1261 (doi:10.1111/cobi.13486), Appendix "
                "S4, `GenLength`; read from the copy in github.com/nick33333/squiggles",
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


def load_repttraits(raw: Path, held: dict | None = None) -> dict[str, dict]:
    """ReptTraits 1.2: name -> {g (maximum body mass), how}; REPT_HELD's rows go to `held` (name -> value, why)."""
    import openpyxl
    ws = openpyxl.load_workbook(raw / "amniotes" / "repttraits" / "ReptTraits_v1-2.xlsx", read_only=True)["Data"]
    it = ws.iter_rows(values_only=True)
    hdr = [str(h).strip() if h else "" for h in next(it)]
    c = next(i for i, h in enumerate(hdr) if h.startswith("Maximum body mass"))
    out = {}
    for r in it:
        g = _num(r[c]) if r[0] else None
        if g is None:
            continue
        nm = " ".join(str(r[0]).split())
        if nm in REPT_HELD:
            if held is not None:
                held[nm] = {"g": g, "why": REPT_HELD[nm]}
            continue
        out[nm] = {"g": g, "how": REPT_HOW}
    return out


def load_bird2020(raw: Path) -> dict[str, dict]:
    """Bird et al. 2020's Appendix S4: BirdLife name -> {years, how, field, birdlife}."""
    lines = (raw / "amniotes" / "bird2020" / "generation_times.txt").read_text(encoding="utf-8").splitlines()
    if lines[0].split("\t") != ["taxa", "GenLength"]:
        raise ValueError(f"bird2020: unexpected header {lines[0]!r}")
    out = {}
    for ln in lines[1:]:
        nm, g = ln.split("\t")
        nm = nm.replace("_", " ")
        out[nm] = {"years": float(g), "how": GEN_BIRD, "field": nm, "birdlife": nm}
    return out


def avonet_birdlife(raw: Path) -> dict[str, dict[str, str]]:
    """AVONET's own BirdLife-eBird crosswalk: eBird name -> {BirdLife name: its match type ("1BL to many eBird", ...)}."""
    import openpyxl
    ws = openpyxl.load_workbook(raw / "amniotes" / "avonet" / "AVONET_Supplementary_dataset_1.xlsx",
                                read_only=True)["BirdLife-eBird crosswalk"]
    out: dict[str, dict[str, str]] = {}
    for r in ws.iter_rows(min_row=2, values_only=True):
        if r[0] and r[1]:
            out.setdefault(" ".join(str(r[1]).split()), {})[" ".join(str(r[0]).split())] = str(r[2] or "")
    return out


def gen_birds(table: dict[str, dict], birds: dict[str, dict], lists, older: dict[str, dict[str, str]]
              ) -> tuple[dict[str, dict], dict]:
    """Bird et al.'s rows (BirdLife's species) -> our birds: `match`, by name, BirdLife concept or synonym; then, for a
    bird still without one, the one BirdLife species that holds it: AvesData's crosswalk (`birdlife_match` "child_of"),
    else AVONET's (`older`), whose BirdLife list is nearer the paper's. That one's figure is taken as the bird's own
    where the crosswalk pairs the two alone ("1BL to 1eBird"), else as from before the split (GEN_BIRD_SPLIT)."""
    out, log = match(table, birds, lists, {r["birdlife"]: n for n, r in birds.items()
                                           if r.get("birdlife_match") == "concepts_match"}, "birdlife")
    by = Counter()
    for nm, r in birds.items():
        if nm in out:
            continue
        if r.get("birdlife_match") == "child_of" and r["birdlife"] in table:
            out[nm] = {**table[r["birdlife"]], "how": GEN_BIRD_SPLIT}
            by["split since (AvesData's crosswalk)"] += 1
            continue
        old = older.get(nm, {})
        if len(old) != 1:
            continue
        (bl, kind), = old.items()
        if bl not in table:
            continue
        if kind == "1BL to 1eBird":
            out[nm] = table[bl]
            by["AVONET's crosswalk, one to one"] += 1
        elif kind == "1BL to many eBird":
            out[nm] = {**table[bl], "how": GEN_BIRD_SPLIT}
            by["split since (AVONET's crosswalk)"] += 1
    log["by"].update(by)
    log["with_a_figure"] = len(out)
    log["without"] = sorted(n for n in birds if n not in out)
    return out, log


def match(table: dict[str, dict], ours: dict[str, dict], lists, concepts: dict[str, str] | None = None,
          key: str = "avibase") -> tuple[dict[str, dict], dict]:
    """A source's rows -> our list species: the same name; else (birds) the same concept, by the row's `key` (AVONET's
    Avibase id, Bird et al.'s BirdLife name) in `concepts`; else one species of ours through Open Tree synonyms
    (amniotes.match_callaghan's rule), not one another row took."""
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
        sp = (concepts or {}).get(table[nm].get(key, ""))
        if sp and sp in ours and sp not in out:
            out[sp] = table[nm]
            how["Avibase id" if key == "avibase" else "BirdLife concept"] += 1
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


def gen_redlist(names: dict[str, tuple[str | None, str]], ours: set[str], part_names=None
                ) -> tuple[dict[str, dict], dict]:
    """The Red List's generation lengths (rlgen.load), keyed by our reptile species through the reptiles' name
    matching (`names`: amniotes.red_list_names), else the same name.

    Lumps (ToLaD#606's rule, globe.gard_parts, over the Red List's names instead of GARD's): a Red List species none
    of ours takes that is part of exactly one of ours, whole or as its subspecies (the Galapagos tortoises the Red List
    splits, our one Chelonoidis niger). A species of ours with no figure of its own takes its parts' when every part
    with one gives the same (`how` GEN_LUMP); parts that disagree give it none. `part_names(binomials)`: the synonym
    names gard_parts reads (globe.part_names); none, no lumps."""
    red = rlgen.load()
    of = {n: sp for sp, (n, _) in names.items() if n is not None}
    out, unmatched = {}, []
    for rn, e in sorted(red.items()):
        sp = of.get(rn) or (rn if rn in ours else None)
        if sp is None:
            unmatched.append(rn)
        else:
            out[sp] = {**e, "red_list_name": rn, "how": GEN_REDLIST}
    lumped, disagree = {}, {}
    if part_names is not None and unmatched:
        from .globe import gard_parts
        taken = {sp: e["red_list_name"] for sp, e in out.items()}
        lumps, _ = gard_parts(set(ours), set(red), taken, part_names(set(ours) | set(red)))
        parts: dict[str, list[str]] = {}
        for rn, (sp, _) in lumps.items():
            parts.setdefault(sp, []).append(rn)
        for sp, rns in sorted(parts.items()):
            if sp in out:
                continue
            yrs = {red[rn]["years"] for rn in rns}
            if len(yrs) == 1:
                e = red[rns[0]]
                out[sp] = {**e, "red_list_name": rns[0], "parts": sorted(rns), "how": GEN_LUMP}
                lumped[sp] = sorted(rns)
            else:
                disagree[sp] = {rn: red[rn]["years"] for rn in rns}
    return out, {"table": "pipeline/generation_length_redlist.toml (rlgen.py)", "rows": len(red),
                 "joined": sum(1 for e in out.values() if e["how"] == GEN_REDLIST),
                 "lumped": lumped, "lumped_parts_disagree": disagree,
                 "unmatched": [rn for rn in unmatched if not any(rn in v for v in lumped.values())]}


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
            n.data.update(gen_yr=g["years"], gen_how=g.get("how", GEN_REDLIST), gen_src=g)
            c["generation: " + g.get("how", GEN_REDLIST)] += 1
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
