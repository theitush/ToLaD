"""When a species lost since 1500 CE was last seen (ToLaD#624): the rule that reads the Red List's yearLastSeen, and the
band end it gives a lost leaf in every tree (merge.lost_end: last seen, else its own last fossil brought forward
to 1500 CE, else a century ago). Unit tests; the committed table is read as it is."""

from __future__ import annotations

import unittest

from tolad_pipeline import lastseen as L
from tolad_pipeline.anchors import year_to_ma
from tolad_pipeline.merge import EX_WINDOW_MA, LAD_RECENT_EX, assign_bands
from tolad_pipeline.tree import Node


class Rule(unittest.TestCase):
    """The latest year the field's first date allows (lastseen.py's docstring), on the fields the downloads hold."""

    def test_years_and_ranges(self):
        for field, y in [("1768", 1768), ("1933 (confirmed)", 1933), ("27 August 2009", 2009), ("July 1878", 1878),
                         ("ca 1850", 1850), ("around 1700", 1700), ("unknown, possibly c. 1960", 1960),
                         ("extinction estimated in year 1525", 1525), ("1799-1800", 1800), ("1464–1636", 1636),
                         ("last absolute confirmed date is 1969/70", 1970), ("presumably 1886-1888", 1888)]:
            self.assertEqual(L.year(field), y, field)

    def test_the_first_date_is_the_confirmed_one(self):
        self.assertEqual(L.year("1935 (confirmed); 1975 (unconfirmed)"), 1935)
        self.assertEqual(L.year("1874 (with certainty); observations from the 1890s"), 1874)
        self.assertEqual(L.year("last captive 1938; last wild animal known in 1932"), 1938)

    def test_decades_and_centuries_end_at_their_last_year(self):
        for field, y in [("1930s", 1939), ("early 1950s (confirmed)", 1953), ("19th Century", 1899),
                         ("late nineteenth century", 1899), ("early 18th century", 1733), ("mid-19th Century", 1866),
                         ("17th Century", 1699), ("Unknown: possibly 1950s or 1970.", 1959)]:
            self.assertEqual(L.year(field), y, field)

    def test_bounds(self):
        self.assertEqual(L.year("before 1874"), 1874)
        self.assertEqual(L.year("pre 1658"), 1658)
        self.assertIsNone(L.year("post-1500"))  # a lower bound only
        self.assertIsNone(L.year("post-1550"))

    def test_no_date(self):
        for field in ["known only from recent fossil deposits", "uncertain", "Quaternary", "N/A", "unknown",
                      "There is no record of it ever having been seen.", "presumably following European arrival"]:
            self.assertIsNone(L.year(field), field)


class Table(unittest.TestCase):
    def test_found_by_name_and_red_list_synonym(self):
        self.assertEqual(L.find(["Thylacinus cynocephalus"])["year"], 1933)
        self.assertEqual(L.find(["Hydrodamalis gigas"])["year"], 1768)
        self.assertEqual(L.find(["Neovison macrodon"])["species"], "Neogale macrodon")  # the Red List's synonym
        self.assertEqual(L.find(["Raphus cucullatus"])["year"], 1662)  # Cooke et al. 2023 (ToLaD#636)
        self.assertIsNone(L.find(["Aus bus"]))


