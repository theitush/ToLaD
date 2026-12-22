"""Name matching (Upham, PBDB -> Open Tree), fossil grafting and dating."""

from __future__ import annotations

from collections import Counter, defaultdict

from . import anchors, lastseen
from .anchors import year_to_ma
from .load import norm_name
from .newick import NNode
from .tree import (BINOMIAL, D_ANCHOR, D_FOSSIL, D_INTERP, D_UPHAM, Node,
                   ancestor_of_rank)

EPS = 1e-4  # Myr; minimum separation enforced between nested ages


def leaf_context(nd: Node) -> tuple[str | None, str | None]:
    fam = ancestor_of_rank(nd, "family")
    order = ancestor_of_rank(nd, "order")
    return (fam.name if fam else None, order.name if order else None)


def ancestor_names(nd: Node) -> set[str]:
    out = set()
    p = nd.parent
    while p is not None:
        if p.name:
            out.add(p.name)
        out.update(p.alt)
        p = p.parent
    return out


def build_leaf_index(root: Node, ott_syn: dict[int, list[str]], phy_syn: dict[str, str]):
    """name -> OT leaf, with a second map for synonyms."""
    exact: dict[str, Node] = {}
    syn: dict[str, list[Node]] = defaultdict(list)
    for nd in root.preorder():
        if nd.is_leaf and nd.name and nd.kind == "tree" and not nd.data.get("empty_higher"):
            exact[nd.name] = nd
    for nm, nd in list(exact.items()):
        cands = set(nd.alt)
        for s in ott_syn.get(nd.ott, []):
            s2 = norm_name(s)
            if BINOMIAL.match(s2):
                cands.add(s2)
        if nm in phy_syn:
            cands.add(phy_syn[nm])
        for c in cands:
            if c != nm:
                syn[c].append(nd)
    # PHYLACINE old-name -> 1.2-name also lets 1.2 names find an old OT name
    rev: dict[str, list[str]] = defaultdict(list)
    for old, new in phy_syn.items():
        rev[new].append(old)
    for new, olds in rev.items():
        for o in olds:
            if o in exact and new not in exact:
                syn[new].append(exact[o])
    return exact, syn


def context_ok(nd: Node, family: str | None, order: str | None) -> bool:
    """Parent-context check: the candidate must sit under the given family or
    order (by name, anywhere in its ancestry) when we know them."""
    names = ancestor_names(nd)
    if not names or not (family or order):
        # (a record with neither family nor order has nothing to contradict the name: PBDB's Vulpavus ovatus, Kokopellia
        # juddi, Turgidodon rhaister are Open Tree's leaves, not second leaves of the same species; ToLaD#279)
        return True
    if family and family in names:
        return True
    if order and order in names:
        return True
    fam, ordr = leaf_context(nd)
    # no family/order information on the OT side: accept
    return fam is None and ordr is None


def match_upham(root: Node, up_root: NNode, up_tax: dict[str, dict], exact, syn, log: dict) -> dict[str, Node]:
    how = Counter()
    mapping: dict[str, Node] = {}
    taken: set[int] = set()
    for tip in up_root.leaves():
        t = up_tax.get(tip.label)
        if t is None:
            how["no taxonomy row"] += 1
            continue
        hit = None
        method = None
        for cand, meth in ((t["name"], "exact"), (t["msw3"], "msw3-name")):
            if cand and cand in exact:
                nd = exact[cand]
                if id(nd) not in taken and context_ok(nd, t["family"], t["order"]):
                    hit, method = nd, meth
                    break
        if hit is None:
            for cand in (t["name"], t["msw3"]):
                for nd in syn.get(cand, []) if cand else []:
                    if id(nd) not in taken and context_ok(nd, t["family"], t["order"]):
                        hit, method = nd, "synonym"
                        break
                if hit:
                    break
        if hit is None:
            how["unmatched"] += 1
            continue
        how[method] += 1
        taken.add(id(hit))
        hit.upham = tip.label
        hit.data["upham_names"] = [x for x in (t["name"], t["msw3"]) if x]
        hit.data["upham_family"] = t["family"]
        hit.data["upham_order"] = t["order"]
        tip.ot = hit
        mapping[tip.label] = hit
        if t["extinct"]:
            hit.data["upham_extinct"] = True
    n = sum(1 for _ in up_root.leaves())
    log["upham_match"] = {"tips": n, **how, "rate": round(len(mapping) / n, 4)}
    return mapping


# ------------------------------------------------------------------ extinct


def set_extinct_flags(root: Node, phy: dict, pbdb_by_name: dict, log: dict) -> None:
    c = Counter()
    for nd in root.preorder():
        if not nd.is_leaf or nd.kind != "tree" or nd.data.get("empty_higher"):
            continue
        p = phy.get(nd.name)
        if p is not None:
            st = p["iucn"]
            nd.data["iucn"] = st
            if st in ("EP", "EX"):
                nd.extinct = True
                nd.data["extinct_by"] = "PHYLACINE " + st
            c["phylacine:" + ("extinct" if nd.extinct else "living")] += 1
            continue
        if nd.data.get("upham_extinct"):
            nd.extinct = True
            nd.data["extinct_by"] = "Upham"
        elif nd.upham:
            pass  # in Upham as living
        else:
            pb = pbdb_by_name.get(nd.name)
            flags = nd.data.get("ott_flags", set())
            if pb is not None and pb.get("is_extant") == "extinct":
                nd.extinct = True
                nd.data["extinct_by"] = "PBDB"
            elif pb is None and ("extinct" in flags or "extinct_inherited" in flags):
                nd.extinct = True
                nd.data["extinct_by"] = "OTT flag"
        c["extinct" if nd.extinct else "living"] += 1
    for nd in root.preorder():
        if nd.is_leaf and nd.extinct and nd.name in anchors.STOCK_SPECIES:
            # extinct in the wild is not extinct (#435): a leaf holding a domestic stock today is alive. The flag comes
            # from a list of wild species (PHYLACINE codes the wild dromedary EP), and it would end the leaf's band in
            # the past with its stock still counted
            nd.extinct = False
            nd.data["extinct_in_wild_by"] = nd.data.pop("extinct_by", None)
            c["extinct in the wild, alive as a domestic stock"] += 1
    log["extinct_flags"] = dict(c)


