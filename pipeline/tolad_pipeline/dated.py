"""The dated tree (format 1.6, ToLaD#145): a proper dated phylogeny of the species rows.

The tiles' own topology is Open Tree's, dated with Upham ages only where a clade is
concordant and interpolated elsewhere. The fan needs a real dated tree, so this module
builds one by rule, for every clade at once:

1. **Upham et al. 2019's node-dated MCC tree** over the tips matched to species leaves
   (merge.match_upham): its topology, node heights and 95% HPDs. Tips Upham placed with no
   genetic data (`samp = imputed`) stay when living (their genus constrains them), and the
   split that joins one is marked `upham-imputed`; extinct imputed tips (sabre-tooths,
   Miracinonyx: placed by taxonomy only, often absurdly) leave Upham's topology and are
   grafted like any fossil. Unmatched tips go, and unary nodes collapse.
2. **Overrides** (overrides.toml `[[dated_clade]]`, `[[dated_fossil]]`): the only hand values.
3. **Grafts:** every other species leaf the data defines (a fossil with a first appearance, a
   living species a Red List knows, or one with a curated history; not a name no species list
   knows, #116) hangs from the Upham node that is the common ancestor of the matched species
   under its Open Tree parent. A graft older than that node (or one the merged tree put on a
   clade's stem, `total_group_of`) branches off its stem at its band start (a fossil: its first
   appearance); a younger one joins that node's split (its place inside is not known: `loose`).
   A fossil-only subtree keeps the merged tree's shape and dates inside. A living species only MDD
   gives us (#278) joins the dated crown of its MDD genus-mates instead (`loose`; with one mate, a
   split halfway down that mate's branch); one its MDD notes say was split from a species of ours
   splits that species' own branch, at half its terminal branch and at most SPLIT_CAP (1 Ma).

Every split carries its date source, so the web can tell an Upham date from an
interpolated one. tiles.py writes the tree induced on each file's species rows into its
META (FORMAT.md, "Dated tree").
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from . import taxnames
from .redlist import LOST_BY
from .tree import D_INTERP, D_UPHAM, Node

SRC_NAMES = ["upham", "upham-imputed", "fossil", "interpolated", "override", "alvarez", "ensemble", "upham-interp",
             "fossil-floor"]
S_UPHAM, S_IMPUTED, S_FOSSIL, S_INTERP, S_OVERRIDE, S_ALVAREZ, S_ENSEMBLE, S_UPINTERP, S_FLOOR = range(9)
# The ages rule the build applies (research/dated-tree-sources.md §5): "alvarez" (candidate A: Álvarez-Carretero
# ages on the clades both trees share) or "ensemble" (candidate B: their geometric mean). The build scores both.
AGES = "ensemble"
# (A reptile's own IUCN Red List assessment, or its parts' where the Red List splits it, ToLaD#630; a bird's Bird et
# al. 2020, its own or that of the species it was split from, ToLaD#644: traits.py.
# Appended: the indices above stay.)
GEN_HOW = ["COMBINE reported", "COMBINE imputed", "allometric", "cited (overrides.toml)", "IUCN Red List assessment",
           "IUCN Red List, its parts", "Bird et al. 2020", "Bird et al. 2020, from before a split"]
# Where a species' adult body mass comes from (model.py: PHYLACINE 1.2 first, then COMBINE, PanTHERIA, COMBINE's
# imputed value; a species none of them has takes the geometric mean of its nearest clade with data). ToLaD#276.
# A leaf carrying a domestic stock (ToLaD#328) weighs the mean of who is alive on it now: the stock at its herd's mean
# live mass (anchors.greenspoon_domestic_mass: Greenspoon 2023, IPCC 2006 Tier 1 weights; dogs and cats from its pets
# table), any wild population left at the adult mass above; "domestic stock" (appended: the indices above stay).
# Birds and reptiles (ToLaD#630, traits.py, appended): AVONET's mean adult mass (measured; taken from the species it was
# split from; inferred), ReptTraits 1.2's maximum body mass (the largest individual's, mostly computed from its length).
MASS_HOW = ["phylacine", "combine", "pantheria", "combine-imputed", "genus mean", "subfamily mean", "family mean",
            "superfamily mean", "order mean", "clade mean", "Mammalia mean", "domestic stock",
            "AVONET", "AVONET, from before a split", "AVONET, inferred", "ReptTraits maximum"]
EPS = 1e-4  # Ma
SPLIT_CAP = 1.0  # Ma: the oldest an MDD split beside its parent species is placed (dated.build, ToLaD#278)


@dataclass(eq=False)
class DNode:
    age: float = 0.0
    lo: float = 0.0
    hi: float = 0.0
    src: int = S_UPHAM
    leaf: Node | None = None
    name: str | None = None
    name_en: str | None = None  # the taxon's English form, from a [[dated_name]] override ("small cat")
    note: int = -1  # index into the dated overrides list (its citation)
    h: float = 0.0  # Upham's own height (Ma): the shape that unshared splits are interpolated in
    cand: dict | None = None  # {"alvarez"|"ensemble": (age, lo, hi, src)}: both ages rules, before fossil floors
    loose: int = 0  # daughters placed by taxonomy only (where inside the split is not known)
    imputed: bool = False  # a leaf Upham placed without genetic data
    graft: bool = False  # a leaf placed by taxonomy only (a graft), not by a phylogeny or an override
    anchor: "DNode | None" = None  # a graft's stem node: the crown it sits above
    children: list["DNode"] = field(default_factory=list)
    parent: "DNode | None" = None

    def add(self, c: "DNode") -> None:
        c.parent = self
        self.children.append(c)

    def preorder(self):
        st = [self]
        while st:
            n = st.pop()
            yield n
            st.extend(reversed(n.children))


def eligible(nd: Node) -> bool:
    """A species leaf the data defines: dated if it ended, known to a species list (or curated) if living."""
    if not nd.is_leaf or not nd.name or nd.kind not in ("tree", "graft") or nd.data.get("empty_higher"):
        return False
    if nd.upham:
        return True
    if nd.extinct or nd.t1 > 0:
        return nd.fad is not None or nd.lad is not None  # a first or last appearance (PBDB, PHYLACINE EP)
    rl = nd.data.get("red_list")
    return (bool(nd.data.get("history"))
            or bool(nd.data.get("mdd") or nd.data.get("mdd_rescued"))  # a species only MDD knows (#278)
            or (rl is not None and rl.get("source", 2) != 2))  # 2: not-listed


# ------------------------------------------------------------------ 1. Upham


def from_upham(up_root, up_tax: dict[str, dict], log: dict) -> DNode:
    out: dict[int, DNode | None] = {}
    dropped = Counter()
    for u in reversed(list(up_root.iter_preorder())):
        if not u.children:
            nd = getattr(u, "ot", None)
            t = up_tax.get(u.label, {})
            imputed = t.get("samp") == "imputed"
            if nd is None or not nd.is_leaf:
                out[id(u)] = None
                dropped["unmatched tip"] += nd is None
            elif imputed and t.get("extinct"):
                out[id(u)] = None
                dropped["extinct, placed without data (grafted instead)"] += 1
            else:
                out[id(u)] = DNode(leaf=nd, imputed=imputed)
            continue
        kids = [out[id(c)] for c in u.children if out[id(c)] is not None]
        if not kids:
            out[id(u)] = None
        elif len(kids) == 1:
            out[id(u)] = kids[0]
        else:
            lo, hi = u.hpd if u.hpd else (u.height, u.height)
            d = DNode(age=u.height, lo=lo, hi=hi, src=S_IMPUTED if any(k.imputed for k in kids) else S_UPHAM,
                      h=u.height)
            for k in kids:
                d.add(k)
            out[id(u)] = d
    root = out[id(up_root)]
    root.parent = None
    log["upham_tips_dropped"] = dict(dropped)
    return root


# ------------------------------------------------------------------ 1b. ages: Álvarez-Carretero et al. 2022

AC_FILE = ("alvarez", "4705sp_mammal-time.tree")
AC_CITE = ("Álvarez-Carretero, S., Tamuri, A.U., Battini, M. et al. (2022). A species-level timeline of mammal "
           "evolution integrating phylogenomic data. Nature 602: 263-267. 4,705-species timetree (mean ages, 95% CIs)")
RULES = ("alvarez", "ensemble")

# The benchmark (research/dated-tree-sources.md §3): each node is the MRCA of its species; the consensus range in Ma
BENCH = [
    ("Homo-Pan", ["Homo sapiens", "Pan troglodytes"], 6, 8),
    ("crown Panthera", ["Panthera tigris", "Panthera leo"], 4, 6.5),
    ("crown Felidae", ["Panthera leo", "Felis catus"], 11, 16),
    ("crown Canidae", ["Canis lupus", "Urocyon cinereoargenteus", "Vulpes vulpes"], 9, 14),
    ("crown Ursidae", ["Ailuropoda melanoleuca", "Ursus arctos"], 17, 22),
    ("crown Pinnipedia", ["Phoca vitulina", "Zalophus californianus"], 22, 27),
    ("Caniformia", ["Canis lupus", "Ursus arctos"], 42, 50),
    ("crown Carnivora", ["Canis lupus", "Felis catus"], 50, 60),
    ("Mus-Rattus", ["Mus musculus", "Rattus norvegicus"], 10.4, 14),
    ("Whippomorpha", ["Tursiops truncatus", "Hippopotamus amphibius"], 52, 58),
    ("crown Cetacea", ["Eubalaena glacialis", "Tursiops truncatus"], 34, 38),  # same node; no rorqual is in it (a bug)
    ("crown Primates", ["Homo sapiens", "Lemur catta"], 65, 75),
    ("Euarchontoglires", ["Homo sapiens", "Mus musculus"], 76, 90),
    ("crown Placentalia", ["Homo sapiens", "Dasypus novemcinctus", "Loxodonta africana"], 85, 100),
    ("Theria", ["Homo sapiens", "Macropus giganteus"], 157, 170),
]


def load_alvarez(raw) -> list[tuple[set[str], float, float, float]]:
    """A-C's timetree as clades, postorder: (the binomials under it, mean age, 95% lo, hi), ages in Ma.

    Tips are `genus_species[_subspecies]`: a species with several subspecies tips is all of them."""
    from .newick import parse_comment, parse_nexus_tree
    t = parse_nexus_tree((raw / AC_FILE[0] / AC_FILE[1]).read_text())
    height: dict[int, float] = {}
    tips: dict[int, set[str]] = {}
    out = []
    for u in t.iter_postorder():
        if not u.children:
            b = (u.label or "").split("_")
            height[id(u)], tips[id(u)] = 0.0, {f"{b[0].capitalize()} {b[1]}"} if len(b) >= 2 else set()
            continue
        c = u.children[0]
        h = height[id(u)] = height[id(c)] + (c.length or 0.0)
        tips[id(u)] = set().union(*(tips.pop(id(c)) for c in u.children))
        ci = parse_comment(u.comment).get("95%")
        lo, hi = (float(x) for x in ci.strip("{}").split(",")) if ci else (h, h)
        out.append((tips[id(u)], h * 100, lo * 100, hi * 100))  # units of 100 Myr
    return out


def redate(droot: DNode, ac, exact: dict, syn: dict, log: dict) -> None:
    """Both ages rules on every Upham split (d.cand), then the chosen one (AGES) applied.

    A split whose shared species (in both trees) are exactly an A-C clade is dated: by A-C ("alvarez"), or by the
    geometric mean of the two ages with the union of their 95% ranges ("ensemble"). Nested Upham splits over the
    same shared species: only the youngest is dated. Every other split is interpolated linearly in Upham's height
    between its nearest dated ancestor and the oldest dated split below it (a tip counts as 0): `upham-interp`,
    or `upham-imputed` where a daughter was placed with no genetic data."""
    import math
    key: dict[str, int] = {}
    for d in droot.preorder():
        if d.leaf is not None:
            for n in (d.leaf.name, *d.leaf.data.get("upham_names", [])):
                key.setdefault(n, id(d))

    def lookup(b: str) -> int | None:
        if b in key:
            return key[b]
        for nd in ([exact[b]] if b in exact else []) + list(syn.get(b, [])):
            dl = nd.data.get("dleaf")
            if dl is not None:
                return id(dl)
        return None

    kmap = {b: lookup(b) for b in ac[-1][0]}
    clade: dict[frozenset, tuple[float, float, float]] = {}
    for s, age, lo, hi in ac:  # postorder: of nested A-C clades over the same shared species, the youngest
        f = frozenset(kmap[b] for b in s if kmap[b] is not None)
        if len(f) >= 2:
            clade.setdefault(f, (age, lo, hi))
    shared = {v for v in kmap.values() if v is not None}
    post = list(reversed(list(droot.preorder())))
    S: dict[int, frozenset] = {}
    matched: dict[int, tuple[float, float, float]] = {}
    for d in post:
        if d.leaf is not None:
            S[id(d)] = frozenset([id(d)]) if id(d) in shared else frozenset()
            continue
        f = frozenset().union(*(S[id(c)] for c in d.children))
        S[id(d)] = f
        if len(f) >= 2 and f in clade and all(S[id(c)] != f for c in d.children):
            matched[id(d)] = clade[f]
    del S
    for rule in RULES:
        new: dict[int, tuple[float, float, float]] = {}
        for d in post:
            if id(d) in matched:
                a, lo, hi = matched[id(d)]
                new[id(d)] = (a, lo, hi) if rule == "alvarez" else (math.sqrt(a * d.h), min(lo, d.lo), max(hi, d.hi))
        below: dict[int, tuple[float, float]] = {}  # the oldest dated split below: (new age, Upham height)
        for d in post:
            if d.leaf is not None:
                below[id(d)] = (0.0, 0.0)
                continue
            below[id(d)] = max(((new[id(c)][0], c.h) if id(c) in new else below[id(c)] for c in d.children))
        anc: dict[int, tuple[float, float] | None] = {}
        for d in droot.preorder():
            p = d.parent
            anc[id(d)] = None if p is None else (new[id(p)][0], p.h) if id(p) in new else anc[id(p)]
            if d.leaf is not None:
                continue
            if id(d) in new:
                d.cand = {**(d.cand or {}), rule: (*new[id(d)], S_ALVAREZ if rule == "alvarez" else S_ENSEMBLE)}
                continue
            A, (dn, dh) = anc[id(d)], below[id(d)]

            def f(x: float) -> float:
                if A is None:
                    return x * dn / dh if dh > 0 else x
                an, ah = A
                if ah - dh <= EPS:
                    return (an + dn) / 2
                return dn + (an - dn) * min(1.0, max(0.0, (x - dh) / (ah - dh)))

            age = f(d.h)
            d.cand = {**(d.cand or {}), rule: (age, min(f(d.lo), age), max(f(d.hi), age),
                                               S_IMPUTED if d.src == S_IMPUTED else S_UPINTERP)}
    for d in droot.preorder():
        if d.leaf is None:
            d.age, d.lo, d.hi, d.src = d.cand[AGES]
            if d.parent is not None and d.age >= d.parent.age:
                d.age = d.parent.age * (1 - 2e-3)
                d.lo = min(d.lo, d.age)
    log["ages"] = {
        "rule": AGES,
        "alvarez_binomials": len(kmap),
        "alvarez_binomials_matched": sum(1 for v in kmap.values() if v is not None),
        "shared_species": len(shared),
        "splits_dated": len(matched),
        "splits_interpolated": sum(1 for d in post if d.leaf is None) - len(matched),
    }


def fossil_floors(root: Node, m: dict, k: dict, skip: set[int]) -> dict[int, tuple[float, str, DNode]]:
    """The fossil floor: a fossil species of a living genus is inside that genus's crown, so the crown is no
    younger than its first appearance. {id(crown): (oldest first appearance, that fossil, crown)}."""
    out: dict[int, tuple[float, str, DNode]] = {}
    for nd in root.preorder():
        p = nd.parent
        if p is None or k[id(nd)] > 0 or k[id(p)] == 0 or p.rank != "genus" or p.data.get("total_group_of"):
            continue
        A = m[id(p)]
        if A is None or A.leaf is not None or not nd.is_leaf or not nd.name:
            continue
        gw = nd.name.split()[0]  # the fossil's genus is the crown's only genus (Open Tree has odd "genus" nodes)
        if any(x.leaf.name.split()[0] != gw for x in A.preorder() if x.leaf is not None):
            continue
        sub = _sub(nd, skip)
        if sub is None or not all(x.leaf.extinct or x.leaf.t1 > 0 for x in sub.preorder() if x.leaf is not None):
            continue
        g = max(nd.t0, sub.age)
        if id(A) not in out or g > out[id(A)][0]:
            out[id(A)] = (g, nd.name or "?", A)
    return out


def _floored(age: float, parent_age: float | None, floor: float | None) -> float:
    """A crown's age under its fossil floor; never up to its parent's split (the backbone keeps its order)."""
    if floor is None or floor <= age:
        return age
    return min(floor, parent_age * (1 - 2e-3)) if parent_age is not None else floor


def benchmark(droot: DNode, floors: dict, rule: str) -> dict:
    """The 15 benchmark nodes under one ages rule (with fossil floors), and its score."""
    import math
    by: dict[str, DNode] = {}
    for d in droot.preorder():
        if d.leaf is not None:
            for n in (d.leaf.name, *d.leaf.data.get("upham_names", [])):
                by.setdefault(n, d)

    def age_of(d: DNode) -> float:
        return d.cand[rule][0] if d.cand else d.age

    rows, offs = {}, []
    for name, sps, lo, hi in BENCH:
        if any(s not in by for s in sps):
            rows[name] = None
            continue
        d = _mrca([by[s] for s in sps])
        fl = floors.get(id(d))
        a = _floored(age_of(d), age_of(d.parent) if d.parent is not None else None, fl[0] if fl else None)
        rows[name] = [round(a, 2), lo <= a <= hi]
        offs.append(abs(math.log(a / math.sqrt(lo * hi))))
    offs.sort()
    med = (offs[len(offs) // 2] + offs[(len(offs) - 1) // 2]) / 2 if offs else 0.0
    return {"inside": sum(1 for r in rows.values() if r and r[1]), "of": len(BENCH),
            "median_factor_off": round(math.exp(med), 3), "nodes": rows}


# ------------------------------------------------------------------ 2. overrides


def parse_tree(s: str) -> tuple:
    """`(a,(b,c)1.2[1.0,1.5])3[2,4]` -> nested ('split', age, lo, hi, kids) / ('leaf', name)."""
    i = 0

    def node():
        nonlocal i
        if s[i] == "(":
            i += 1
            kids = [node()]
            while s[i] == ",":
                i += 1
                kids.append(node())
            assert s[i] == ")", s[i:]
            i += 1
            j = i
            while s[i] not in "[,)":
                i += 1
            age = float(s[j:i])
            lo = hi = age
            if s[i:i + 1] == "[":
                k = s.index("]", i)
                lo, hi = (float(x) for x in s[i + 1:k].split(","))
                i = k + 1
            return ("split", age, lo, hi, kids)
        j = i
        while i < len(s) and s[i] not in ",()":
            i += 1
        return ("leaf", s[j:i].strip())

    t = node()
    assert i == len(s), f"trailing text in {s!r}"
    return t


def _leafnames(t) -> list[str]:
    return [t[1]] if t[0] == "leaf" else [n for k in t[4] for n in _leafnames(k)]


def _replace(old: DNode, new: DNode, root: DNode) -> DNode:
    p = old.parent
    if p is None:
        new.parent = None
        return new
    p.children[p.children.index(old)] = new
    new.parent = p
    return root


def _mrca(nodes: list[DNode]) -> DNode:
    paths = []
    for n in nodes:
        p = []
        while n is not None:
            p.append(n)
            n = n.parent
        paths.append(p[::-1])
    m = paths[0][0]
    for i in range(min(len(p) for p in paths)):
        if all(p[i] is paths[0][i] for p in paths):
            m = paths[0][i]
    return m


def apply_overrides(root: DNode, merged: Node, ov, notes: list[dict]) -> tuple[DNode, set[int]]:
    by_name = {d.leaf.name: d for d in root.preorder() if d.leaf is not None}
    for e in ov.dated_clades:
        t = parse_tree(e["tree"])
        names = _leafnames(t)
        miss = [n for n in names if n not in by_name]
        if miss:
            raise RuntimeError(f"overrides.toml dated_clade {e['name']}: not in the dated tree: {miss}")
        m = _mrca([by_name[n] for n in names])
        under = sorted(d.leaf.name for d in m.preorder() if d.leaf is not None)
        if under != sorted(names):
            raise RuntimeError(f"overrides.toml dated_clade {e['name']}: the dated tree has {under} under "
                               f"their common ancestor, the override {sorted(names)}")
        k = len(notes)
        notes.append({"name": e["name"], "cite": e["citation"], "reason": e["reason"]})

        def build(x):
            if x[0] == "leaf":
                d = by_name[x[1]]
                d.parent = None
                return d
            d = DNode(age=x[1], lo=x[2], hi=x[3], src=S_OVERRIDE, note=k)
            for c in x[4]:
                d.add(build(c))
            return d

        new = build(t)
        new.name = m.name
        for sci, cn in e.get("common", {}).items():
            if sci not in names:
                raise RuntimeError(f"overrides.toml dated_clade {e['name']}: common name for {sci!r}, not in its tree")
            by_name[sci].leaf.data["common_override"] = cn
        root = _replace(m, new, root)
        ov.applied["dated_clade"].append({"name": e["name"], "species": len(names),
                                          "replaced_age": round(m.age, 4), "age": t[1]})
    placed: set[int] = set()
    fossils = {n.name: n for n in merged.preorder() if n.is_leaf and n.name and eligible(n)}
    ents = []
    # a domestic leaf (ToLaD#175) branches off its wild ancestor's lineage like a dated fossil
    # `sister` is a species, or a list of species: the lineage of their common ancestor (a clade; ToLaD#275's
    # hominins branch off the human lineage below Homo's crown, and Sahelanthropus off Homo + Pan's)
    sis = lambda e: [e["sister"]] if isinstance(e["sister"], str) else list(e["sister"])  # noqa: E731
    for e in ov.dated_fossils + ov.domestic_leaves:
        f = fossils.get(e["name"])
        # (A sister may be another, older dated fossil: placed first, it is in the tree by then.)
        miss = [s for s in sis(e) if s not in by_name and s not in {x["name"] for x in ov.dated_fossils}]
        why = ("no such dated species" if f is None else "already in Upham's tree" if f.data.get("dleaf")
               else f"sister {miss[0]!r} not in the dated tree" if miss else "")
        if why:
            raise RuntimeError(f"overrides.toml dated_fossil {e['name']}: {why}")
        age = float(e.get("age", f.fad if f.fad is not None else f.t0))
        ents.append((age, e, f))
    for age, e, f in sorted(ents, key=lambda x: -x[0]):
        s = _mrca([by_name[x] for x in sis(e)])
        # (A fossil sister must still be alive at the split: P. aethiopicus ended at 2.3 Ma, before P. robustus's 2.0.)
        end = getattr(s.leaf, "lad", None) if s.leaf is not None else None
        if end is not None and end >= age:
            raise RuntimeError(f"overrides.toml dated_fossil {e['name']}: sister {e['sister']!r} ended at {end} Ma, "
                               f"before the split at {age}")
        if s.parent is not None and age >= s.parent.age:
            raise RuntimeError(f"overrides.toml dated_fossil {e['name']}: age {age} is not below "
                               f"{e['sister']}'s split at {s.parent.age}")
        k = len(notes)
        notes.append({"name": e["name"], "cite": e["citation"], "reason": e["reason"]})
        x = DNode(age=age, lo=float(e.get("lo", age)), hi=float(e.get("hi", age)), src=S_OVERRIDE, note=k)
        root = _replace(s, x, root)
        x.add(s)
        leaf = DNode(leaf=f)
        f.data["dleaf"] = leaf
        x.add(leaf)
        by_name[f.name] = leaf
        if e.get("common"):
            f.data["common_override"] = e["common"]
        placed.add(id(f))
        ov.applied["dated_fossil"].append({"name": e["name"], "sister": e["sister"], "age": age})
    return root, placed


# ------------------------------------------------------------------ 3. names and grafts


def _depths(root: DNode) -> dict[int, int]:
    dep = {}
    for d in root.preorder():
        dep[id(d)] = 0 if d.parent is None else dep[id(d.parent)] + 1
    return dep


def _lca(a: DNode, b: DNode, dep: dict[int, int]) -> DNode:
    while dep[id(a)] > dep[id(b)]:
        a = a.parent
    while dep[id(b)] > dep[id(a)]:
        b = b.parent
    while a is not b:
        a, b = a.parent, b.parent
    return a


def _sub(nd: Node, skip: set[int]) -> DNode | None:
    """A fossil-only (or unmatched) merged subtree as dated nodes: eligible leaves, merged ages. A split of fossils only
    keeps its merged node's name (Mammutidae, Smilodon; ToLaD#279), the outermost where a chain of them holds the same
    species, as the living's names are placed; one holding a living species is left to taxnames.decorate."""
    if nd.is_leaf:
        if id(nd) in skip or not eligible(nd):
            return None
        return DNode(leaf=nd, graft=True)
    kids = [k for k in (_sub(c, skip) for c in nd.children) if k is not None]
    if not kids:
        return None
    if len(kids) == 1:
        d = kids[0]
    else:
        src = S_UPHAM if nd.date_src == D_UPHAM else S_INTERP if nd.date_src == D_INTERP and nd.kind == "tree" else S_FOSSIL
        d = DNode(age=nd.age, lo=nd.age, hi=nd.age, src=src)
        for k in kids:
            d.add(k)
    name = taxnames.clean(nd.name or "")
    if d.leaf is None and _UNINOMIAL.fullmatch(name) and nd.kind != "bucket" and _fossils_only(d):
        d.name = name
    return d


