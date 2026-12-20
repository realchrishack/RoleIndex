"""Offline location matching and report checks using the bundled city list."""
import argparse
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

import job_scan as j


class NearbyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        network = patch.object(j, "build_opener", side_effect=AssertionError("Unexpected network access"))
        network.start()
        cls.addClassCleanup(network.stop)
        cls.index = j.CityIndex(j._parse(j.BUNDLE.read_bytes()))
        cls.area = j.Area("Cambridge, MA", 10, index=cls.index)

    def test_city_state_lists(self):
        expected = ["Portland, ME", "Cambridge, Massachusetts", "Providence, RI"]
        self.assertEqual(j.split_cities("Portland, ME; Cambridge, Massachusetts; Providence, RI"), expected)
        self.assertEqual(j.split_cities("Portland, ME, Cambridge, Massachusetts, Providence, RI"), expected)
        self.assertEqual(j.parse_city("Cambridge Massachusetts"), ("Cambridge", "MA"))
        exact = j.Area("; ".join(expected))
        self.assertTrue(exact.match("Cambridge, MA"))
        self.assertIsNone(exact.match("Portland, OR"))
        self.assertIsNone(exact.match("Somerville, MA"))

    def test_distance_and_best_site(self):
        self.assertEqual(self.area.match("Cambridge, MA")["miles"], 0)
        self.assertAlmostEqual(self.area.match("Boston, Massachusetts")["miles"], 6.1, delta=0.4)
        best = self.area.match("Boston, MA / Somerville, MA")
        self.assertEqual(best["area_name"], "Somerville, MA")
        self.assertLess(best["miles"], 2)
        self.assertIsNone(self.area.match("Providence, RI"))
        self.assertIsNone(self.area.match("Remote - United States"))

    def test_multiple_origins_and_extra_cities(self):
        area = j.Area("Cambridge, MA; New York, NY", 10,
                      "Portland, ME; Providence, RI; Boston, MA", index=self.index)
        self.assertLess(area.match("Jersey City, NJ")["miles"], 10)
        self.assertIsNotNone(area.match("Boston, MA")["miles"])
        self.assertEqual(sum(name == "Boston, MA" for name, _ in area.places), 1)
        for site in ["Portland, ME", "Providence, Rhode Island"]:
            match = area.match(site)
            self.assertIsNone(match["miles"])
            self.assertIn("added", match["area_note"].lower())
        self.assertIsNone(area.match("Portland, OR"))

    def test_oregon_abbreviation_survives_work_labels(self):
        east = j.Area("Portland, ME", 10, index=self.index)
        west = j.Area("Portland, OR", 10, index=self.index)
        for site in ("Portland, OR (Hybrid)", "Portland OR - On-site", "Portland, or (remote)"):
            with self.subTest(site=site):
                self.assertIsNone(east.match(site))
                self.assertEqual(west.match(site)["miles"], 0)
        both = "Portland, OR or Portland, ME"
        self.assertEqual(east.match(both)["miles"], 0)
        self.assertEqual(west.match(both)["miles"], 0)

    def test_non_us_qualifiers_and_on_site(self):
        for site in ("Cambridge, UK", "Cambridge, England", "Cambridge, ON",
                     "Cambridge, Ontario, Canada", "United Kingdom - Cambridge"):
            with self.subTest(site=site):
                self.assertIsNone(self.area.match(site))
        self.assertEqual(self.area.match("Cambridge, ON / Cambridge, MA")["miles"], 0)
        self.assertIsNotNone(j.Area("Cambridge", index=self.index).match("Cambridge, UK"))
        self.assertIsNotNone(self.area.match("Cambridge - On-site"))

    def test_city_only_rejects_embedded_names_and_works_without_file(self):
        with patch.object(j, "city_index", return_value=self.index) as loader:
            exact = j.Area("York, PA", download=True)
            loader.assert_called_once_with(download=False)
        self.assertIsNone(exact.match("New York"))
        self.assertTrue(exact.match("York, Pennsylvania"))
        fallback = j.Area("York, PA", index=j.CityIndex([]))
        self.assertTrue(fallback.match("York, PA"))

    def test_ambiguous_sites_disclose_uncertainty(self):
        for site in ("Boston", "Cambridge", "Cambridge - On site"):
            match = self.area.match(site)
            self.assertTrue(match["area_note"])
            self.assertIsNone(match["miles"])
            self.assertEqual(j.distance_text(match), "Check location")
        metro = self.area.match("Greater Boston Area")
        self.assertIsNone(metro["miles"])
        self.assertTrue(metro["area_note"])
        data = j.CityIndex([("Anchor", "IA", 41, -94), ("Shared", "IA", 41.01, -94),
                            ("Shared", "IA", 42, -94)], warning="Limited coverage")
        with self.assertRaises(ValueError):
            data.origin("Shared, IA")
        area = j.Area("Anchor, IA", 5, index=data)
        self.assertEqual(area.warning, data.warning)
        match = area.match("Shared, IA")
        self.assertTrue(match["area_note"])
        self.assertIsNone(match["miles"])

    def test_disambiguation_and_limits(self):
        self.assertIn("Portland, OR", self.index.suggest("Portland, OR"))
        with self.assertRaises(ValueError):
            self.index.origin("Portland")
        with self.assertRaises(ValueError):
            self.index.origin("No Such Place, MA")
        for value in (-1, 251, 1.25, True):
            with self.subTest(value=value), self.assertRaises(ValueError):
                j.Area("Cambridge, MA", value, index=self.index)

    def test_screen_report_and_radius_change(self):
        args = argparse.Namespace(role="", location="Cambridge, MA", radius=10, also="",
                                  workplace="", exclude_company="", hours=96, limit=None,
                                  web_only=True, history=None)
        now = datetime.now(timezone.utc)
        row = j.normalize(dict(title="Test", company="Example", url="https://example.invalid/1",
                               location="Boston, MA", posted_at=now.isoformat()), "web", "")
        audit = []
        with patch.object(j, "city_index", return_value=self.index):
            groups, counts = j.screen([row], args, now, audit=audit)
            self.assertEqual(len(groups), 1)
            report = j.report(groups, counts, [], now, args, audit)
            self.assertIn("straight", report.lower())
            self.assertIn("Boston, MA", report)
            self.assertIn(j.distance_text(groups[0][0]), report)
            args.radius = 2
            self.assertIsNone(j.resolve_area(args).match("Boston, MA"))


if __name__ == "__main__":
    unittest.main()