def drop_unrecognised(root: Node, recognised, ott_syn: dict[int, list[str]], phy_syn: dict[str, str],
                      log: dict) -> None:
    """ToLaD#116: a living Open Tree tip that no extant-species list recognises (Upham, PHYLACINE, the IUCN
    Red List, Greenspoon's census/model tables, the domestic tables) is not drawn as a species.

    Such a tip is a subspecies (Felis affinis), a stale spelling (Puma yaguarondi), a synonym (Lynx
    vulgaris) or a fossil without an extinct flag (Lynx spelaea): its individuals are already counted by
    the species that holds them, so a count of its own counts them twice. It is dropped rather than kept
    with no count, because a living leaf with no individuals is a species the tree says exists and nobody
    is in it. When one of the recognised leaves knows the tip's name as a synonym (Open Tree, PHYLACINE,
    Upham/MSW3), the name is folded into that leaf's alt names, so it is still found by name.
    `recognised(nd)` says whether a living tip is on a list. A fossil PBDB knows comes back as a graft."""
    tips = [nd for nd in root.preorder() if nd.is_leaf and nd.kind == "tree" and nd.name and not nd.extinct
            and not nd.data.get("empty_higher") and nd.name != "Homo sapiens"]
    drop = [nd for nd in tips if not recognised(nd)]
    gone = {id(nd) for nd in drop}
    # synonym -> the recognised leaf that carries it
    owner: dict[str, list[Node]] = defaultdict(list)
    for nd in root.preorder():
        if not nd.is_leaf or nd.kind != "tree" or not nd.name or id(nd) in gone or nd.data.get("empty_higher"):
            continue
        for s in set(nd.alt) | set(nd.data.get("upham_names", [])) | {norm_name(x) for x in ott_syn.get(nd.ott, [])}:
            if s != nd.name:
                owner[s].append(nd)
    by_name = {nd.name: nd for nd in root.preorder() if nd.is_leaf and nd.name and id(nd) not in gone}
    for old, new in phy_syn.items():
        if new in by_name and old != new:
            owner[old].append(by_name[new])
    folded, felidae = [], []
    for nd in drop:
        own = {norm_name(x) for x in ott_syn.get(nd.ott, [])} | set(nd.alt)
        tgt = {id(x): x for x in owner.get(nd.name, [])}
        tgt.update({id(by_name[x]): by_name[x] for x in own if x in by_name})
        if len(tgt) == 1:
            t = next(iter(tgt.values()))
            t.alt.append(nd.name)
            folded.append(f"{nd.name} -> {t.name}")
        if "Felidae" in ancestor_names(nd):
            felidae.append(nd.name)
        par = nd.parent
        par.children.remove(nd)
        while par is not root and all(c.is_leaf and c.data.get("empty_higher") for c in par.children):
            # a node left with no species under it: an empty higher taxon, kept for grafting and dropped
            # with its empty children (drop_empty) if no fossil lands in it
            par.data["empty_higher"] = True
            par = par.parent
    log["unrecognised_tips"] = {
        "note": "living Open Tree tips no extant-species list recognises (Upham, PHYLACINE, IUCN Red List, "
                "Greenspoon/IUCN census and model tables, domestic tables), dropped (ToLaD#116): subspecies, "
                "stale spellings, synonyms and unflagged fossils of species the tree already counts",
        "living_tips_checked": len(tips), "dropped": len(drop), "folded_into_a_synonym_leaf": len(folded),
        "felidae": sorted(felidae), "folded_examples": folded[::max(1, len(folded) // 15)][:15],
        "dropped_examples": [nd.name for nd in drop[::max(1, len(drop) // 20)]][:20],
    }


# ------------------------------------------------------------------ PBDB


MIN_RANGE_MA = 0.05  # Myr: the shortest band a fossil range gets (pbdb_range); an undated fossil's stub (assign_bands)


def pbdb_range(r: dict) -> tuple[float, float] | None:
    fmax, fmin = r.get("firstapp_max_ma"), r.get("firstapp_min_ma")
    lmax, lmin = r.get("lastapp_max_ma"), r.get("lastapp_min_ma")
    if fmax is None or fmin is None:
        return None
    fmax, fmin = float(fmax), float(fmin)
    lmax = float(lmax) if lmax is not None else fmax
    lmin = float(lmin) if lmin is not None else fmin
    if (fmax, fmin) == (lmax, lmin):
        # one interval: centre a species-length (<= 2 Myr) range inside it
        c = (fmax + fmin) / 2
        t0 = min(fmax, c + 1.0)
        t1 = max(fmin, c - 1.0)
    else:
        t0 = (fmax + fmin) / 2
        t1 = (lmax + lmin) / 2
    if t0 - t1 < MIN_RANGE_MA:
        c = (t0 + t1) / 2
        t0, t1 = c + MIN_RANGE_MA / 2, max(0.0, c - MIN_RANGE_MA / 2)
    return t0, t1


def graft_pbdb(root: Node, species: list[dict], exact, syn, log: dict, ov,
               bucket_name: str = "Mammalia incertae sedis (fossil)", path=None) -> None:
    """`path` (the amniotes, fossils.Path_): where the tree has no node for a fossil's genus, family or order, a
    hook `path(record, genus) -> (node, [(rank, name), ...]) | None` gives the node to graft under and the taxa
    between it and the genus (outer first), made as groups; None leaves the fossil to the ladder below (the bucket)."""
    how = Counter()
    # OT name indices for higher taxa
    by_name: dict[str, list[Node]] = defaultdict(list)
    genus_leaves: dict[str, list[Node]] = defaultdict(list)
    for nd in root.preorder():
        if nd.name and not (nd.is_leaf and not nd.data.get("empty_higher")):
            by_name[nd.name].append(nd)
        if nd.is_leaf and nd.kind == "tree" and nd.genus():
            genus_leaves[nd.genus()].append(nd)

    # Families/orders that the synthesis tree does not resolve as a node
    # ("broken" taxa, e.g. Hominidae): use the MRCA of the OT leaves Upham
    # assigns to them, when that MRCA is tight.
    up_groups: dict[tuple[str, str], list[Node]] = defaultdict(list)
    for nd in root.preorder():
        if nd.is_leaf and nd.data.get("upham_family"):
            up_groups[("family", nd.data["upham_family"])].append(nd)
            up_groups[("order", nd.data["upham_order"])].append(nd)
    n_named = 0
    for (rank, nm), members in up_groups.items():
        if nm in by_name or len(members) < 2:
            continue
        m = _mrca(members)
        n_extant = sum(1 for x in m.preorder() if x.is_leaf and x.upham) if m is not None else 0
        if m is None or m is root or n_extant > 1.5 * len(members) + 2:
            continue
        if m.name is None:
            m.name, m.rank = nm, rank
        else:
            m.alt.append(nm)
        m.data["name_from_upham"] = nm
        by_name[nm].append(m)
        n_named += 1
    log["upham_named_broken_taxa"] = n_named

    bucket = Node(name=bucket_name, rank="no rank", kind="bucket", taxonomic=True)
    created: dict[tuple[str, str], Node] = {}

    def pick(name: str | None, under: Node | None, ranks: tuple[str, ...]) -> Node | None:
        if not name:
            return None
        cands = by_name.get(name, [])
        if under is not None:
            cands = [c for c in cands if _is_desc(c, under)]
        pref = [c for c in cands if c.rank in ranks]
        cands = pref or cands
        return cands[0] if len(cands) == 1 or (cands and pref) else None

    def group(kind_rank: str, name: str, parent: Node) -> Node:
        key = (kind_rank, name)
        g = created.get(key)
        if g is None:
            g = Node(name=name, rank=kind_rank, kind="group", taxonomic=True)
            g.data["created_from"] = "PBDB"
            parent.add(g)
            created[key] = g
            by_name[name].append(g)
        return g

    def order_node(order: str | None) -> Node:
        n = pick(order, None, ("order", "superorder", "suborder", "infraorder"))
        if n is not None:
            return n
        if order:
            if bucket.parent is None:
                root.add(bucket)
            return group("order", order, bucket)
        if bucket.parent is None:
            root.add(bucket)
        return bucket

    def family_node(family: str | None, order: str | None) -> Node:
        onode = pick(order, None, ("order", "superorder", "suborder", "infraorder")) if order else None
        f = pick(family, onode, ("family", "subfamily", "superfamily"))
        if f is None and family:
            f = pick(family, None, ("family",))
            if f is not None and onode is not None and not _is_desc(f, onode):
                f = None
        if f is not None:
            return f
        on = order_node(order)
        if family:
            return group("family", family, on)
        return on

    # PBDB's own living species: an extinct PBDB species that Open Tree files as a synonym of one of these is a
    # different species to PBDB (OTT 3.7 sinks Homo floresiensis into Homo sapiens, the aurochs into cattle, the
    # Miocene dolphin Pomatodelphis into the spinner dolphin; ToLaD#275), so it is not merged
    # into the living leaf (its range would replace the living species' first appearance) but grafted on its own.
    pbdb_living = {norm_name(r["taxon_name"]) for r in species if r.get("is_extant") == "extant"}
    # an extinct species PBDB does not carry (overrides.toml [[fossil_leaf]], Denisovans, ToLaD#280): grafted
    # like a PBDB record with its literature range, under its genus
    known = {norm_name(r["taxon_name"]) for r in species}
    extra = []
    for e in ov.fossil_leaves:
        if e["name"] in known:
            raise RuntimeError(f"overrides.toml fossil_leaf {e['name']}: PBDB carries it; use [[date]]")
        fad, lad = float(e["fad"]), float(e["lad"])
        if not fad > lad:
            raise RuntimeError(f"overrides.toml fossil_leaf {e['name']}: fad must be older than lad")
        extra.append({"taxon_name": e["name"], "taxon_no": None, "is_extant": "extinct", "n_occs": None,
                      "firstapp_max_ma": fad, "firstapp_min_ma": fad, "lastapp_max_ma": lad, "lastapp_min_ma": lad,
                      "order": e["order"], "family": e["family"], "genus": e["name"].split()[0],
                      "fossil_leaf": True})
        ov.applied["fossil_leaf"].append({"name": e["name"], "fad_lad": [fad, lad]})
    for r in list(species) + extra:
        name = norm_name(r["taxon_name"])
        if name in ov.exclude:
            how["excluded (overrides.toml)"] += 1
            ov.applied["exclude"].append(name)
            continue
        if not BINOMIAL.match(name):
            how["not a plain binomial"] += 1
            continue
        rng = pbdb_range(r)
        if name in ov.dates:
            e = ov.dates[name]
            new = (float(e.get("fad", rng[0] if rng else 0.0)), float(e.get("lad", rng[1] if rng else 0.0)))
            if not new[0] > new[1]:
                raise RuntimeError(f"overrides.toml date {name}: first appearance {new[0]} must be older "
                                   f"than last appearance {new[1]} (set lad too)")
            ov.applied["date"].append({"name": name, "pbdb_fad_lad": [round(x, 3) for x in rng] if rng else None,
                                       "fad_lad": list(new)})
            rng = new
        fam, order, genus = r.get("family"), r.get("order"), r.get("genus") or name.split()[0]
        # 1. existing OT leaf?
        hit = None
        if name in exact and context_ok(exact[name], fam, order):
            hit = exact[name]
            m = "exact"
        else:
            for nd in syn.get(name, []):
                # (the same epithet in another genus is one species recombined, e.g. Anoa quarlesi: still merged)
                if (r.get("is_extant") == "extinct" and nd.name in pbdb_living
                        and nd.name.split()[-1] != name.split()[-1]):
                    how["extinct synonym of a PBDB living species (grafted on its own)"] += 1
                    continue
                if context_ok(nd, fam, order):
                    hit, m = nd, "synonym"
                    break
        if hit is not None:
            how["matched OT leaf (" + m + ")"] += 1
            hit.pbdb = int(r["taxon_no"]) if r.get("taxon_no") else None
            if name in ov.dates:
                hit.data["date_override"] = True
            if rng:
                hit.fad, lad = rng
                if hit.extinct:
                    hit.lad = lad
            continue
        if r.get("is_extant") != "extinct":
            how["living, not in OT (skipped)" if r.get("is_extant") == "extant" else "status unknown (skipped)"] += 1
            continue
        # (A [[date]] override's literature range stands in for occurrences PBDB has not entered, e.g. Homo naledi.)
        if not rng or not (r.get("n_occs") or name in ov.dates or r.get("fossil_leaf")):
            how["no occurrences/range (skipped)"] += 1
            continue
        # 2. graft under genus / family / order
        fnode = None
        g = None
        fam_ot = pick(fam, None, ("family",)) if fam else None
        ord_ot = pick(order, None, ("order",)) if order else None
        ctx = fam_ot or ord_ot
        cand = pick(genus, ctx, ("genus", "subgenus"))
        if cand is None and ctx is None:
            cand = pick(genus, None, ("genus",))
        if cand is not None and cand.kind == "tree":
            g = cand
            how["grafted: OT genus"] += 1
        elif cand is not None:
            g = cand
            how["grafted: PBDB genus (created)"] += 1
        else:
            # broken genus: OT leaves share the genus name but no genus node
            gl = [x for x in genus_leaves.get(genus, []) if ctx is None or _is_desc(x, ctx)]
            if gl:
                m = _mrca(gl)
                if m is not None and m.is_leaf:
                    m = m.parent  # never graft under a species tip
                if m is not None and m is not root and _n_leaves(m) <= 3 * len(gl) + 2:
                    g = m
                    how["grafted: MRCA of OT genus members"] += 1
            fam_in = pick(fam, None, ("family", "subfamily", "superfamily")) if fam and path is not None else None
            ord_in = pick(order, None, ("order", "superorder", "suborder", "infraorder")) if order and path else None
            if g is None and path is not None and not (  # (a node of the tree, not a group grafted here)
                    (fam_in is not None and fam_in.kind == "tree") or (ord_in is not None and ord_in.kind == "tree")):
                res = path(r, genus)
                if res is not None:
                    at, between = res
                    for rk, nm in between:
                        at = group(rk, nm, at)
                    g = group("genus", genus, at)
                    how["grafted: taxonomy path (genus created)"] += 1
            if g is None:
                fnode = family_node(fam, order)
                g = group("genus", genus, fnode)
                how["grafted: PBDB genus (created)"] += 1
        leaf = Node(name=name, rank="species", kind="graft", taxonomic=True, extinct=True,
                    pbdb=int(r["taxon_no"]) if r.get("taxon_no") else None)
        leaf.fad, leaf.lad = rng
        leaf.date_src = D_FOSSIL
        leaf.data["n_occs"] = r.get("n_occs")
        if name in ov.dates:
            leaf.data["date_override"] = True
        leaf.data["pbdb_family"] = fam
        leaf.data["pbdb_order"] = order
        g.add(leaf)
    # A [[date]] for a species PBDB lacks (Orrorin tugenensis, ToLaD#275): its Open Tree leaf takes the range.
    done = {a["name"] for a in ov.applied["date"]}
    for name, e in ov.dates.items():
        hits = [] if name in done else [n for n in _find(root, name) if n.is_leaf]
        if len(hits) == 1 and "fad" in e and "lad" in e:
            hits[0].fad, hits[0].lad = float(e["fad"]), float(e["lad"])
            hits[0].data["date_override"] = True
            ov.applied["date"].append({"name": name, "pbdb_fad_lad": None, "fad_lad": [hits[0].fad, hits[0].lad]})
    log["pbdb_graft"] = dict(how)
    log["pbdb_groups_created"] = Counter(k[0] for k in created)
    # name-match summary: how deep into the Open Tree did each fossil land?
    level = Counter()
    for nd in root.preorder():
        if nd.kind != "graft":
            continue
        p = nd.parent
        while p is not None and p.kind != "tree":
            p = p.parent
        if p is None or p is root:
            level["unplaced (Mammalia root / incertae sedis)"] += 1
        elif p.rank in ("genus", "subgenus") or (p.name and p.name == nd.genus()):
            level["under OT genus"] += 1
        elif p.rank in ("family", "subfamily", "tribe", "subtribe", "superfamily") or p.data.get("name_from_upham"):
            level["under OT family-level node"] += 1
        else:
            level["under OT order or higher"] += 1
    matched_leaf = sum(v for k, v in how.items() if k.startswith("matched OT leaf"))
    used = max(matched_leaf + sum(level.values()), 1)  # (a tree whose grafts all went onto a taxonomy path's stems)
    log["pbdb_match"] = {
        "species_used": used,
        "matched_existing_OT_species": matched_leaf,
        **{f"grafted {k}": v for k, v in level.items()},
        "rate_matched_species": round(matched_leaf / used, 4),
        "rate_species_or_genus": round((matched_leaf + level["under OT genus"]) / used, 4),
        "rate_family_or_better": round((matched_leaf + level["under OT genus"]
                                        + level["under OT family-level node"]) / used, 4),
    }


def _is_desc(nd: Node, anc: Node) -> bool:
    p = nd
    while p is not None:
        if p is anc:
            return True
        p = p.parent
    return False


def _path(nd: Node) -> list[Node]:
    out = []
    while nd is not None:
        out.append(nd)
        nd = nd.parent
    return out[::-1]


def _mrca(nodes: list[Node]) -> Node | None:
    paths = [_path(n) for n in nodes]
    m = None
    for level in zip(*paths):
        if all(x is level[0] for x in level):
            m = level[0]
        else:
            break
    return m


def _n_leaves(nd: Node) -> int:
    return sum(1 for x in nd.preorder() if x.is_leaf)


# ------------------------------------------------------------------ dating


def calibrate(root: Node, up_root: NNode, log: dict) -> None:
    """Give OT internal nodes the Upham age of their MRCA when the clade is
    concordant (the Upham MRCA has exactly the same matched tips)."""
    # Upham: depth, parent, matched-tip counts
    up_nodes = list(up_root.iter_preorder())
    depth = {}
    for u in up_nodes:
        depth[id(u)] = 0 if u.parent is None else depth[id(u.parent)] + 1
        u.nmatch = 0
    for u in reversed(up_nodes):
        if not u.children:
            u.nmatch = 1 if getattr(u, "ot", None) is not None else 0
        else:
            u.nmatch = sum(c.nmatch for c in u.children)

    def lca(a: NNode, b: NNode) -> NNode:
        while depth[id(a)] > depth[id(b)]:
            a = a.parent
        while depth[id(b)] > depth[id(a)]:
            b = b.parent
        while a is not b:
            a, b = a.parent, b.parent
        return a

    ot2up = {id(u.ot): u for u in up_nodes if not u.children and getattr(u, "ot", None) is not None}
    n_cal = n_int = 0
    for nd in root.postorder():
        if nd.is_leaf:
            u = ot2up.get(id(nd))
            nd.data["_up"] = u
            nd.data["_k"] = 1 if u else 0
            continue
        m = None
        k = 0
        for c in nd.children:
            cu = c.data.get("_up")
            if cu is None:
                continue
            k += c.data["_k"]
            m = cu if m is None else lca(m, cu)
        nd.data["_up"] = m
        nd.data["_k"] = k
        if m is not None and k >= 2 and m.nmatch == k and m.height is not None:
            nd.age = m.height
            nd.date_src = D_UPHAM
            if m.hpd:
                nd.data["age_hpd"] = m.hpd
            n_cal += 1
        else:
            n_int += 1
    for nd in root.preorder():
        nd.data.pop("_up", None)
        nd.data.pop("_k", None)
    log["dating"] = {"upham_calibrated_nodes": n_cal, "uncalibrated_internal": n_int}


# ------------------------------------------------------------------ stem fossils
#
# Taxonomy often files fossils inside a crown group that they predate: a
# Cretaceous "didelphimorph", a Paleocene "carnivoran", an Eocene "equid". The
# dating rule "a parent is at least as old as its oldest child's first
# appearance" then drags the crown node (and every extant lineage under it)
# back to the fossil's age, which inflates the clade's band and its share of
# deep-time ghost lineages.
#
# Instead, a fossil-only subtree that is older than the upper end of the
# Upham 95% HPD of an enclosing crown node is treated as a stem member: it is
# moved next to that crown, inside a new "total group" node that carries the
# taxon's name, while the crown keeps its molecular age and is renamed
# "<name> (crown)". Manual cases are listed in overrides.toml [[placement]];
# everything else follows this rule (rehome_stem_fossils).


def total_group(c: Node) -> Node:
    """Wrap crown node c in a total-group node (once) and return the wrapper."""
    if c.data.get("total_group_of"):
        return c
    w = c.data.get("tg")
    if w is not None:
        return w
    w = Node(name=c.name, ott=c.ott, rank=c.rank, kind="tree", taxonomic=True)
    w.data["total_group_of"] = c.name
    par = c.parent
    par.children[par.children.index(c)] = w
    w.parent = par
    w.add(c)
    c.data["crown_of"] = c.name
    c.data["tg"] = w
    c.name = f"{c.name} (crown)" if c.name else None
    c.ott = None
    return w


def _find(root: Node, name: str) -> list[Node]:
    hits = [n for n in root.preorder() if n.name == name or name in n.alt]
    # keep only the outermost matches
    return [h for h in hits if not any(o is not h and _is_desc(h, o) for o in hits)]


def add_domestic_leaves(root: Node, ov, log: dict) -> None:
    """A leaf of its own for each overrides.toml [[domestic_leaf]] (ToLaD#175): a domestic form that no
    species list carries as a species (Open Tree and Upham fold the dog into Canis lupus as a subspecies),
    beside its wild ancestor `sister` under the same parent. Its band starts at `age` (assign_bands takes it
    as an anchor), so the ancestor's own leaf, band and counts are untouched; the dated tree splits it off
    the ancestor's lineage at `age` (dated.apply_overrides)."""
    added = []
    for e in ov.domestic_leaves:
        if any(n.name == e["name"] for n in root.preorder()):
            raise RuntimeError(f"overrides.toml domestic_leaf {e['name']}: already a node of the tree")
        sis = [n for n in _find(root, e["sister"]) if n.is_leaf]
        if len(sis) != 1:
            raise RuntimeError(f"overrides.toml domestic_leaf {e['name']}: sister {e['sister']!r} is "
                               f"{len(sis)} leaves, not one")
        leaf = Node(name=e["name"], rank="species", kind="tree", taxonomic=True)
        leaf.data["domestic_leaf"] = True
        sis[0].parent.add(leaf)
        added.append(e["name"])
        ov.applied["domestic_leaf"].append({"name": e["name"], "sister": e["sister"], "age": float(e["age"])})
    log["domestic_leaves"] = added


def apply_placements(root: Node, ov, log: dict) -> None:
    for p in ov.placements:
        targets = [t for t in _find(root, p["stem_of"]) if t.kind == "tree" and not t.is_leaf]
        if len(targets) != 1:
            raise RuntimeError(f"overrides.toml placement {p['name']}: stem_of {p['stem_of']!r} matched "
                               f"{len(targets)} nodes")
        tgt = targets[0]
        for s in _find(root, p["name"]):
            if s is tgt or not _is_desc(s, tgt):
                raise RuntimeError(f"overrides.toml placement {p['name']}: not inside {p['stem_of']}")
            old = s.parent
            old.children.remove(s)
            s.parent = None
            total_group(tgt).add(s)
            for x in s.preorder():
                x.data["placement_override"] = p["name"]
            ov.applied["placement"].append({"name": p["name"], "from_parent": old.name or "(unnamed)",
                                            "to": f"stem of {p['stem_of']}",
                                            "leaves": sum(1 for x in s.preorder() if x.is_leaf)})


def rehome_stem_fossils(root: Node, log: dict) -> None:
    live: dict[int, bool] = {}
    floor: dict[int, float] = {}
    for nd in root.postorder():
        if nd.is_leaf:
            live[id(nd)] = (not nd.extinct) or bool(nd.upham)
            floor[id(nd)] = leaf_floor(nd)
        else:
            live[id(nd)] = any(live[id(c)] for c in nd.children)
            floor[id(nd)] = max(floor[id(c)] for c in nd.children)
    cands = [nd for nd in root.preorder()
             if nd.parent is not None and not live[id(nd)] and live[id(nd.parent)]]
    moves = []
    for s in cands:
        f = floor[id(s)]
        violated = []
        p = s.parent
        while p is not None:
            if p.date_src == D_UPHAM and not p.data.get("total_group_of"):
                hpd = p.data.get("age_hpd")
                upper = hpd[1] if hpd else p.age
                if f > upper:
                    violated.append(p)
                else:
                    break
            p = p.parent
        if not violated:
            continue
        tgt = violated[-1]
        if tgt is root:
            if len(violated) < 2:
                continue
            tgt = violated[-2]
        s.parent.children.remove(s)
        s.parent = None
        total_group(tgt).add(s)
        moves.append((tgt.data["crown_of"] or "(unnamed clade)", s.name or "(unnamed)", round(f, 2), round(tgt.age, 2)))
    by_target = Counter(m[0] for m in moves)
    log["stem_rehoming"] = {
        "rule": "fossil-only subtrees older than the Upham 95% HPD upper bound of an enclosing crown node "
                "are moved to that crown's stem (inside a total-group node)",
        "subtrees_moved": len(moves),
        "total_groups": len(by_target),
        "by_crown": dict(by_target.most_common()),
        "largest_age_gaps": [{"crown": m[0], "moved": m[1], "fossil_Ma": m[2], "crown_Ma": m[3]}
                             for m in sorted(moves, key=lambda m: m[3] - m[2])[:25]],
    }


def leaf_floor(nd: Node) -> float:
    if nd.kind == "graft":
        return nd.fad or 0.0
    v = 0.0
    if nd.fad is not None:
        v = max(v, nd.fad)
    if nd.extinct and nd.lad is not None:
        v = max(v, nd.lad)
    return v


def date_tree(root: Node, log: dict) -> None:
    # floors and the "below" target for interpolation
    below: dict[int, tuple[float, int]] = {}
    floor: dict[int, float] = {}
    for nd in root.postorder():
        if nd.is_leaf:
            f = leaf_floor(nd)
            floor[id(nd)] = f
            below[id(nd)] = (f, 0)
            continue
        f = 0.0
        best = (0.0, 0)
        for c in nd.children:
            cf = floor[id(c)]
            if not c.is_leaf and c.age is not None and c.date_src == D_UPHAM:
                cf = max(cf, c.age)
                cand = (c.age, 1)
            else:
                ba, bs = below[id(c)]
                cand = (ba, bs + 1)
            f = max(f, cf)
            if cand[0] > best[0] or (cand[0] == best[0] and cand[1] > best[1]):
                best = cand
        floor[id(nd)] = f
        below[id(nd)] = best
    # root
    if root.age is None:
        ba, bs = below[id(root)]
        root.age = max(ba * 1.1, ba + 1.0)
    # top-down interpolation for uncalibrated nodes
    for nd in root.preorder():
        if nd is root or nd.is_leaf:
            continue
        if nd.kind in ("group", "bucket") or nd.data.get("total_group_of"):
            nd.age = floor[id(nd)]
            nd.date_src = D_FOSSIL
        elif nd.age is None:
            P = nd.parent.age
            ba, bs = below[id(nd)]
            if P <= ba:
                nd.age = ba + EPS
            else:
                nd.age = P - (P - ba) / (bs + 1)
            nd.date_src = D_INTERP if nd.kind == "tree" else D_FOSSIL
    # bottom-up: parents at least as old as any child's age / first appearance
    raised = 0
    for nd in root.postorder():
        if nd.is_leaf:
            continue
        need = 0.0
        for c in nd.children:
            need = max(need, (c.age + EPS) if not c.is_leaf else floor[id(c)])
        if nd.age < need:
            if nd.date_src == D_UPHAM:
                raised += 1
                nd.data["raised_by_fossil"] = round(need - nd.age, 4)
            nd.age = need
            if nd.date_src == D_UPHAM:
                nd.date_src = D_FOSSIL
    log["dating"]["calibrated_raised_by_fossils"] = raised


# Band ends of extinct leaves (ToLaD#105). A leaf a list of the species alive since 1500 CE marks lost (`lost_src`)
# ends the year its Red List assessment says it was last seen; with no year, at its own last fossil brought forward to
# 1500 CE; with neither, a century ago (lost_end, ToLaD#624). For the rest: the IUCN Red List covers extinctions since 1500 CE: a species it
# (or PHYLACINE, which takes the Red List's EX) calls EX ended after 1500, and with no date of its own it ends a
# century ago; any other extinct species ended before 1500 CE, however young its last fossil (PBDB rounds a
# Holocene last appearance to the present). No extinct leaf reaches the present (T1 = 0).
#
# An extinct Open Tree leaf with no date of its own (ToLaD#279) is dated, in this order: from PBDB by its name or one of
# its Open Tree synonyms (graft_pbdb's match; a PBDB record with no family or order does not block it, context_ok);
# else, if a late-Quaternary list names it, by that list (_late_quaternary: ends at the end of the Pleistocene, or a
# century ago for an extinction since 1500 CE); else from its extinct genus's PBDB range (date_undated);
# else it is a short stub at its parent's split, flagged undated (assign_bands), never drawn alive into the recent.
LAD_RECENT_EX = 0.0001  # Ma
LAD_PLEISTOCENE = 0.0117  # Ma, end of the Pleistocene: a late-Quaternary extinct leaf with no date of its own
EX_WINDOW_MA = year_to_ma(1500)  # 1500 CE, the start of the Red List's EX window


def _recent_ex(nd: Node) -> bool:
    """Extinct since 1500 CE: the Red List's EX (or PHYLACINE's, which takes it), or on MDD's extinct list."""
    return nd.data.get("iucn") == "EX" or bool(nd.data.get("red_list_ex")) or bool(nd.data.get("mdd_ex"))


def _late_quaternary(nd: Node) -> bool:
    """A list of the late Quaternary names it extinct: the Red List (since 1500 CE), PHYLACINE (EP: every species
    alive since the Last Interglacial, ~130 kya, gone before 1500) or Upham's extinct tips (recently extinct)."""
    return _recent_ex(nd) or nd.data.get("iucn") == "EP" or bool(nd.data.get("upham_extinct"))


def _end_floor(nd: Node) -> float:
    return LAD_RECENT_EX if _recent_ex(nd) else EX_WINDOW_MA


def lost_end(nd: Node) -> float:
    """ToLaD#624: the band end of a leaf a list marks lost since 1500 CE (`lost_src`, redlist.mark_lost and
    amniotes._mark_lost), one rule in every tree; which part applied is `lost_end` (the card says it):
    1. `seen`: the year its IUCN Red List assessment says it was last seen (`yearLastSeen`, lastseen.py's one rule), or
       for a bird Cooke et al. 2023 (ToLaD#636),
       found by its name or an alternative name, whatever its last fossil (Steller's sea cow's PBDB Holocene ended it
       5,850 years ago);
    2. `fossil`: no year, but a last appearance of its own (PBDB, an override; not a default, not its genus's range),
       and no list that says it was described from a living bird (`from_live`, IOC's single dagger: people saw it after
       1500, so its last fossil is not its end):
       that last appearance, brought forward to 1500 CE where older (EX_WINDOW_MA), the closest date to its last
       fossil that agrees with a list saying it lived past 1500. PBDB's 0 (a Holocene last appearance rounded to the
       present) is no end: it is 1500 CE too (the Malagasy hippos);
    3. `century`: neither: a century ago (LAD_RECENT_EX, ToLaD#607).
    The table's row, with or without a year, goes to the card too (`last_seen`)."""
    row = lastseen.find([nd.name, *nd.alt])
    if row is not None:
        nd.data["last_seen"] = row
    if row is not None and "year" in row:
        nd.data["lost_end"] = "seen"
        return year_to_ma(row["year"])
    if (nd.lad is not None and not nd.data.get("lad_default") and nd.data.get("date_from") != "PBDB genus"
            and not nd.data.get("from_live")):
        nd.data["lost_end"] = "fossil"
        return min(nd.lad, EX_WINDOW_MA) if nd.lad > 0 else EX_WINDOW_MA
    nd.data["lost_end"] = "century"
    return LAD_RECENT_EX


def _leaf_end(nd: Node, start: float) -> float:
    """An extinct leaf's band end: a lost one's lost_end, whatever its last fossil (Steller's sea cow's PBDB Holocene
    ended it 5,850 years ago; ToLaD#624); any other its last appearance, not after 1500 CE unless the Red List says it
    ended since (_end_floor); never at or before its start."""
    end = lost_end(nd) if nd.data.get("lost_src") else max(nd.lad, _end_floor(nd))
    return min(end, start - EPS)


def _undated(nd: Node) -> bool:
    return (nd.is_leaf and nd.kind == "tree" and nd.extinct and nd.fad is None and nd.lad is None
            and not nd.data.get("empty_higher"))


def date_undated(root: Node, genera: list[dict], mdd_rows: list[dict], log: dict) -> None:
    """An undated extinct Open Tree leaf that MDD lists as extinct (since 1500 CE) is marked so (Lutra nippon, the
    Japanese otter). One no late-Quaternary list names takes its genus's PBDB range, when PBDB has the genus as
    extinct, with a range, and in the leaf's family or order (Proconsul heseloni: Proconsul, 25.2-12.7 Ma). A living
    genus's range runs to the present, which says nothing of when the species ended: such a leaf stays undated."""
    by_name: dict[str, list[dict]] = defaultdict(list)
    for r in genera:
        by_name[norm_name(r["taxon_name"])].append(r)
    mdd_ex = {r["name"] for r in mdd_rows if r["extinct"]}
    c = Counter()
    for nd in root.preorder():
        if not _undated(nd):
            continue
        if nd.name in mdd_ex:
            nd.data["mdd_ex"] = True
        if _late_quaternary(nd):
            c["on a late-Quaternary list"] += 1
            continue
        recs = [r for r in by_name.get(nd.genus() or "", []) if context_ok(nd, r.get("family"), r.get("order"))]
        rng = pbdb_range(recs[0]) if len(recs) == 1 and recs[0].get("is_extant") == "extinct" else None
        if rng is None:
            c["no extinct PBDB genus with a range"] += 1
            continue
        nd.fad, nd.lad = rng
        nd.data["date_from"] = "PBDB genus"
        c["dated from the PBDB genus"] += 1
    log["undated_leaves"] = dict(c)


def _drawn_start(nd: Node) -> float:
    """A leaf's band start once collapse_knuckles has folded its one-child parents into it (it keeps the oldest)."""
    t0, p = nd.t0, nd.parent
    while p is not None and p.parent is not None and len(p.children) == 1:
        t0, p = max(t0, p.t0), p.parent
    return t0


def assign_bands(root: Node, anchors_t0: dict[str, float]) -> None:
    """t0/t1 for every node. Tree children start at the parent's split; fossil
    grafts and created groups start at their first appearance."""
    root.t0 = root.age * 1.02
    for nd in root.preorder():
        for c in nd.children:
            if c.kind == "graft":
                c.t0 = c.fad
            elif c.kind in ("group", "bucket"):
                c.t0 = c.age
            else:
                c.t0 = nd.age
    for nd in root.postorder():
        if nd.is_leaf:
            if nd.kind == "graft":
                nd.t1 = _leaf_end(nd, nd.t0)
            elif nd.extinct:
                if nd.data.get("date_override") and nd.fad is not None and nd.fad < nd.t0:
                    # a literature first appearance (overrides.toml [[date]]) on an Open Tree leaf: its band starts
                    # there, not at its parent's split (H. erectus's at Homo's 3.8 Ma; Sahelanthropus's at 11 Ma),
                    # so its count is not spread over millions of years it is not known from (ToLaD#302)
                    nd.t0 = nd.fad
                start = nd.t0
                if nd.lad is None and (_late_quaternary(nd) or nd.data.get("lost_src")):
                    nd.lad = LAD_RECENT_EX if _recent_ex(nd) or nd.data.get("lost_src") else LAD_PLEISTOCENE
                    nd.data["lad_default"] = True
                elif nd.lad is None:
                    # no date anywhere (date_undated): a stub at the split it is drawn from, flagged, never a band to
                    # the present
                    start = _drawn_start(nd)
                    nd.lad = max(start - MIN_RANGE_MA, EX_WINDOW_MA)
                    nd.data["undated"] = True
                nd.t1 = _leaf_end(nd, start)
            else:
                nd.t1 = 0.0
            if nd.name in anchors_t0:
                nd.t0 = anchors_t0[nd.name]
                nd.date_src = D_ANCHOR
        else:
            nd.t1 = min(c.t1 for c in nd.children)
            if nd.kind in ("group", "bucket"):
                nd.t0 = max(nd.t0, max(c.t0 for c in nd.children))