_UNINOMIAL = re.compile(r"[A-Z][a-z]+")  # a taxon's name above a species: one Latin word ("Myoxus (Glis)" is none)


def _fossils_only(d: DNode) -> bool:
    """Whether every species under dated node d is extinct."""
    return all(x.leaf.extinct for x in d.preorder() if x.leaf is not None)


def tied(a: float, b: float) -> bool:
    """A daughter split at its parent's date, at the data's precision (a: the parent's age, b: the daughter's): closer
    than 1e-3 of the age (the page tells ages apart at four significant digits) or than 2 EPS. A zero-length branch."""
    return 0 <= a - b < max(1e-3 * a, 2 * EPS)


MOVABLE = (S_FOSSIL, S_INTERP, S_FLOOR)  # ages set by fossils (or interpolated for a graft): the zero-length pass moves only these
# How zero-length branches get time (ToLaD#561): "mbl" (Laurin 2004) or "equal" (Brusatte et al. 2008), both as paleotree's
# timePaleoPhy implements them; the build reports what it applied in stats.json -> dated_tree.zero_length. "equal" shares
# the whole branch above a run, and on fossil trees shaped by taxonomy (a family's branch spans its superfamily's range; a
# fossil family hangs loose at a living crown) that is a ghost lineage: it moved 144 amniote splits more than 20 Ma before
# their oldest fossil (Colubridae 34 -> 124 Ma, Tyrannosauridae 87 -> 141 Ma). "mbl" moves each just past its daughter's
# tie (at most 1.8 Ma in either build) and names the same splits.
ZERO_LENGTH = "mbl"


