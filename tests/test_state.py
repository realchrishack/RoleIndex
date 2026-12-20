"""Statewide searches use local place names, mocked feeds and in-memory reports."""
import argparse
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import mock_open, patch

import engine
import job_scan as scan


class StateSearch(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        index = scan.CityIndex(scan._parse(scan.BUNDLE.read_bytes()))
        for change in (
            patch.object(scan, "build_opener", side_effect=AssertionError("Unexpected network request")),
            patch.object(scan, "city_index", return_value=index),
        ):
            change.start()
            cls.addClassCleanup(change.stop)
        cls.ma = scan.Area("", state="Massachusetts")

    def test_state_code_name_and_preview(self):
        self.assertEqual(len(engine.STATE_NAMES), 52)
        self.assertIn("District of Columbia", engine.STATE_NAMES)
        self.assertIn("Puerto Rico", engine.STATE_NAMES)
        preview = engine.get_area("", 0, "", state="MA")
        self.assertIn("Massachusetts", preview["label"])
        self.assertEqual(preview["places"], self.ma.places)
        self.assertIn(("Boston, MA", None), self.ma.places)
        self.assertIn(("Pittsfield, MA", None), self.ma.places)
        self.assertTrue(all(name.endswith(", MA") and miles is None
                            for name, miles in self.ma.places))

    def test_whole_state_and_multiple_worksites(self):
        for site in ("MA", "Massachusetts", "Cambridge, MA", "Boston, Massachusetts, USA",
                     "Remote - MA", "Remote (Massachusetts)", "Providence, RI / Pittsfield, MA"):
            with self.subTest(site=site):
                match = self.ma.match(site)
                self.assertIsNotNone(match)
                self.assertTrue(match["area_name"])
                self.assertIsNone(match["miles"])

    def test_city_without_state_is_only_a_lead(self):
        for city in ("Worcester", "Springfield"):
            with self.subTest(city=city):
                lead = self.ma.match(city)
                self.assertIsNotNone(lead)
                self.assertTrue(lead["area_note"])
                self.assertIsNone(lead["miles"])
        for site in ("", "Remote", "Remote - United States", "Springfield, IL",
                     "Cambridge, UK", "Cambridge, ON", "Portland, ME"):
            with self.subTest(site=site):
                self.assertIsNone(self.ma.match(site))

    def test_conflicting_city_names_and_overlapping_states(self):
        for state, site in (("KS", "Kansas City, MO"), ("WA", "Washington, DC"),
                            ("VA", "Charleston, West Virginia"), ("VA", "West Virginia"),
                            ("IN", "Remote in the United States"), ("OR", "Hybrid or remote")):
            with self.subTest(state=state, site=site):
                self.assertIsNone(scan.Area("", state=state).match(site))
        for state, site in (("MO", "Kansas City, MO"), ("DC", "Washington, DC"),
                            ("WV", "Charleston, West Virginia"), ("OR", "Portland, OR"),
                            ("IN", "Indianapolis, IN")):
            with self.subTest(state=state, site=site):
                self.assertIsNotNone(scan.Area("", state=state).match(site))

    def test_place_words_and_connectors_are_not_state_codes(self):
        examples = {
            "La Mesa, CA": {"CA"},
            "Corona de Tucson, AZ": {"AZ"},
            "La Jolla, California": {"CA"},
            "Kings Park West, Virginia": {"VA"},
            "Lake Land'Or, VA": {"VA"},
            "Washington, D.C.": {"DC"},
            "Washington, District of Columbia": {"DC"},
            "Remote (California, Oregon, Washington)": {"CA", "OR", "WA"},
            "Remote In The US": set(),
            "REMOTE IN USA": set(),
            "Remote Or Hybrid": set(),
            "Hybrid Or Remote": set(),
            "IN": {"IN"},
            "OR": {"OR"},
            "Boston, ma": {"MA"},
        }
        for location, expected in examples.items():
            with self.subTest(location=location):
                self.assertEqual(scan.listed_states(location, self.ma.known), expected)

    def test_invalid_request_stops_before_fetch(self):
        with patch.object(scan, "fetch") as fetch:
            for state, miles in (("XX", 0), ("MA", 10)):
                with self.subTest(state=state, miles=miles), self.assertRaises(ValueError):
                    engine.search("", "", miles, "", "", 96, "", state=state)
            fetch.assert_not_called()

    def test_state_change_refreshes_search_area(self):
        args = argparse.Namespace(location="", state="MA", radius=0, also="", web_only=True)
        self.assertIsNotNone(scan.resolve_area(args).match("Cambridge, MA"))
        args.state = "RI"
        area = scan.resolve_area(args)
        self.assertIsNone(area.match("Cambridge, MA"))
        self.assertIsNotNone(area.match("Providence, RI"))

    @staticmethod
    def rows(sites):
        return [scan.normalize(dict(title="Coordinator", company="Test employer", location=site,
                                    url=f"https://jobs.invalid/{i}"), "web", "")
                for i, site in enumerate(sites)]

    def test_offline_command_line(self):
        rows = self.rows(["Providence, RI", "Boston, MA"])
        with patch.object(scan, "read_web", return_value=rows), \
                patch.object(scan, "open", mock_open(), create=True) as output, \
                patch("builtins.print"), patch.object(scan, "fetch") as fetch:
            status = scan.main(["--state", "MA", "--web-only", "--web-json", "listings.json"])
        self.assertEqual(status, 0)
        fetch.assert_not_called()
        report = output().write.call_args.args[0]
        self.assertIn("Massachusetts", report)
        self.assertIn("Outside location filter", report)

    def test_desktop_results_and_report(self):
        sites = ("Boston, MA", "Pittsfield, Massachusetts", "MA", "Providence, RI", "Remote")
        rows = self.rows(sites)
        with patch.object(scan, "BOARDS", {"ashby": {"one": "Test employer"}}), \
                patch.object(scan, "extra_boards", return_value=[]), \
                patch.object(scan, "fetch", return_value=(rows, "")), \
                patch.object(engine, "write_report", return_value="test.html") as save:
            result = engine.search("", "", 0, "", "", 96, "", state="MA")
        self.assertEqual(result["state"], "Massachusetts")
        self.assertIn("Massachusetts", result["criteria"])
        self.assertEqual({row["location"] for row in result["jobs"]}, set(sites[:3]))
        report = save.call_args.args[0]
        self.assertIn("Massachusetts", report)
        self.assertIn("Outside location filter", report)
        self.assertNotIn("straight lines between Census place points", report)
        for row in rows:
            self.assertIn(row["url"], report)


    def remote_batch(self, records, setup="Remote", *, state="MA", city="", limit=None):
        now = datetime.now(timezone.utc)
        rows = []
        for index, record in enumerate(records):
            entry = dict(company="Test employer", title="Coordinator", workplace="Remote",
                         location="United States", url=f"https://jobs.invalid/{index}",
                         posted_at=(now-timedelta(hours=2)).isoformat(),
                         checked=now.isoformat(), verified_match=True)
            entry.update(record)
            rows.append(scan.normalize(entry, "web", ""))
        args = argparse.Namespace(role="", location=city, state=state, radius=0, also="",
                                  workplace=setup, hours=96, exclude_company="", limit=limit, history=None, web_only=True)
        audit = []
        result, counts = scan.screen(rows, args, now, audit=audit)
        content = scan.report(result, counts, [], now, args, audit)
        return [g[0] for g in result], content

    def test_national_labels_need_state_confirmation(self):
        for place in ("US", "United States", "Remote - USA", "U.S. Remote",
                      "Remote (United States)", "Remote in the U.S.", "United States of America"):
            with self.subTest(place=place):
                rows, page = self.remote_batch([dict(location=place)])
                self.assertEqual(len(rows), 1)
                self.assertFalse(rows[0]["verified"])
                self.assertEqual(rows[0]["remote_check"], "Check state")
                self.assertIn('id="eligibility"', page)
                self.assertIn('0 verified matches', page)
                self.assertIn("0 dated state listings", page)
                self.assertIn("remote workers in Massachusetts", page)

    def test_state_remote_does_not_override_other_worksites_or_nonremote(self):
        cases = ("Remote - California", "US Remote (CA only)", "Canada", "Remote",
                 "United States / Canada", "Remote - United Kingdom", "New York, NY",
                 "Any US state except Massachusetts", "US Remote excluding CA, MA",
                 "United States (not MA)", "MA residents are not eligible", "US Remote, no MA")
        for location in cases:
            with self.subTest(location=location):
                rows, _ = self.remote_batch([dict(location=location)])
                self.assertFalse(rows)
        for mode in ("On-site", "Hybrid", ""):
            rows, _ = self.remote_batch([dict(location="United States", workplace=mode)])
            self.assertFalse(rows)
        for mode in ("", "Hybrid", "On-site"):
            rows, _ = self.remote_batch([dict(location="Remote, US")], mode)
            self.assertFalse(rows)
        rows, _ = self.remote_batch([dict(location="Remote, US")], state="", city="Cambridge, MA")
        self.assertFalse(rows)

    def test_residency_restrictions_beyond_excerpt(self):
        prefix = "Assist our customers. " * 22
        for clause in ("Applicants must reside in CA, NY or OR.",
                       "We do not hire candidates based in MA or RI.",
                       "Must be located in New Hampshire.",
                       "Massachusetts residents are not eligible.",
                       "Not available in the following states: MA, NY."):
            rows, _ = self.remote_batch([dict(summary="Assist our customers.", description=prefix + clause)])
            self.assertFalse(rows, clause)
        for clause in ("Candidates must reside in CA or MA.",
                       "We are not hiring in California.",
                       "California salary range starts at a fixed hourly rate."):
            rows, _ = self.remote_batch([dict(description=prefix + clause)])
            self.assertEqual(len(rows), 1, clause)

    def test_state_eligibility_and_missing_date_separate(self):
        rows, page = self.remote_batch([
            dict(title="A", location="Remote - US", posted_at=""),
            dict(title="B", location="Remote - US"),
            dict(title="C", location="Boston, MA"),
            dict(title="D", location="Remote, USA", workplace=""),
            dict(title="E", location="Boston, MA", workplace=""),
            dict(title="F", location="Remote, USA", closed=True),
            dict(title="G", location="Remote, USA", posted_at="2019-05-01T08:00:00Z")])
        self.assertEqual([r["title"] for r in rows], ["C", "B", "D", "E", "A"])
        self.assertTrue(rows[0]["verified"])
        self.assertFalse(any(r["verified"] for r in rows[1:]))
        self.assertIn("1 verified match", page)
        self.assertIn("1 dated state listing", page)
        self.assertIn("3 eligibility checks", page)
        self.assertIn("1 undated lead", page)
        self.assertIn("Check setup", page)
        self.assertIn("Check state", page)

    def test_broad_us_label_preserves_exclusions_across_copies_and_titles(self):
        for title in ("Coordinator (Remote, ME)", "Coordinator - RI only",
                      "Coordinator (Remote except MA)", "Coordinator (Hybrid)"):
            rows, _ = self.remote_batch([dict(title=title)])
            self.assertFalse(rows, title)
        shared = "https://jobs.invalid/shared"
        for other in (dict(url=shared, location="Portland, ME"),
                      dict(url=shared, description="We cannot hire in MA.")):
            rows, _ = self.remote_batch([dict(url=shared), other])
            self.assertFalse(rows)

    def test_state_named_dated_roles_take_priority_over_broad_leads(self):
        rows, page = self.remote_batch([dict(title="A", location="Remote - United States"),
                                        dict(title="Z", location="Remote, MA")], limit=1)
        self.assertEqual([row["title"] for row in rows], ["Z"])
        self.assertNotIn('id="eligibility"', page)

    def test_explicit_invitation_despite_another_primary_state_is_a_lead(self):
        for invitation in (
            "We are open to considering candidates close to any of our US locations in Pennsylvania, Massachusetts, Oregon or California.",
            "We welcome applicants based in MA or RI.",
            "Candidates may reside in Massachusetts, New York, or Maine.",
        ):
            record = dict(location="Remote Employee US, NH, US",
                          description="This is a remote position, with travel as necessary. " + invitation)
            rows, page = self.remote_batch([record])
            self.assertEqual(len(rows), 1, invitation)
            self.assertEqual(rows[0]["remote_check"], "Check state")
            self.assertFalse(rows[0]["verified"])
            self.assertIn("0 verified matches", page)
            self.assertIn("invites candidates in Massachusetts", page)
            self.assertIn("Remote Employee US, NH, US", page)
            self.assertIn("1 eligibility check", page)
            self.assertFalse(self.remote_batch([record], state="MD")[0])
            self.assertFalse(self.remote_batch([record], setup="")[0])

    def test_pay_territory_office_and_restrictions_never_expand_state(self):
        location = "Remote Employee US, NH, US"
        for description in (
            "The compensation range for Massachusetts applicants is available on request.",
            "The territory includes Massachusetts and New Hampshire.",
            "We have US locations in Massachusetts and New Hampshire.",
            "We are not open to considering candidates in Massachusetts.",
            "We are open to considering candidates in New Hampshire for a Massachusetts territory.",
            "We welcome applicants in Massachusetts. We cannot hire in MA.",
            "Candidates may live in Massachusetts. You must reside in New Hampshire.",
        ):
            self.assertFalse(self.remote_batch([dict(location=location, description=description)])[0], description)
        invitation = "We welcome candidates in MA or RI."
        for extra in (dict(location="Remote NH only"), dict(location=location, workplace="Hybrid"),
                      dict(location=location, title="Coordinator (Remote, NH only)")):
            self.assertFalse(self.remote_batch([dict(description=invitation, **extra)])[0])

    def test_remote_site_invitation_with_airport_alternative(self):
        description = ("Location: This is a remote position, with travel as necessary. "
                       "We are open to considering candidates close to any of our US locations in "
                       "Massachusetts, Pennsylvania, Minnesota, Texas, Arizona, Oregon or California "
                       "as well as locations near major airports such as the Northeast, Southeast, "
                       "Midwest and Pacific Coast.")
        item = dict(location="Remote Employee US, NH, US", workplace="", description=description)
        rows, page = self.remote_batch([item], state="TX")
        self.assertEqual([r.get("remote_check") for r in rows], ["Check state"])
        self.assertIn("invites candidates in Texas", page)
        self.assertIn("travel", page)
        self.assertFalse(self.remote_batch([item], state="WA")[0])
        self.assertFalse(self.remote_batch([dict(item, summary="Texas residents are not eligible.")],
                                           state="TX")[0])

    def test_nonremote_conflicts_and_negative_residence_rules(self):
        for change in (dict(title="Coordinator (On-site)"), dict(title="Coordinator - Remote, ME only"),
                       dict(title="Coordinator (Remote except MA)"), dict(description="This is a hybrid role."),
                       dict(description="The position is onsite."), dict(description="Remote work is not permitted."),
                       dict(description="Applicants residing in MA will not be considered."),
                       dict(description="We only accept applicants residing in RI."),
                       dict(description="We are <b>not currently</b> accepting applicants from MA.")):
            for location in ("United States", "Boston, MA"):
                with self.subTest(location=location, change=change):
                    self.assertFalse(self.remote_batch([dict(change, location=location)])[0])
        shared = "https://jobs.invalid/conflict"
        self.assertFalse(self.remote_batch([dict(url=shared), dict(url=shared, workplace="Hybrid")])[0])

    def test_outside_restriction_is_an_inclusion(self):
        for text in ("We cannot hire outside of Massachusetts.", "We are not hiring outside MA.",
                     "We can only hire candidates in MA.", "Candidates may only reside in MA."):
            with self.subTest(text=text):
                item = dict(description=text)
                self.assertEqual(len(self.remote_batch([item], state="MA")[0]), 1)
                self.assertFalse(self.remote_batch([item], state="RI")[0])

    def test_national_unknown_needs_remote_evidence(self):
        for change in (dict(title="Coordinator (US Remote)"), dict(description="This is a remote position.")):
            rows, _ = self.remote_batch([dict(change, workplace="")])
            self.assertEqual([r.get("remote_check") for r in rows], ["Check state"])
        self.assertFalse(self.remote_batch([dict(workplace="", description="Support remote users.")])[0])
        self.assertTrue(self.remote_batch([dict(title="Coordinator (Remote except CA)")])[0])

    def test_ats_unknown_setup_labeled_remote_is_only_a_lead(self):
        raw = dict(title="Coordinator", location={"name": "Remote, US"},
                   absolute_url="https://jobs.invalid/check", content="<p>Serve customers.</p>",
                   first_published=datetime.now(timezone.utc).isoformat())
        for field, count in (("Serve customers.", 1), ("Not hiring in Massachusetts.", 0)):
            raw["content"] = "&lt;p&gt;" + field + "&lt;/p&gt;"
            item = scan.normalize(raw, "greenhouse", "Test employer")
            with patch.object(scan, "BOARDS", {"greenhouse": {"one": "Test employer"}}), \
                    patch.object(scan, "extra_boards", return_value=[]), \
                    patch.object(scan, "fetch", return_value=([item], "")), \
                    patch.object(engine, "write_report", return_value="test.html") as save:
                result = engine.search("", "", 0, "", "Remote", 96, "", state="MA")
            self.assertEqual(len(result["jobs"]), count)
            if count:
                self.assertEqual(result["jobs"][0]["remote_check"], "Check state")
                self.assertEqual(result["jobs"][0]["workplace"], "Unknown")
                self.assertIn("1 eligibility check", save.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