class LostEnds(unittest.TestCase):
    """A leaf a list marks lost ends when it was last seen; else at its own last fossil brought forward to 1500 CE; else
    a century ago."""

    def band(self, name, **kw):
        root = Node("Mammalia", age=10.0)
        root.add(Node("Sister alive"))
        x = Node(name, **kw)
        root.add(x)
        assign_bands(root, {})
        return x

    def test_last_seen_beats_the_last_fossil(self):
        # PBDB's Holocene last appearance would end Steller's sea cow 5,850 years ago (ToLaD#624)
        x = self.band("Hydrodamalis gigas", kind="graft", extinct=True, fad=2.6, lad=0.00585, data={"lost_src": [1]})
        self.assertAlmostEqual(x.t1, year_to_ma(1768))
        self.assertEqual(x.data["last_seen"]["field"], "1768")
        x = self.band("Thylacinus cynocephalus", extinct=True, lad=0.00585, data={"lost_src": [1, 2]})
        self.assertAlmostEqual(x.t1, year_to_ma(1933))

    def test_no_year_own_fossil_brought_forward_to_1500(self):
        # rule 2: no year on the Red List ("known only from recent fossil deposits"), a PBDB last appearance of its own
        x = self.band("Geocapromys columbianus", kind="graft", extinct=True, fad=0.8, lad=0.064491,
                      data={"lost_src": [1]})
        self.assertAlmostEqual(x.t1, EX_WINDOW_MA)
        self.assertEqual(x.data["lost_end"], "fossil")
        x = self.band("Hippopotamus lemerlei", kind="graft", extinct=True, fad=0.1, lad=0.0, data={"lost_src": [1]})
        self.assertAlmostEqual(x.t1, EX_WINDOW_MA)  # "uncertain"; PBDB's 0 (rounded to the present) is no end
        self.assertEqual(x.data["last_seen"]["field"], "uncertain")
        x = self.band("Gonus recens", extinct=True, lad=0.0003, data={"lost_src": [3]})
        self.assertAlmostEqual(x.t1, 0.0003)  # a last fossil after 1500 is its end

    def test_no_year_no_own_date_ends_a_century_ago(self):
        x = self.band("Lutra nippon", extinct=True, data={"lost_src": [3]})  # no Red List field, no date
        self.assertAlmostEqual(x.t1, LAD_RECENT_EX)
        self.assertEqual(x.data["lost_end"], "century")
        self.assertNotIn("last_seen", x.data)
        x = self.band("Gonus avis", extinct=True, lad=LAD_RECENT_EX, data={"lost_src": [0], "lad_default": True})
        self.assertAlmostEqual(x.t1, LAD_RECENT_EX)  # a bird PBDB lacks keeps the list's end
        x = self.band("Gonus generis", extinct=True, fad=3.0, lad=1.0, data={"lost_src": [3], "date_from": "PBDB genus"})
        self.assertAlmostEqual(x.t1, LAD_RECENT_EX)  # its genus's range is not a date of its own

    def test_birds(self):
        # ToLaD#636: Cooke et al.'s year first (PBDB's Pleistocene date of a bird seen in 1940 pulls nothing), by another
        # checklist's name too; with none, the fossil at 1500; but a bird described from a living one, a century ago
        x = self.band("Akialoa obscura", extinct=True, fad=2.58, lad=0.29585, data={"lost_src": [0]})
        self.assertAlmostEqual(x.t1, year_to_ma(1940))
        x = self.band("Ninox albifacies", extinct=True, lad=0.00585, data={"lost_src": [0], "from_live": True})
        self.assertEqual(x.data["last_seen"]["species"], "Sceloglaux albifacies")
        x = self.band("Nycticorax olsoni", extinct=True, lad=0.0, data={"lost_src": [0]})
        self.assertAlmostEqual(x.t1, EX_WINDOW_MA)
        self.assertEqual(x.data["lost_end"], "fossil")
        x = self.band("Psittacara maugei", extinct=True, lad=0.00585, data={"lost_src": [0], "from_live": True})
        self.assertAlmostEqual(x.t1, LAD_RECENT_EX)
        self.assertEqual(x.data["lost_end"], "century")

    def test_bird_field(self):
        def f(lo, hi, last):
            return L.bird_field({"ext_date_min": lo, "ext_date_max": hi, "year_last_recorded": last})
        self.assertEqual(f("1662", "1662", "NA"), ("1662", 1662))
        self.assertEqual(f("1726", "1761", "NA"), ("1726-1761", 1761))
        self.assertEqual(f("NA", "NA", "1913"), ("1913", 1913))
        self.assertIsNone(f("NA", "NA", "NA"))

    def test_crosswalk(self):
        head = ["seq", "IOC", "Rank", "Notes", "AviList", "Group Clements", "Clements", "Family IOC 15.2"]
        rows = [head, [1, "Aus bus", "species", "x y", "Aus bus", "g", "Cus bus", "Fam"],
                [2, "Dus eus", "species", None, "Dus eus", None, "Fus eus", "Fam"],
                [3, "Gus eus", "species", None, "Gus eus", None, "Fus eus", "Fam"]]
        xw = L.crosswalk(rows)
        self.assertEqual(xw["Cus bus"], {"Aus bus", "Cus bus"})
        self.assertNotIn("Fus eus", xw)  # two species' name is neither's

    def test_not_lost_keeps_its_fossil(self):
        x = self.band("Hydrodamalis gigas", kind="graft", extinct=True, fad=2.6, lad=0.00585)
        self.assertAlmostEqual(x.t1, 0.00585)
        x = self.band("Gonus specius", kind="graft", extinct=True, fad=0.03, lad=0.0)
        self.assertAlmostEqual(x.t1, EX_WINDOW_MA)


if __name__ == "__main__":
    unittest.main()