def _movable(v: DNode, inside: set[int]) -> bool:
    """A split whose age a fossil set (or a graft's interpolation): never a dated tree's, an override's or a cited
    backbone age. (A backbone split raised to a fossil inside it, `fossil-floor`, keeps its citation's note, but its age
    is the fossil's.)"""
    return v.leaf is None and v.parent is not None and v.src in MOVABLE and id(v) not in inside


def _ties_left(droot: DNode) -> int:
    """Nested splits both dated by fossils (MOVABLE) still at one date."""
    return sum(1 for d in droot.preorder() if d.leaf is None and d.parent is not None and d.src in MOVABLE
               and d.parent.src in MOVABLE and tied(d.parent.age, d.age))


def zero_length(droot: DNode, log: dict, skip: DNode | None = None) -> None:
    """Zero-length branches given time by the ZERO_LENGTH method; log["zero_length"]."""
    (equal_dates if ZERO_LENGTH == "equal" else mbl_dates)(droot, log, skip)
    log["zero_length"]["method"] = ZERO_LENGTH
    log["zero_length"]["fossil_splits_at_one_date"] = _ties_left(droot)


# The minimum branch length (mbl_dates; paleotree's `vartime`, ToLaD#561), as a share of the split's age: the shortest
# branch the page's layout needs. Its time axis is log (web/src/fan/layout.ts TimeScale: TIME_H = 900 world units over a
# level's ~6-7.5 decades), so a share of the age is one height at any age and on any level, ~0.3 world units here. A split's
# daughters peel off over FORK_FRAC (0.85) of the shortest branch below it, each peel's edge at most PEEL_SLOPE (8) sideways
# per unit of height where the tree allows (boundPeels), and a branch too short for that forces steeper peels. On the
# data's tightest run of fossil stems (the cats', Felinae: five splits within 0.05 Ma at 12.2 Ma, a fossil genus off each)
# the steepest peel by the minimum, measured on the cats' level: 1e-3 of the age (the data's precision, `tied`) 29, past
# the layout's limit of 12 (web/src/fan/tree.test.ts); 2e-3 17.8; 3e-3 11.9; 4e-3 8.9; 5e-3 8.0, PEEL_SLOPE's own. One
# setting for every split of both builds, at every age (1.5 Ma a branch at 300 Ma, 0.06 Ma at 12 Ma).
MBL = 5e-3


