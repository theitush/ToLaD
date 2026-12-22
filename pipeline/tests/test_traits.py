"""Body mass and generation length for the birds and reptiles (ToLaD#630, tolad_pipeline/traits.py, rlgen.py): the one
rule that reads the Red List's GenerationLength, the name join, births from a leaf's own generation length, and the
amniote build's output (data/amniotes, `make build-amniotes`)."""

import json
import math
import unittest
from collections import Counter
from pathlib import Path

from tolad_pipeline import amniotes, dated, rlgen, traits
from tolad_pipeline.tree import Node

from .test_amniotes import AMN, clade, leaf, read_tld


class Rule(unittest.TestCase):
    def test_generation_field(self):
        # "N" is N, "A-B" the middle, "A-B,C" the assessors' C; words after the figure stay in the field
        for field, g in [("37", 37.0), ("10-15", 12.5), ("13-20,15", 15.0), ("2.9", 2.9), ("36-47,40", 40.0),
                         ("42years(byanalogywithA.radiata)", 42.0), ("5-8,6", 6.0)]:
            self.assertEqual(rlgen.years(field), (g, None), field)

    def test_range_from_zero_held(self):
        g, why = rlgen.years("0-1,.5")
        self.assertIsNone(g)
        self.assertIn("range from 0", why)
        self.assertEqual(rlgen.years("no data")[0], None)

    def test_table(self):
        t = rlgen.load()
        self.assertEqual(len(t), 406)
        self.assertNotIn("Daboia russelii", t)
        self.assertEqual(t["Emydoidea blandingii"]["years"], 40.0)
        self.assertTrue(all(r["url"].startswith("https://www.iucnredlist.org/species/") for r in t.values()))

    def test_match(self):
        class Lists:  # (amniotes.Lists' two indexes: name -> uids, uid -> list names)
            uids = {"Old name": {7}, "Two": {8, 9}}
            name_of_uid = {7: {"New name"}, 8: {"A b"}, 9: {"C d"}}
        ours = {"A b": {}, "C d": {}, "New name": {}, "Lumped": {}}
        table = {"A b": {"g": 1.0, "avibase": "x"}, "Old name": {"g": 2.0, "avibase": "y"},
                 "Gone": {"g": 3.0, "avibase": "z"}, "Two": {"g": 4.0, "avibase": ""}}
        out, log = traits.match(table, ours, Lists, {"z": "Lumped"})
        self.assertEqual({k: v["g"] for k, v in out.items()}, {"A b": 1.0, "New name": 2.0, "Lumped": 3.0})
        self.assertEqual(log["by"], {"name": 1, "Avibase id": 1, "Open Tree synonym": 1, "two or more of ours": 1})

    def test_bird_joins(self):
        # by name, by BirdLife concept, then the species BirdLife held it in: AvesData's "child_of", else AVONET's
        class Lists:
            uids, name_of_uid = {}, {}
        def b(birdlife, kind):
            return {"birdlife": birdlife, "birdlife_match": kind}
        ours = {"A a": b("A a", "concepts_match"), "New b": b("Old b", "concepts_match"), "C part": b("C c", "child_of"),
                "D part": b("NA", "NA"), "E e": b("E e", "concepts_match"), "F f": b("NA", "NA"), "G g": b("NA", "NA")}
        table = {n: {"years": y, "how": traits.GEN_BIRD, "field": n, "birdlife": n}
                 for n, y in [("A a", 1.5), ("Old b", 2.0), ("C c", 3.0), ("D d", 4.0), ("E old", 5.0), ("F one", 6.0),
                              ("F two", 7.0)]}
        older = {"D part": {"D d": "1BL to many eBird"}, "E e": {"E old": "1BL to 1eBird"},
                 "F f": {"F one": "Many BL to 1eBird", "F two": "Many BL to 1eBird"}}
        out, log = traits.gen_birds(table, ours, Lists, older)
        own, split = traits.GEN_BIRD, traits.GEN_BIRD_SPLIT
        self.assertEqual({k: (v["years"], v["how"]) for k, v in out.items()},
                         {"A a": (1.5, own), "New b": (2.0, own), "C part": (3.0, split), "D part": (4.0, split),
                          "E e": (5.0, own)})
        self.assertEqual(log["without"], ["F f", "G g"])

    def test_lump_takes_its_parts_when_they_agree(self):
        # globe.gard_parts over Red List names: "Pa qua" and "Pa ros" are subspecies of our "Pa niger" (nigra/niger: a
        # gender ending); they agree, so ours takes 60; "Xa yon" and "Xa zed", parts of "Xa wex", disagree: none
        names = {"Pa qua": {"Pa nigra qua"}, "Pa ros": {"Pa nigra ros"}, "Xa yon": {"Xa wex yon"},
                 "Xa zed": {"Xa wex zed"}}
        red = {"Pa qua": 60.0, "Pa ros": 60.0, "Xa yon": 5.0, "Xa zed": 9.0}
        old = rlgen.load
        rlgen.load = lambda: {n: {"species": n, "years": y, "field": f"{y:g}"} for n, y in red.items()}
        try:
            out, log = traits.gen_redlist({}, {"Pa niger", "Xa wex"}, lambda b: {n: names.get(n, set()) for n in b})
        finally:
            rlgen.load = old
        self.assertEqual((out["Pa niger"]["years"], out["Pa niger"]["how"]), (60.0, traits.GEN_LUMP))
        self.assertNotIn("Xa wex", out)
        self.assertEqual(log["lumped"], {"Pa niger": ["Pa qua", "Pa ros"]})
        self.assertEqual(set(log["lumped_parts_disagree"]), {"Xa wex"})

    def test_births_follow_the_generation(self):
        # a reptile with its own generation length G: births = alive / (G/2); one without: the assumed 7 years
        rows = clade("Testudines", leaf("A a", group="Testudines", list="rdb"), leaf("B b", group="Testudines", list="rdb"))
        for n in rows.children:
            n.t0, n.t1 = 1.0, 0.0
        log = {}
        traits.apply(rows, {"A a": {"g": 2000.0, "how": traits.REPT_HOW}},
                     {"A a": {"years": 35.0, "field": "30-40", "assessed": 2020}}, log)
        amniotes.count_leaves(rows, {}, (11.0, "T t"), log)
        a, b = (n.data for n in rows.children)
        self.assertAlmostEqual(a["pieces"][0][2], 11.0 / 17.5)
        self.assertAlmostEqual(b["pieces"][0][2], 11.0 / (amniotes.ASSUMED_GEN_YR / 2))
        self.assertIn("Red List", a["meth"][1])
        self.assertIn("assumed", b["meth"][1])
        self.assertEqual(dated.gen_entry(rows.children[0]), [35.0, dated.GEN_HOW.index(traits.GEN_REDLIST)])
        self.assertIsNone(dated.gen_entry(rows.children[1]))  # (the page's own fallback, "assumed")
        self.assertEqual(dated.mass_entry(rows.children[0]), [2000.0, dated.MASS_HOW.index("ReptTraits maximum")])
        self.assertEqual(log["coverage"]["turtles"]["generation: assumed"], 1)


