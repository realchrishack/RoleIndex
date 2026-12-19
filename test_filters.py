"""Offline regressions for employer exclusions, date range and result limits."""
import argparse
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import engine
import job_scan as scan


class Filters(unittest.TestCase):
    def test_suggestions_and_board_employers(self):
        supplied = Path(__file__).with_name("companies.txt").read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(supplied), 500)
        self.assertEqual(len({scan.employer_key(name) for name in supplied}), 500)
        names = engine.company_names()
        self.assertGreaterEqual(len(names), 500)
        self.assertTrue(all(name.strip() for name in names))
        self.assertEqual(len(names), len(set(names)))
        self.assertTrue(set(supplied).issubset(names))
        for board in scan.BOARDS.values():
            self.assertTrue(set(board.values()).issubset(names))

    def test_multiple_exclusions_keep_each_company_intact(self):
        chosen = ["One, Inc.", "Two", "Three, Four LLC"]
        csv_text = '"One, Inc.",Two,"Three, Four LLC"'
        self.assertEqual(scan.excluded_companies(chosen), scan.excluded_companies(csv_text))
        companies = ["One", "TWO INC", "Three, Four", "One Health", "Three", "Four"]
        records = [scan.normalize(dict(company=name, title="Role",
                                       url=f"https://jobs.invalid/{i}"), "web", "")
                   for i, name in enumerate(companies)]
        args = argparse.Namespace(role="", location="", workplace="", hours=24, limit=None,
                                  exclude_company=chosen, history=None)
        groups, _ = scan.screen(records, args, datetime.now(timezone.utc))
        self.assertEqual({group[0]["company"] for group in groups}, {"One Health", "Three", "Four"})

    def test_day_range(self):
        self.assertEqual(engine.days_to_hours("1"), 24)
        self.assertEqual(engine.days_to_hours("90"), 2160)
        for value in ("0", "91", "1.5", "2.0", 1.25, 2.0, "", " "):
            with self.subTest(value=value), self.assertRaises(ValueError):
                engine.days_to_hours(value)

    def test_saved_search_over_500_groups_and_optional_limit(self):
        # A fixed offline snapshot with 503 recent rows and one outside 90 days.
        now = datetime(2025, 1, 15, tzinfo=timezone.utc)
        rows = [dict(company="Test employer", title=f"Role {i}", url=f"https://jobs.invalid/{i}",
                     posted_at=(now - timedelta(days=89 if i < 503 else 91)).isoformat())
                for i in range(504)]
        with TemporaryDirectory() as tmp, patch.object(scan, "fetch", side_effect=AssertionError):
            source = Path(tmp) / "input.json"
            source.write_text(json.dumps(rows), encoding="utf-8")
            for limit, count in ((None, 503), (501, 501)):
                out = Path(tmp) / f"result-{limit}.html"
                cmd = ["--web-only", "--web-json", str(source), "--output", str(out),
                       "--as-of", now.isoformat(), "--days", "90"]
                if limit is not None:
                    cmd.extend(["--limit", str(limit)])
                with self.subTest(limit=limit), redirect_stdout(io.StringIO()) as log:
                    self.assertEqual(scan.main(cmd), 0)
                    self.assertIn(f"{count} groups shown", log.getvalue())
                    page = out.read_text(encoding="utf-8")
                    self.assertIn("Outside date window", page)
                    self.assertIn("https://jobs.invalid/503", page)

    def test_invalid_options_rejected_before_fetch(self):
        with patch.object(scan, "fetch", side_effect=AssertionError):
            for option in (["--limit", "0"], ["--days", "91"], ["--days", "0"], ["--days", "2.5"]):
                with self.subTest(option=option), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as err:
                    scan.main(option)
                self.assertEqual(err.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