def mbl_dates(droot: DNode, log: dict, skip: DNode | None = None) -> None:
    """Zero-length branches given the minimum branch length (Laurin, M. 2004. The evolution of body size, Cope's rule
    and the origin of amniotes. Syst. Biol. 53: 594-622), as paleotree's timePaleoPhy(type = "mbl") / minBranchLength
    does it (Bapst 2012): every branch at least `mbl` long, a split too close to a daughter pushed older just enough,
    the time taken from the branch above it, rootward. `mbl` here is MBL of the split's age (paleotree's is a length in
    time units; the page's time axis is log), the shortest branch the page's layout needs. Only MOVABLE splits move (as
    equal_dates), and never younger. Under a fixed split a run of them gets what room there is: each held a tie's width
    (`tied`, the data's precision) below the split above it, so a run with less room than MBL a branch is packed at the
    data's precision instead, and one with none at all keeps its tie (spliced after)."""
    inside = {id(x) for x in skip.preorder()} if skip is not None else set()
    before: dict[int, float] = {}
    # (the oldest each can go: below the nearest fixed split above it, a tie's width per split between)
    ceil: dict[int, float] = {}
    order = list(droot.preorder())
    for d in order:
        if d.leaf is None and _movable(d, inside):
            P = d.parent
            ceil[id(d)] = (ceil[id(P)] if id(P) in ceil else P.age) * (1 - 1e-3) - 2 * EPS
    for d in reversed(order):  # daughters first
        if id(d) in ceil:
            kids = [c.age for c in d.children if c.leaf is None]
            if not kids:
                continue
            need = min(max(kids) * (1 + MBL) + 2 * EPS, ceil[id(d)])
            if need > d.age:
                before.setdefault(id(d), d.age)
                d.lo, d.hi = min(d.lo, d.age), max(d.hi, need)
                d.age = need
    moved = [x for x in droot.preorder() if id(x) in before]
    big = max(moved, key=lambda x: x.age - before[id(x)], default=None)
    log["zero_length"] = {
        "note": "zero-length branches given the minimum branch length (Laurin 2004; paleotree timePaleoPhy "
                "type='mbl'): ToLaD#561",
        "min_share_of_age": MBL,
        "splits_moved": len(moved),
        "largest_move": None if big is None else {"split": _label(big), "from_Ma": round(before[id(big)], 3),
                                                  "to_Ma": round(big.age, 3)},
        "moved_younger": sum(1 for x in moved if x.age < before[id(x)]),
        "not_below_parent": sum(1 for x in droot.preorder() if x.leaf is None and x.parent is not None
                                and x.age >= x.parent.age),
    }