@unittest.skipUnless((AMN / "stats.json").exists(), "no amniote build (make build-amniotes)")
class Output(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.t = json.loads((AMN / "stats.json").read_text())["amniotes"]["traits"]
        sk = read_tld(AMN / "skeleton.tld")
        dsk = json.loads((AMN / "dated" / "skeleton.json").read_text())
        cls.mass_how, cls.gen_how = dsk["mass_how"], dsk["gen_how"]
        cls.by = {}  # species name -> (mass [g, how], gen [years, how] or None)
        for t in sk["META"]["tiles"]:
            f = read_tld(AMN / t["file"])
            side = json.loads((AMN / "dated" / (Path(t["file"]).stem + ".json")).read_text())
            for i in range(f["n"]):
                m, g = side.get("mass", {}).get(str(i)), side.get("gen", {}).get(str(i))
                if m or g:
                    cls.by[f["NAME"][i].split("|")[0]] = (m, g)

    def test_coverage(self):
        c = self.t["coverage"]
        self.assertEqual(c["birds"]["species"], 11167)
        birds_mass = sum(v for k, v in c["birds"].items() if k.startswith("mass: AVONET"))
        self.assertGreater(birds_mass / 11167, 0.9)
        own, split = (c["birds"]["generation: " + h] for h in (traits.GEN_BIRD, traits.GEN_BIRD_SPLIT))  # (ToLaD#644)
        self.assertEqual(own + split + c["birds"]["generation: assumed"], 11167)
        self.assertGreater((own + split) / 11167, 0.97)
        self.assertGreater(own / 11167, 0.95)
        for g, n in [("lizards", 0.75), ("snakes", 0.75), ("turtles", 0.8)]:
            self.assertGreater(c[g]["mass: ReptTraits maximum"] / c[g]["species"], n, g)
        self.assertEqual(sum(c[g].get("generation: IUCN Red List assessment", 0) for g in c),
                         self.t["redlist_generation"]["joined"])
        self.assertEqual(sum(c[g].get("generation: " + traits.GEN_LUMP, 0) for g in c),
                         len(self.t["redlist_generation"]["lumped"]))

    def test_cards(self):
        def kg(sp):
            m = self.by[sp][0]
            return m[0] / 1000, self.mass_how[m[1]]
        self.assertEqual(kg("Passer domesticus")[1], "AVONET")
        self.assertTrue(0.02 < kg("Passer domesticus")[0] < 0.04)
        self.assertTrue(80 < kg("Struthio camelus")[0] < 160)
        self.assertEqual(kg("Varanus komodoensis")[1], "ReptTraits maximum")
        self.assertTrue(50 < kg("Varanus komodoensis")[0] < 200)
        g = self.by["Crocodylus niloticus"][1]
        self.assertEqual((g[0], self.gen_how[g[1]]), (25.0, traits.GEN_REDLIST))
        for sp, lo, hi in [("Passer domesticus", 2, 5), ("Struthio camelus", 12, 17), ("Diomedea exulans", 18, 28),
                           ("Strigops habroptilus", 20, 28)]:
            g = self.by[sp][1]
            self.assertEqual(self.gen_how[g[1]], traits.GEN_BIRD, sp)
            self.assertTrue(lo < g[0] < hi, (sp, g))

    def test_held_masses(self):
        # a ReptTraits value its own row contradicts: logged with why, no mass on the card
        held = self.t["repttraits"]["held"]
        self.assertEqual(set(held), set(traits.REPT_HELD))
        for sp in held:
            self.assertIsNone((self.by.get(sp) or (None, None))[0], sp)
            self.assertTrue(held[sp]["g"] > 0 and held[sp]["why"], sp)

    def test_lumped_generation(self):
        # ToLaD#606's lump rule over the Red List's names: our one Galapagos tortoise is the Red List's twelve, all 60
        rg = self.t["redlist_generation"]
        self.assertGreaterEqual(len(rg["lumped"].get("Chelonoidis niger", [])), 10)
        g = self.by["Chelonoidis niger"][1]
        self.assertEqual((g[0], self.gen_how[g[1]]), (60.0, traits.GEN_LUMP))
        # (Chelonoidis donfaustoi, described in 2015, has no synonym that makes it a part: it stays unmatched)

    def test_no_unit_slips_in_birds(self):
        # every bird between a bee hummingbird and an ostrich: AVONET's masses are grams
        for sp, (m, _) in self.by.items():
            if m and self.mass_how[m[1]].startswith("AVONET"):
                self.assertTrue(1.5 <= m[0] <= 150_000, sp)

    def test_bird_generations_in_the_papers_range(self):
        # Bird et al. 2020's abstract: 1.42 to 27.87 years, median 2.99
        gs = sorted(g[0] for _, g in self.by.values() if g and self.gen_how[g[1]].startswith("Bird et al. 2020"))
        self.assertTrue(1.42 <= gs[0] and gs[-1] <= 27.88, (gs[0], gs[-1]))
        self.assertAlmostEqual(gs[len(gs) // 2], 2.99, delta=0.05)

    def test_generation_how_counts(self):
        hows = Counter(self.gen_how[g[1]] for _, g in self.by.values() if g)
        self.assertEqual(hows[traits.GEN_REDLIST], self.t["redlist_generation"]["joined"])
        self.assertTrue(all(math.isfinite(g[0]) and g[0] > 0 for _, g in self.by.values() if g))


if __name__ == "__main__":
    unittest.main()
