"""Offline checks of the desktop search and report handoff."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import engine


def listing(number, **changes):
    # Test-only input. The desktop scanner reads job records from employer feeds.
    raw = dict(company="Board One", title="Project Coordinator", location="Towson, MD",
               workplace="Hybrid", posted_at=datetime.now(timezone.utc).isoformat(),
               url=f"https://jobs.invalid/{number}", apply_url=f"https://apply.invalid/{number}")
    raw.update(changes)
    return engine.scan.normalize(raw, "web", "")


class DesktopSearch(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name).resolve()
        self.progress = []
        boards = {"ashby": {"one": "Board One"}, "greenhouse": {"two": "Board Two"}}
        self.patched(engine, "ROOT", self.folder)
        self.patched(Path, "home", return_value=self.folder)
        self.patched(engine.scan, "BOARDS", boards)
        self.fetch = self.patched(engine.scan, "fetch", return_value=([], ""))
        browser = patch("webbrowser.open")
        self.addCleanup(browser.stop)
        self.browser = browser.start()
        self.addCleanup(self.browser.assert_not_called)

    def patched(self, obj, name, *args, **kwargs):
        change = patch.object(obj, name, *args, **kwargs)
        self.addCleanup(change.stop)
        return change.start()

    def search(self, rows=(), **changes):
        if rows:
            self.fetch.side_effect = lambda board: (rows if board[1] == "one" else [], "")
        settings = dict(role="coordinator", place="Baltimore, MD", miles=10, extras="",
                        workplace="Hybrid", hours=96, exclude="Board Three",
                        progress=self.progress.append)
        settings.update(changes)
        return engine.search(**settings)

    def test_area_preview_and_results_use_the_same_distance(self):
        city = engine.get_area("Baltimore, MD", 0)
        self.assertEqual([place for place, _ in city["places"]], ["Baltimore, MD"])
        preview = dict(engine.get_area("Baltimore, MD", 10)["places"])
        self.assertLess(preview["Towson, MD"], 10)
        rows = [listing(1), listing(2, location="Annapolis, MD")]
        self.assertEqual(self.search(rows, miles=0)["jobs"], [])
        jobs = self.search(rows)["jobs"]
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0]["miles"], preview["Towson, MD"])
        self.assertEqual(len(self.search(rows, extras="Annapolis, MD")["jobs"]), 2)

    def test_one_group_all_links_and_filter_reasons(self):
        old = (datetime.now(timezone.utc) - timedelta(days=10)).isoformat()
        rows = [listing(1), listing(2), listing(3, workplace="Remote"),
                listing(4, title="Photographer"), listing(5, company="Board Three"),
                listing(6, posted_at=old), listing(7, closed=True)]
        result = self.search(rows)
        self.assertEqual((result["records"], result["sources"], result["failed"]), (7, 2, 0))
        self.assertEqual(len(result["jobs"]), 1)
        job = result["jobs"][0]
        self.assertTrue(job["recent"])
        self.assertEqual(job["workplace"], "Hybrid")
        self.assertEqual(job["apply_url"], job["url"].replace("jobs.", "apply."))
        self.assertIn("2 listing links", job["reason"])
        report = Path(result["report"])
        self.assertEqual(report.parent, self.folder / "Reports")
        self.assertEqual(engine.saved_reports(), report.parent)
        self.assertIn("10 mi", result["criteria"])
        page = report.read_text(encoding="utf-8")
        for row in rows:
            self.assertIn(row["url"], page)
        for value in ("Outside work setup", "Outside title filter", "Outside date window",
                      "Excluded by search or review", "Closed", "Source coverage", "10 mi",
                      job["apply_url"]):
            self.assertIn(value, page)
        self.assertIn("Checked 2 of 2 employer boards", self.progress)

    def test_first_row_does_not_borrow_another_application(self):
        with_link = listing(1, posted_at="")
        primary = listing(2, apply_url="")
        job = self.search([with_link, primary])["jobs"][0]
        self.assertEqual(job["url"], primary["url"])
        self.assertEqual(job["apply_url"], "")

    def test_separate_employer_page_is_not_a_direct_form(self):
        job = self.search([listing(1, apply_url="", official="https://employer.invalid/jobs")])["jobs"][0]
        self.assertEqual(job["apply_url"], "")

    def test_held_conflicting_and_unsafe_links(self):
        for change in ({"hold": True}, {"date_conflict": True},
                       {"apply_url": "http://apply.invalid/plain"},
                       {"apply_url": "https://jobs.invalid/1"}):
            with self.subTest(change=change):
                job = self.search([listing(1, **change)])["jobs"][0]
                self.assertEqual(job["apply_url"], "")
                self.assertEqual(job["url"], "" if change.get("hold") else "https://jobs.invalid/1")

    def test_any_date_and_uncertain_work_setup(self):
        old = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
        jobs = self.search([listing(1, posted_at=old, workplace="")], hours=None)["jobs"]
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0]["workplace"], "Unknown")
        self.assertIn("Check whether", jobs[0]["reason"])

    def test_partial_failure_empty_results_and_all_boards_unreachable(self):
        self.fetch.side_effect = lambda board: ([], "timeout" if board[1] == "two" else "")
        partial = self.search()
        self.assertEqual(partial["jobs"], [])
        self.assertIn("1 of 2", partial["warning"])
        self.assertIn("timeout", partial["warning"])
        page = Path(partial["report"]).read_text(encoding="utf-8")
        self.assertIn("Read 1 of 2 employer feeds.", page)
        self.assertIn("timeout", page)
        self.assertIn(">Unavailable<", page)
        self.fetch.side_effect = OSError("Unavailable")
        with self.assertRaisesRegex(OSError, "No employer boards responded"):
            self.search()
        self.assertEqual(list((self.folder / "Reports").glob("*.html")), [Path(partial["report"])])

    def test_reject_invalid_input_before_contacting_boards(self):
        for change in ({"hours": 0}, {"miles": -1}, {"workplace": "impossible"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.search(**change)
        self.fetch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