def equal_dates(droot: DNode, log: dict, skip: DNode | None = None) -> None:
    """Zero-length branches dated by the "equal" method (ToLaD#561): Brusatte, S.L., Benton, M.J., Ruta, M. & Lloyd,
    G.T. (2008). Superiority, competition, and opportunism in the evolutionary radiation of dinosaurs. Science 321:
    1485-1488 (G. Lloyd's method), as paleotree's timePaleoPhy(type = "equal") implements it (Bapst, D.W. 2012.
    paleotree: an R package for paleontological and phylogenetic analyses of evolution. Methods Ecol. Evol. 3:
    803-807; its branch order since 2014: Bapst, D.W. 2014. Paleobiology 40: 331-351). paleotree may also push the
    root back (`vartime`); here every root is a fixed age.

    A fossil-dated split sits at its oldest fossil, so a group whose oldest fossil is also the oldest of a group inside
    it gets that group's date: a zero-length branch, and two names at one date (Dinosauria inside Avemetatarsalia,
    Archosauria inside Eucrocopoda). paleotree's rule: take the zero-length branches in order of the number of splits
    between them and the root, furthest first; from each, walk up the run of zero-length branches above it to the first
    branch with length; that branch's time is shared equally among it and the run, the youngest split staying where it
    is and every split above it moved older, evenly spaced. So no split moves younger than its oldest fossil (its age
    is a minimum) and none above its parent.

    Here: only splits whose age a fossil (or a graft's interpolation) set move (MOVABLE; never a dated tree's, an
    override's or a cited backbone age), and a fixed split ends a run: with fixed ages at both ends, the time between
    them is what is shared. "Zero-length" is `tied` (the data's precision, not exactly 0), and a run whose equal share
    would itself be tied has no time to share at that precision: it is left as it is, and the run above it tries
    again from the next split up (so the innermost names stay at the date of the one round them). `skip`: a subtree
    left exactly as it is (the mammal build's own dated tree, inside the amniotes'). Report: log["zero_length"]."""
    inside: set[int] = set()
    if skip is not None:
        inside = {id(x) for x in skip.preorder()}
    dep: dict[int, int] = {}
    order: list[DNode] = []
    for d in droot.preorder():
        dep[id(d)] = 0 if d.parent is None else dep[id(d.parent)] + 1
        if d.leaf is None and d.parent is not None and (id(d) not in inside or d is skip):
            order.append(d)
    order.sort(key=lambda d: -dep[id(d)])  # (stable: preorder within a depth)
    done: set[int] = set()  # splits whose branch above has had its turn

    def can_move(v: DNode) -> bool:
        return _movable(v, inside) and id(v) not in done

    before: dict[int, float] = {}
    runs = left = 0
    left_eg = []
    for d in order:
        if id(d) in done or not tied(d.parent.age, d.age):
            continue
        run, v = [d], d.parent
        while can_move(v):
            run.append(v)
            if not tied(v.parent.age, v.age):
                break
            v = v.parent
        u = run[-1].parent  # the split above the run: the first branch with time, or a fixed split
        share = (u.age - d.age) / len(run)
        if len(run) == 1 or share <= 0 or tied(u.age, u.age - share):
            done.add(id(d))
            left += 1
            if len(left_eg) < 20:
                left_eg.append({"split": _label(d), "Ma": round(d.age, 3), "above": _label(d.parent),
                                "time_to_share_Ma": round(u.age - d.age, 4), "branches": len(run)})
            continue
        for k, x in enumerate(run[1:], 1):
            new = d.age + k * share
            if new > x.age:
                before.setdefault(id(x), x.age)
                x.lo, x.hi = min(x.lo, x.age), max(x.hi, new)
                x.age = new
        done.update(id(x) for x in run)
        runs += 1
    moved = [x for x in droot.preorder() if id(x) in before]
    big = max(moved, key=lambda x: x.age - before[id(x)], default=None)
    log["zero_length"] = {
        "note": "zero-length branches dated by the equal method (Brusatte et al. 2008; paleotree timePaleoPhy "
                "type='equal'): ToLaD#561",
        "runs_dated": runs,
        "splits_moved": len(moved),
        "largest_move": None if big is None else {"split": _label(big), "from_Ma": round(before[id(big)], 3),
                                                  "to_Ma": round(big.age, 3)},
        "moved_younger": sum(1 for x in moved if x.age < before[id(x)]),
        "not_below_parent": sum(1 for x in droot.preorder() if x.leaf is None and x.parent is not None
                                and x.age >= x.parent.age),
        "tied_left": left,
        "tied_left_e.g.": left_eg,
    }


def crown_names(droot: DNode) -> list[str]:
    """A name belongs to one split (ToLaD#561): where a taxon's name stands on a split and again on one inside it that
    holds living species, its crown, the crown keeps it and the split round it, its stem, takes none (crown-group
    naming: a stem gets a name of its own, a total group's or a "stem-" name, only where a source gives one). Both
    builds name a stem by its source's taxon (PBDB files Megachirella in Squamata, so the amniotes' fossil stem round the
    squamates' crown was Squamata too, fossils.dated_fossils), and nested splits named alike only stood apart once the
    zero-length branches had time. Returns the stems unnamed (name and age)."""
    by: dict[str, list[DNode]] = defaultdict(list)
    for d in droot.preorder():
        if d.leaf is None and d.name:
            by[d.name].append(d)
    out = []
    for name, ds in by.items():
        if len(ds) < 2:
            continue
        crowns = {id(d) for d in ds if not _fossils_only(d)}
        for d in ds:
            if id(d) in crowns:
                p = d.parent
                while p is not None:
                    if p.name == name and p.leaf is None:
                        out.append({"name": name, "stem_Ma": round(p.age, 3), "crown_Ma": round(d.age, 3)})
                        p.name, p.name_en = None, None
                    p = p.parent
    return sorted(out, key=lambda x: (x["name"], -x["stem_Ma"]))


def _mrca_map(root: Node, droot: DNode) -> tuple[dict, dict, dict]:
    """The dated tree's MRCA of the matched species under every merged node, and how many there are."""
    dep = _depths(droot)
    m: dict[int, DNode | None] = {}
    k: dict[int, int] = {}
    for nd in root.postorder():
        if nd.is_leaf:
            dl = nd.data.get("dleaf")
            m[id(nd)], k[id(nd)] = dl, 1 if dl is not None else 0
            continue
        mm, kk = None, 0
        for c in nd.children:
            if m[id(c)] is not None:
                mm = m[id(c)] if mm is None else _lca(mm, m[id(c)], dep)
                kk += k[id(c)]
        m[id(nd)], k[id(nd)] = mm, kk
    return m, k, dep


def _label(d: DNode) -> str:
    if d.name:
        return d.name
    sp = [x.leaf.name for x in d.preorder() if x.leaf is not None]
    return f"{sp[0]} + {sp[-1]}" if len(sp) > 1 else sp[0]


def apply_names(droot: DNode, ov) -> int:
    """overrides.toml `[[dated_name]]`: a taxon name (and its English form) for the split that founds it.

    With `genera`, the split is the common ancestor of the dated species of those genera, and it must hold
    no other genus's species (Open Tree's taxonomy keeps NCBI's outdated felid subfamilies, so Pantherinae
    and Felinae are not clades of its synthesis tree); without, the entry names the split Open Tree already
    named `name`. Returns the number of splits it newly named."""
    leaves = [d for d in droot.preorder() if d.leaf is not None]
    new = 0
    for e in ov.dated_names:
        if e.get("genera"):
            gs = set(e["genera"])
            mine = [d for d in leaves if d.leaf.name.split()[0] in gs]
            if not mine:
                raise RuntimeError(f"overrides.toml dated_name {e['name']}: no dated species of {sorted(gs)}")
            m = _mrca(mine)
            other = sorted({d.leaf.name for d in m.preorder() if d.leaf is not None} - {d.leaf.name for d in mine})
            if other:
                raise RuntimeError(f"overrides.toml dated_name {e['name']}: the common ancestor of {sorted(gs)} "
                                   f"also holds {other}")
            new += m.name is None
        else:
            hit = [d for d in droot.preorder() if d.leaf is None and d.name == e["name"]]
            if len(hit) != 1:
                raise RuntimeError(f"overrides.toml dated_name {e['name']}: {len(hit)} splits named so, not 1")
            m = hit[0]
        m.name = e["name"]
        m.name_en = e.get("common") or None
        ov.applied["dated_name"].append({"name": e["name"], "common": m.name_en,
                                         "species": sum(1 for d in m.preorder() if d.leaf is not None)})
    return new


def build(root: Node, up_root, up_tax: dict[str, dict], ov, log: dict, ac=None, names=({}, {})) -> DNode:
    """The whole dated tree; sets n.data["dleaf"] on every species leaf in it.

    `ac`: load_alvarez()'s clades (None keeps Upham's own ages); `names`: the merged tree's (exact, synonym) index."""
    rep: dict = {}
    droot = from_upham(up_root, up_tax, rep)
    for d in droot.preorder():
        if d.leaf is not None:
            d.leaf.data["dleaf"] = d
    if ac is not None:
        redate(droot, ac, *names, rep)
        m, k, _ = _mrca_map(root, droot)
        fl = fossil_floors(root, m, k, set())
        rep["benchmark"] = {r: benchmark(droot, fl, r) for r in RULES}
    notes: list[dict] = []
    droot, placed = apply_overrides(droot, root, ov, notes)

    # the dated tree's MRCA of the matched species under every merged node (before grafting)
    m, k, dep = _mrca_map(root, droot)
    nleaf: dict[int, int] = {}
    for d in reversed(list(droot.preorder())):
        nleaf[id(d)] = 1 if d.leaf is not None else sum(nleaf[id(c)] for c in d.children)
    # names of groups MDD does not rank (Glires, Ferae, ...), and a first name for those it does, which the decoration
    # below moves to its best fork: the outermost named merged clade with exactly the same species
    for nd in root.preorder():
        d = m[id(nd)]
        if nd.is_leaf or not nd.name or d is None or d.leaf is not None or d.name or k[id(nd)] != nleaf[id(d)]:
            continue
        d.name = taxnames.clean(nd.name)
    apply_names(droot, ov)
    ov.check_all_used(dated=True)

    # fossil floors: no crown younger than a fossil of its genus (capped below the crown's parent split)
    if ac is not None:
        floors = []
        for g, fossil, A in sorted(fossil_floors(root, m, k, placed).values(), key=lambda x: -x[0]):
            new = _floored(A.age, A.parent.age if A.parent is not None else None, g)
            if A.src == S_OVERRIDE or new <= A.age:
                continue
            floors.append({"clade": _label(A), "from": round(A.age, 3), "to": round(new, 3), "fossil": fossil,
                           "first_appearance": round(g, 3), "capped": new < g})
            A.age, A.lo, A.hi, A.src = new, max(A.lo, new), max(A.hi, new), S_FLOOR
        rep["fossil_floors"] = floors

    # an MDD species (grafted, or an Open Tree tip only MDD knows; ToLaD#278) is placed by its MDD genus alone:
    # it joins the dated crown of its genus-mates, whatever its Open Tree parent. Its merged band start is
    # interpolation over Open Tree's taxonomy (Canis lycaon at 14 Ma, Mus species at 40 Ma), not evidence that it
    # is older than its genus, so it never hangs from the stem by it. With one genus-mate: a new split halfway
    # down that mate's own branch, shared by its other MDD congeners.
    # A merged subtree of MDD species alone (a genus node made for grafts of a genus new to us, or Open Tree's genus
    # node over a kept tip whose genus-mates Upham has elsewhere: Salpingotus thomasi) is placed the same way, and
    # with no genus crown, at its MDD family's crown (else its order's): never by its merged parent, whose dated
    # MRCA can be far above the family (Muroidea for the new murid and cricetid genera, ToLaD#278).
    # A group's crown is the split over its matched species; when that split is loose (a mate Upham places far off,
    # Salpingotulus michaelis at the jerboas' superfamily crown: more than 3 x mates + 2 living species under it), the
    # smallest split holding most of them.
    dep = _depths(droot)
    mates: dict[tuple[str, str], list[DNode]] = defaultdict(list)
    n_living: dict[int, int] = defaultdict(int)
    for d in list(droot.preorder()):
        L = d.leaf
        if L is None or L.extinct or L.t1 > 0:
            continue
        p = d
        while p is not None:
            n_living[id(p)] += 1
            p = p.parent
        if L.data.get("mdd") or L.data.get("mdd_rescued"):
            continue
        for rank in ("genus", "family", "order"):
            g = L.data.get(f"mdd_{rank}")
            if g:
                mates[(rank, g)].append(d)
    crown: dict[tuple[str, str], DNode] = {}
    for key, ds in mates.items():
        A = ds[0]
        for d in ds[1:]:
            A = _lca(A, d, dep)
        if n_living[id(A)] > 3 * len(ds) + 2:
            under: Counter = Counter()
            at: dict[int, DNode] = {}
            for d in ds:
                p = d
                while p is not None:
                    under[id(p)] += 1
                    at[id(p)] = p
                    p = p.parent
            A = min((at[i] for i, c in under.items() if 2 * c > len(ds)), key=lambda x: n_living[id(x)])
        crown[key] = A
    gsplit: dict[tuple[str, str], DNode] = {}
    crown_by: Counter = Counter()  # MDD subtrees placed at a crown, by the rank of the crown

    def mdd_only(nd: Node) -> list[Node] | None:
        """nd's leaves, when every one is a living MDD species (a graft or a kept tip only MDD knows)."""
        out = [x for x in nd.preorder() if x.is_leaf]
        if all(not x.extinct and x.t1 <= 0 and (x.data.get("mdd") or x.data.get("mdd_rescued")) for x in out):
            return out
        return None

    def mdd_crown(nd: Node) -> DNode | None:
        sp = mdd_only(nd)
        if not sp:
            return None
        for rank in ("genus", "family", "order"):
            gs = {x.data.get(f"mdd_{rank}") for x in sp}
            G = crown.get((rank, next(iter(gs)))) if len(gs) == 1 else None
            if G is None:
                continue
            crown_by[rank] += 1
            if G.leaf is None:
                return G
            key = (rank, next(iter(gs)))
            if key not in gsplit:  # one mate: a split on its branch
                P = G.parent
                x = DNode(age=P.age / 2, lo=0.0, hi=P.age, src=S_INTERP, anchor=G)
                P.children[P.children.index(G)] = x
                x.parent = P
                x.add(G)
                gsplit[key] = x
                if crown.get(("genus", G.leaf.data.get("mdd_genus"))) is G:  # its genus-mates join the same split
                    gsplit[("genus", G.leaf.data["mdd_genus"])] = x
            return gsplit[key]
        return None

    # an MDD species its taxonomyNotes say was split from one of ours (mdd.sisters sets "mdd_parent") splits that
    # species' own branch instead: sister to it, at half its terminal branch and never older than SPLIT_CAP Ma (a
    # rule, not a date: MDD cites none, and these are splits of one species' populations described as species since
    # 2017; a parent's daughters share the one split). A daughter of a graft waits until that graft is placed.
    dl = {d.leaf.name: d for d in droot.preorder() if d.leaf is not None and not d.leaf.extinct}
    psplit: dict[int, DNode] = {}

    def beside(nd: Node) -> DNode | None:
        D = dl.get(nd.data.get("mdd_parent") or "")
        if D is None or D.parent is None or D.leaf is nd:
            return None
        if id(D) not in psplit:
            P = D.parent
            x = DNode(age=min(P.age / 2, SPLIT_CAP), lo=0.0, hi=P.age, src=S_INTERP, anchor=D)
            P.children[P.children.index(D)] = x
            x.parent = P
            x.add(D)
            psplit[id(D)] = x
        return psplit[id(D)]

    # grafts
    how = Counter()
    clamped = 0
    waiting: list[tuple[Node, DNode]] = []
    for nd in list(root.preorder()):
        p = nd.parent
        if p is None or k[id(nd)] > 0 or k[id(p)] == 0:
            continue
        sub = _sub(nd, placed)
        if sub is None:
            continue
        if nd.is_leaf and nd.data.get("mdd_parent") and nd.data["mdd_parent"] not in dl:
            waiting.append((nd, sub))
            continue
        G = beside(nd) if nd.is_leaf and not nd.extinct and nd.t1 <= 0 else None
        if G is not None:
            G.add(sub)
            G.loose += 1
            dl[nd.name] = sub
            how["MDD species: beside the species it was split from (loose)"] += 1
            continue
        G = mdd_crown(nd)
        if G is not None:
            G.add(sub)
            G.loose += 1
            if nd.is_leaf and nd.name:
                dl.setdefault(nd.name, sub)
            how["MDD species: joins its genus crown (loose)"] += 1
            continue
        A = m[id(p)]
        g = max(nd.t0, sub.age)  # its band start, never below its own oldest split (a group starts at its genus record)
        fossil = nd.kind != "tree" or all(x.leaf.extinct or x.leaf.t1 > 0 for x in sub.preorder() if x.leaf is not None)
        stem = bool(p.data.get("total_group_of")) or g > A.age + EPS
        B = A
        while B.parent is not None and B.parent.age < g:  # older than the crown's parent: further up its ancestral line
            B = B.parent
        P = B.parent
        if stem:
            age = max(g, A.age * 1.02 + 0.01)
            if P is not None:
                age = min(age, P.age - EPS)
            if age <= B.age + EPS / 2:  # a split already there at this age (a graft of the same first appearance): join it
                (B if B.leaf is None else P).add(sub)
                how["on a stem, joins a graft of the same age"] += 1
                continue
        if not stem:
            T = A if A.leaf is None else (A.parent or A)
            T.add(sub)
            T.loose += 1
            how["joins a split (loose)"] += 1
            continue
        x = DNode(age=age, src=S_FOSSIL if fossil else S_INTERP, anchor=A)
        x.lo = age if fossil else B.age
        x.hi = P.age if P is not None else age
        if P is None:
            droot = x
        else:
            P.children[P.children.index(B)] = x
            x.parent = P
        x.add(B)
        x.add(sub)
        how["on a stem (fossil)" if fossil else "on a stem (living, interpolated)"] += 1
    while waiting:  # daughters of grafts, once their parent is in; the rest join their genus crown
        still = [(nd, sub) for nd, sub in waiting if nd.data["mdd_parent"] not in dl]
        if len(still) == len(waiting):
            for nd, sub in still:
                G = mdd_crown(nd)
                if G is not None:
                    G.add(sub)
                    G.loose += 1
                    how["MDD species: joins its genus crown (loose)"] += 1
            break
        for nd, sub in waiting:
            if nd.data["mdd_parent"] in dl:
                G = beside(nd)
                if G is None:
                    G = mdd_crown(nd)
                    how["MDD species: joins its genus crown (loose)"] += 1
                else:
                    how["MDD species: beside the species it was split from (loose)"] += 1
                if G is not None:
                    G.add(sub)
                    G.loose += 1
                    dl[nd.name] = sub
        waiting = still
    # merged ages inside a graft can sit above a clamped attachment: keep every split below its parent
    for d in droot.preorder():
        if d.parent is not None and d.leaf is None and d.age >= d.parent.age:
            d.age = d.parent.age * (1 - 2e-3)
            d.lo, d.hi = min(d.lo, d.age), min(max(d.hi, d.age), d.parent.age)
            clamped += 1
    # a fossil-dated split is as old as its oldest fossil, so nested fossil groups (a family and the genus holding its
    # oldest fossil) come at one date: zero-length branches, given time by ZERO_LENGTH's method (ToLaD#561)
    zero_length(droot, rep)
    # a split still at its parent's date (no time to share at the data's precision) is spliced into it: one event
    spliced = 0
    for d in reversed(list(droot.preorder())):
        p = d.parent
        if (p is not None and d.leaf is None and d.src in (S_FOSSIL, S_INTERP) and d.note < 0
                and tied(p.age, d.age)):
            i = p.children.index(d)
            p.children[i:i + 1] = d.children
            for c in d.children:
                c.parent = p
            p.loose += d.loose
            spliced += 1
    for d in droot.preorder():
        if d.leaf is not None:
            d.leaf.data["dleaf"] = d
    leaves = [d for d in droot.preorder() if d.leaf is not None]
    # the forks named from MDD's taxonomy, now that every species is on the tree (ToLaD#417)
    rep["taxon_names"] = taxnames.decorate(
        droot, lambda L: L.data.get("mdd_taxa") if not L.extinct and L.t1 <= 0 else None,
        locked={e["name"] for e in ov.dated_names},
        genera={d.leaf.data["mdd_genus"] for d in leaves if d.leaf.data.get("mdd_genus")})
    rep["stems_unnamed"] = crown_names(droot)
    splits = [d for d in droot.preorder() if d.leaf is None]
    log["dated_tree"] = {
        **rep,
        "species": len(leaves),
        "living": sum(1 for d in leaves if not (d.leaf.extinct or d.leaf.t1 > 0)),
        "splits": len(splits),
        "splits_by_source": dict(Counter(SRC_NAMES[d.src] for d in splits)),
        "named_splits": sum(1 for d in splits if d.name),
        "grafts": dict(how),
        "clamped_below_parent": clamped,
        "zero_length_spliced": spliced,
        "mdd_crowns_by_rank": dict(crown_by),
        # a fossil whose last appearance is older than the split it hangs from (a dating conflict; should be none)
        "ended_before_split": sorted(d.leaf.name for d in leaves if d.parent is not None and d.leaf.t1 >= d.parent.age)[:20],
        "species_rows_left_out": sum(1 for n in root.preorder() if n.is_leaf and n.name and n.kind in ("tree", "graft")
                                     and n.data.get("dleaf") is None),
    }
    droot.data_notes = notes  # type: ignore[attr-defined]
    return droot


def mdd_structure(droot: DNode) -> dict:
    """Is every MDD order and family one clade of the dated tree (ToLaD#278)? Its living species (MDD's own,
    matched or grafted: leaf.data mdd_order / mdd_family) and the split over them all (their last common
    ancestor): the family is one clade when that split holds no living species MDD puts in another. Also every
    split named for an MDD order or family that holds another's species. A group MDD's species of which Upham's
    tree already splits (a known disagreement) is listed too: the test names each with its reason."""
    dep = _depths(droot)
    living = [d for d in droot.preorder() if d.leaf is not None and not d.leaf.extinct and d.leaf.t1 <= 0]
    below: dict[int, list[DNode]] = {}  # living leaves under each split, by walking up (cheap: depth ~ 60)
    for d in living:
        p = d
        while p is not None:
            below.setdefault(id(p), []).append(d)
            p = p.parent
    out: dict = {"note": mdd_structure.__doc__.split("\n")[0], "checked": {}, "not_one_clade": {}, "named_off": {}}
    for rank in ("order", "family"):
        grp: dict[str, list[DNode]] = defaultdict(list)
        for d in living:
            g = d.leaf.data.get(f"mdd_{rank}")
            if g:
                grp[g].append(d)
        out["checked"][rank] = len(grp)
        for g, ds in sorted(grp.items()):
            A = ds[0]
            for d in ds[1:]:
                A = _lca(A, d, dep)
            others = sorted(d.leaf.name for d in below[id(A)]
                            if d.leaf.data.get(f"mdd_{rank}") not in (None, g))
            if others:
                out["not_one_clade"][f"{rank} {g}"] = {"species": len(ds), "split_holds": len(below[id(A)]),
                                                       "others": len(others), "e.g.": others[:8]}
        for d in droot.preorder():
            if d.leaf is None and d.name and d.name in grp:
                others = sorted(x.leaf.name for x in below.get(id(d), [])
                                if x.leaf.data.get(f"mdd_{rank}") not in (None, d.name))
                if others:
                    out["named_off"][f"{rank} {d.name}"] = {"others": len(others), "e.g.": others[:8]}
    return out


# ------------------------------------------------------------------ per file


def _r(x: float) -> float:
    return float(f"{x:.5g}")


def gen_entry(nd: Node) -> list | None:
    g = nd.data.get("gen_yr")
    if g is None:
        return None
    return [_r(g), GEN_HOW.index(nd.data.get("gen_how", "allometric"))]


def mass_entry(nd: Node) -> list | None:
    """[adult body mass (g), MASS_HOW index]: the model's own mass column (ToLaD#276)."""
    lm = nd.data.get("log_mass")
    src = nd.data.get("mass_src")
    if lm is None or src not in MASS_HOW:
        return None
    dom = nd.data.get("domestic")
    alive = nd.data.get("alive") or 0.0
    if dom and alive > 0:
        stock = min(alive, nd.data.get("domestic_now", dom["stock"]))
        g = (stock * dom["mass_kg"] * 1000 + (alive - stock) * 10 ** lm) / alive
        return [_r(g), MASS_HOW.index("domestic stock")]
    return [_r(10 ** lm), MASS_HOW.index(src)]


def common_name(nd: Node) -> str | None:
    # (Then a curated history's own: the Red List does not assess humans, so "Human" comes from its history, #275;
    # then MDD's, for a species only MDD knows, ToLaD#278.)
    # (A domestic stock that outweighs the leaf's wild part names it, #435: the Red List names the wild form it assesses,
    # and most of those alive on the leaf are the pig, the sheep, not the wild boar, the mouflon.)
    return (nd.data.get("common_override") or nd.data.get("stock_common") or (nd.data.get("red_list") or {}).get("common")
            or (nd.data.get("history") or {}).get("common") or nd.data.get("common_mdd")
            or nd.data.get("common_list") or None)  # (a bird's eBird/Clements or a reptile's Red List name, amniotes.py, #539/#592)


def file_meta(droot: DNode | None, rows: list[tuple[Node, bool]]) -> dict | None:
    """The dated tree induced on this file's species rows, plus their common names and generation lengths."""
    row_of = {id(nd): i for i, (nd, stub) in enumerate(rows) if not stub}
    common, gen, mass, count, lost, seen = {}, {}, {}, {}, {}, {}
    for nd, stub in rows:
        if stub or not nd.is_leaf or not nd.name:
            continue
        i = row_of[id(nd)]
        c = common_name(nd)
        if c:
            common[str(i)] = c
        g = gen_entry(nd)
        if g:
            gen[str(i)] = g
        m = mass_entry(nd)
        if m:
            mass[str(i)] = m
        if nd.data.get("count_src"):
            count[str(i)] = nd.data["count_src"]
        if nd.data.get("lost_src"):
            lost[str(i)] = nd.data["lost_src"]
            # (where its band's end comes from, merge.lost_end, ToLaD#624: the Red List's yearLastSeen, its own last
            # fossil brought forward to 1500, or a century ago; and the Red List's field where it has one)
            ls = nd.data.get("last_seen")
            seen[str(i)] = {"end": nd.data.get("lost_end", "century"), "year": (ls or {}).get("year"),
                            **({k: ls[k] for k in ("field", "assessed", "cite", "url") if k in ls} if ls else {})}
    out: dict = {"common": common, "gen": gen, "mass": mass}
    if count:  # (a reptile's published count, ToLaD#578: only files that hold one carry the key)
        out["count"] = count
    if lost:  # (who says a species was lost since 1500 CE, ToLaD#607/#622: only files that hold one)
        out["lost"] = lost
    if seen:  # (the year it was last seen, as its Red List assessment gives it, ToLaD#624: the end of its band)
        out["seen"] = seen
    if droot is None:
        return out
    marked = {id(nd.data["dleaf"]) for nd, stub in rows if not stub and nd.data.get("dleaf") is not None}
    if not marked:
        return out
    out.update(_induce(droot, marked, lambda leaf: [row_of[id(leaf)]]))
    return out


def all_meta(droot: DNode | None, where: dict[int, tuple[int, int]]) -> dict:
    """The dated tree induced on every species row of every file (ToLaD#247: the whole-mammal fan): as
    file_meta's `nodes`, but a species is `[parent, tile, row]` (tile -1: the skeleton) and `grafts` lists
    `[tile, row]` pairs. `where` maps id(species node) to its (tile, row)."""
    if droot is None:
        return {}
    marked = {id(d) for d in droot.preorder() if d.leaf is not None and id(d.leaf) in where}
    if not marked:
        return {}
    return _induce(droot, marked, lambda leaf: list(where[id(leaf)]))


def _induce(droot: DNode, marked: set[int], ref) -> dict:
    """The dated tree induced on the marked leaves; `ref(leaf node)` is a species' entry after its parent."""
    # induce: postorder keep nodes with >= 2 marked branches
    keep: dict[int, DNode | None] = {}
    kids_of: dict[int, list[DNode]] = {}
    for d in reversed(list(droot.preorder())):
        if d.leaf is not None:
            keep[id(d)] = d if id(d) in marked else None
            continue
        ks = [keep[id(c)] for c in d.children if keep[id(c)] is not None]
        if not ks:
            keep[id(d)] = None
        elif len(ks) == 1:
            keep[id(d)] = ks[0]
        else:
            keep[id(d)] = d
            kids_of[id(d)] = ks
    top = keep[id(droot)]
    nodes, names, names_en, loose, notes, grafts = [], {}, {}, {}, {}, []
    st = [(top, -1)]
    while st:
        d, par = st.pop()
        i = len(nodes)
        if d.leaf is not None:
            r = ref(d.leaf)
            nodes.append([par, *r])
            if d.graft:
                grafts.append(r if len(r) > 1 else r[0])
            continue
        nodes.append([par, _r(d.age), _r(d.lo), _r(d.hi), d.src])
        if d.name:
            names[str(i)] = d.name
        if d.name_en:
            names_en[str(i)] = d.name_en
        if d.loose:
            loose[str(i)] = d.loose
        if d.note >= 0:
            notes[str(i)] = d.note
        st.extend((c, i) for c in reversed(kids_of[id(d)]))
    return {"nodes": nodes, "names": names, "names_en": names_en, "loose": loose, "notes": notes, "grafts": sorted(grafts)}


def skeleton_meta(droot: DNode | None) -> dict:
    return {
        "sources": SRC_NAMES,
        "upham": "Upham, N.S., Esselstyn, J.A. & Jetz, W. (2019). Inferring the mammal tree: species-level "
                 "sets of phylogenies for questions in ecology, evolution, and conservation. PLoS Biology 17: "
                 "e3000494. Node-dated MCC tree of the completed 5,911-species posterior (topology-constrained, birth-death); node heights and 95% HPDs",
        "alvarez": AC_CITE,
        "ages": AGES,
        "gen_how": GEN_HOW,
        "mass_how": MASS_HOW,
        "common_source": "IUCN Red List 2026-1 (GBIF checklist doi:10.15468/0qnb58), preferred English name",
        # who says a species was lost since 1500 CE (the files' `lost`, ToLaD#607/#622; the same list in every tree)
        "lost_by": [{k: e[k] for k in ("label", "says", "cite", "url")} for e in LOST_BY],
        "overrides": getattr(droot, "data_notes", []) if droot is not None else [],
    }
