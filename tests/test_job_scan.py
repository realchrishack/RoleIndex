"""Offline checks using isolated field values. The scanner has no demo listings."""
import argparse
import contextlib
import io
import json
import tempfile
from pathlib import Path
from unittest.mock import patch
import job_scan as scan
import unittest
from datetime import datetime, timedelta, timezone
from job_scan import summarize_outcomes, extra_boards


class RemotiveTests(unittest.TestCase):
    item = dict(company_name="Example", title="Analyst", candidate_required_location="USA",
                publication_date="2025-01-02T03:04:05", verified_match=True,
                url="https://remotive.com/remote-jobs/data/analyst-123")

    def test_default_remote_only(self):
        self.assertIn(scan.REMOTIVE, scan.search_boards("Remote"))
        for mode in ("", "On-site", "Hybrid", "Remote, Hybrid"):
            self.assertNotIn(scan.REMOTIVE, scan.search_boards(mode))
        custom = [("ashby", "example")]
        self.assertEqual(scan.search_boards("Remote", custom), custom)
        self.assertIn(scan.REMOTIVE, scan.search_boards("Remote", added=custom))

    def test_public_cache_and_no_query(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(Path, "home", return_value=Path(folder)), \
                patch.object(scan, "build_opener") as opener:
            opened = opener.return_value.open
            response = opened.return_value.__enter__.return_value
            response.read.return_value = json.dumps({"jobs": [self.item]}).encode()
            for _ in range(2):
                rows, error = scan.fetch(scan.REMOTIVE)
                self.assertFalse(error)
                self.assertEqual(rows[0]["url"], self.item["url"])
            opener.assert_called_once_with(scan.NoRedirect)
            self.assertEqual(opened.call_args.args[0].full_url, "https://remotive.com/api/remote-jobs")
            response.read.assert_called_once_with(48 * scan.MIB + 1)
            with patch.object(scan.time, "time", return_value=scan.time.time() + 21601):
                scan.fetch(scan.REMOTIVE)
            self.assertEqual(opened.call_count, 2)

    def test_board_dates_links_and_attribution(self):
        now = datetime(2025, 1, 4, 12, tzinfo=timezone.utc)
        row = scan.normalize(self.item, "remotive", "")
        self.assertEqual((row["location"], row["mode"]), ("USA", "Remote"))
        self.assertIsNone(row["posted"])
        self.assertEqual(scan.date_check(row, now, 96), "in window")
        self.assertEqual(scan.date_check(row, now, 48), "recheck boundary")
        self.assertEqual(scan.date_check(row, now, 12), "older")
        self.assertIsNone(scan.normalize(dict(self.item, url="https://example.invalid/1"), "remotive", ""))
        args = argparse.Namespace(role="", location="", workplace="Remote", hours=96,
                                  limit=None, exclude_company="", history=None)
        groups, counts = scan.screen([row], args, now)
        self.assertFalse(groups[0][0]["verified"])
        page = scan.report(groups, counts, [("Remotive", 1, "")], now, args)
        self.assertIn("24 hours", page)
        self.assertIn("Published on Remotive", page)
        self.assertIn(self.item["url"], page)
        self.assertNotIn("The employer lists this role", page)

    def test_dns_failure_is_recoverable(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(Path, "home", return_value=Path(folder)), \
                patch.object(scan, "_download_jobs", side_effect=OSError) as download:
            for _ in range(2):
                self.assertTrue(scan.fetch(scan.REMOTIVE)[1])
            self.assertEqual(download.call_count, 2)


class OutcomeTests(unittest.TestCase):
    now = datetime(2024, 3, 31, 12, tzinfo=timezone.utc)

    def event(self, key="private-key", age=40, delay=None, **values):
        sent = self.now - timedelta(days=age)
        row = dict(application_key=key, employer_receipt=True, first_source="A",
                   role_family="B", fit_band="C", submitted_at=sent.isoformat())
        if delay is not None:
            row["screen_invited_at"] = (sent + timedelta(days=delay)).isoformat()
        row.update(values)
        return row

    def test_only_confirmed_receipts(self):
        rows = [self.event(employer_receipt=v) for v in (False, "false", 1, "true", None)]
        self.assertEqual(summarize_outcomes(rows, self.now), [])

    def test_window_cohorts_and_privacy(self):
        rows = [self.event("a", age=30, delay=30), self.event("b", delay=31),
                self.event("c", age=29, delay=1), self.event("d", age=1, fit_band="D")]
        self.assertEqual(summarize_outcomes(rows, self.now), [
            dict(first_source="A", role_family="B", fit_band="C",
                 pending=1, observed=2, screens=1, per100=50.0),
            dict(first_source="A", role_family="B", fit_band="D",
                 pending=1, observed=0, screens=0, per100=None)])

    def test_duplicates_and_offsets(self):
        rows = [self.event(delay=31), self.event(delay=2), self.event()]
        sent = datetime.fromisoformat(rows[0]["submitted_at"])
        rows[0]["submitted_at"] = sent.astimezone(timezone(timedelta(hours=3))).isoformat()
        for batch in (rows, reversed(rows)):
            result = summarize_outcomes(batch, self.now)[0]
            self.assertEqual((result["observed"], result["screens"]), (1, 1))

    def test_reject_inconsistent_records(self):
        for row in (self.event(age=-1), self.event(delay=-1), self.event(delay=41),
                    self.event(submitted_at="2024-03-10"), self.event(screen_invited_at="bad"),
                    self.event(age=39), self.event(role_family="different")):
            with self.assertRaises(ValueError) as error:
                summarize_outcomes([self.event(), row], self.now)
            self.assertNotIn("private-key", str(error.exception))



class ReviewTests(unittest.TestCase):
    now = datetime(2025, 1, 1, 12, tzinfo=timezone.utc)

    def setUp(self):
        self.args = argparse.Namespace(role="", location="", workplace="", hours=24,
                                       limit=500, exclude_company="", history=None)

    def record(self, key="a", **kwargs):
        fields = dict(company="A", title="B", url="https://example.invalid/" + key)
        fields.update(kwargs)
        return scan.normalize(fields, "web", "")

    def age(self, hours, minutes=0, **kwargs):
        fields = dict(checked=(self.now - timedelta(minutes=minutes)).isoformat(),
                      event="Reposted", source="board", hours_ago=hours)
        fields.update(kwargs)
        return self.record(**fields)

    def test_rolling_boundary(self):
        check = lambda row: scan.date_check(row, self.now, 24)
        self.assertEqual(check(self.age(23)), "in window")
        self.assertEqual(check(self.age(23, 1)), "recheck boundary")
        self.assertEqual(check(self.age(24)), "older")
        self.assertEqual(check(self.age(0, 60 * 25)), "older")
        self.assertEqual(check(self.age(0, -1)), "check observation time")
        for record in [self.age(True), self.age(1, source=""), self.age(3, event="Edited"),
                       self.record(cached="today"), self.record(posted_at="2025-01-01")]:
            self.assertEqual(check(record), "verify date")

    def test_aware_time(self):
        self.assertIsNone(scan.timestamp("2025-01-01T09:00"))
        self.assertEqual(scan.timestamp("2025-01-01T14:00:00+02:00"), self.now)
        self.assertEqual(scan.timestamp("2025-01-01T12:00:00Z"), self.now)

    def test_scores_optional_and_checked(self):
        self.assertIsNone(scan.fit(None))
        self.assertEqual(scan.fit([10] * 5), 100)
        self.assertEqual(scan.fit([1, 2, 3, 4, 5]), 24.1)
        for parts in [[True] * 5, [1], [11] * 5, [-1] * 5]:
            with self.assertRaises(ValueError):
                scan.fit(parts)

    def test_public_links_and_ids(self):
        for url in ("javascript:alert(1)", "file:///a", "http://example.invalid/",
                    "https://user@host.invalid", "https://example.invalid:9999"):
            self.assertEqual(scan.safe_link(url), "")
        for domain, suffix, expected in (("linkedin.com", "/jobs/view/t-1000000", "linkedin:1000000"),
                                         ("indeed.com", "/viewjob?jk=abc123", "indeed:abc123"),
                                         ("glassdoor.com", "/?jl=123456", "glassdoor:123456")):
            self.assertEqual(scan.listing_id({"url": "https://" + domain + suffix}), expected)
        self.assertEqual(scan.safe_link("https://example.invalid/?utm_source=test&k=v"),
                         "https://example.invalid/?k=v")

    def test_grouping_and_history(self):
        rows = [self.record("a", req="K"), self.record("b", req="K"),
                self.record("c", req="L"), self.record("a", req="K")]
        history = scan.history_keys([{"url": rows[0]["url"]}])
        groups, stats = scan.screen(rows, self.args, self.now, history)
        self.assertEqual((len(groups), stats["duplicates"], stats["held"]), (2, 1, 1))
        self.assertEqual(len(groups[-1]), 2)
        self.assertTrue(all(r["held"] for r in groups[-1]))
        self.assertFalse(groups[0][0]["held"])

    def test_hold_survives_older_copy(self):
        old = self.record("a", req="X", posted_at="2024-01-01T00:00:00Z")
        new = self.age(2, key="b", req="X")
        h = scan.history_keys([{"url": old["url"]}])
        groups, stats = scan.screen([old, new], self.args, self.now, h)
        self.assertEqual((stats["older"], stats["held"]), (1, 1))
        self.assertTrue(groups[0][0]["held"])
        self.assertIn("web evidence", groups[0][0]["check"])

    def test_never_override_closure_or_exclusion(self):
        a, b = self.age(1), self.record(closed=True)
        self.assertFalse(scan.screen([a, b], self.args, self.now)[0])
        self.args.exclude_company = "a"
        self.assertFalse(scan.screen([a], self.args, self.now)[0])

    def test_date_beats_undated_observation(self):
        dated = self.record(posted_at=self.now.isoformat())
        dated["source"] = "ashby"
        undated = self.record(checked=self.now.isoformat())
        g, _ = scan.screen([undated, dated], self.args, self.now)
        self.assertEqual(g[0][0]["source"], "ashby")

    def test_cap_and_relative_sort(self):
        self.args.limit = 1
        g, counts = scan.screen([self.age(7, key="a", title="A"),
                                 self.age(2, key="b", title="B")], self.args, self.now)
        self.assertEqual((counts["groups"], len(g), g[0][0]["title"]), (2, 1, "B"))

    def test_update_times_do_not_count(self):
        r = scan.normalize(dict(title="A", absolute_url="https://example.invalid/",
                                updated_at=self.now.isoformat()), "greenhouse", "B")
        self.assertIsNone(r["posted"])
        self.assertIsNone(scan.normalize({"isListed": False}, "ashby", "B"))

    def test_report_is_local_and_escaped(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(scan, "fetch", side_effect=AssertionError):
            file = Path(folder) / "rows.jsonl"
            out = Path(folder) / "report.html"
            file.write_text(json.dumps(dict(label="<script>", org="A", review="hidden-note",
                                            url="https://example.invalid/a")), encoding="utf-8")
            cmd = ["--web-only", "--web-json", str(file), "--output", str(out)]
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(scan.main(cmd), 0)
            html = out.read_text(encoding="utf-8")
            self.assertNotIn("<script>", html)
            self.assertNotIn("hidden-note", html)
            self.assertIn("&lt;script&gt;", html)
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                scan.main(cmd)
            self.assertEqual(out.read_text(encoding="utf-8"), html)

    def test_all_sources_failed(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(scan, "fetch", return_value=([], "offline")):
            path = Path(folder) / "output.html"
            with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(scan.main(["--board", "ashby:linear", "--output", str(path)]), 2)
            self.assertFalse(path.exists())


class ExtraBoardsTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / "boards.txt"

    def test_public_hosts_paths_and_repeats(self):
        self.file.write_text(
            "# My list\n\n"
            "  https://jobs.ashbyhq.com/Board_1/abc/application?ref=listing#form  \n"
            "https://JOB-BOARDS.GREENHOUSE.IO/board-2/jobs/1234\n"
            "https://boards.greenhouse.io/board-2/\n"
            "https://jobs.ashbyhq.com/Board_1 # repeated\n"
            "https://boards.greenhouse.io/Board_1",
            encoding="utf-8-sig")
        self.assertEqual(extra_boards(self.file),
                         [("ashby", "Board_1"), ("greenhouse", "board-2"),
                          ("greenhouse", "Board_1")])

    def test_blank_file(self):
        self.file.write_text("   # comment\n\n\t\n", encoding="utf-8")
        self.assertEqual(extra_boards(str(self.file)), [])

    def test_reject_bad_links_without_echoing_them(self):
        for link in (
            "http://jobs.ashbyhq.com/private",
            "https://jobs.ashbyhq.com:443/private",
            "https://private@boards.greenhouse.io/x",
            "https://jobs.ashbyhq.com.invalid/private",
            "https://boards.greenhouse.io/embed/job_app?token=private",
            "https://job-boards.greenhouse.io/EMBED?for=private",
            "https://jobs.ashbyhq.com?employer=private",
            "https://boards.greenhouse.io//private",
            "https://boards.greenhouse.io/../private",
            "https://jobs.ashbyhq.com/private%2Fother",
            "https://boards.greenhouse.io/private other",
            "https://[private",
            "https://jobs.ashbyhq.com/pri\tvate",
            "https://jobs.ashbyhq.com/" + "x" * 96,
        ):
            with self.subTest(link=link):
                self.file.write_text("\n# note\n" + link, encoding="utf-8")
                with self.assertRaisesRegex(ValueError, r"Line 3:") as err:
                    extra_boards(self.file)
                self.assertNotIn("private", str(err.exception))

    def test_bad_encoding(self):
        self.file.write_bytes(b"\n\xff\n")
        with self.assertRaisesRegex(ValueError, r"Line 2:"):
            extra_boards(self.file)

    def test_cap_counts_distinct_companies(self):
        links = [f"https://jobs.ashbyhq.com/team{i}" for i in range(101)]
        self.file.write_text("\n".join([links[0]] + links[:100]), encoding="utf-8")
        self.assertEqual(len(extra_boards(self.file)), 100)
        with self.file.open("a", encoding="utf-8") as stream:
            stream.write("\n" + links[100])
        with self.assertRaisesRegex(ValueError, "Line 102:.*100"):
            extra_boards(self.file)

    def test_missing_file(self):
        with self.assertRaisesRegex(ValueError, "employer list"):
            extra_boards(self.file)


class TerminalTests(unittest.TestCase):
    def row(self, **changes):
        row = dict(url="https://example.invalid/1", company="A", title="B",
                   location="C", mode="Hybrid", check="", held=False, pay="",
                   raw="", date_state="in window")
        return dict(row, **changes)

    def choose(self, answers, groups):
        with patch("builtins.input", side_effect=answers), \
                patch("webbrowser.open_new_tab") as browser, \
                contextlib.redirect_stdout(io.StringIO()):
            scan.choose_job(groups)
            return browser.call_args_list

    def test_no_automatic_browser(self):
        self.assertFalse(self.choose([""], [[self.row()]]))
        self.assertFalse(self.choose(["1", "", ""], [[self.row()]]))
        self.assertFalse(self.choose(["1", ""], [[self.row(held=True)]]))
        self.assertFalse(self.choose(["1", ""], [[self.row(url="javascript:void(0)")]]))

    def test_only_confirmed_link(self):
        calls = self.choose(["1", "2", "y", ""], [[self.row(), self.row(url="https://example.invalid/2")]])
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0].args[0], "https://example.invalid/2")

    def test_plain_output(self):
        self.assertNotIn("\x1b", scan.display_text("\x1b[31m"))

    def test_any_date_keeps_older_publications_and_marks_missing_dates(self):
        now = datetime.now(timezone.utc)
        args = argparse.Namespace(role="", location="", workplace="", exclude_company="", hours=None,
                                  limit=None, history=None)
        self.assertIsNone(scan.parse_hours("ALL"))
        old = scan.normalize(dict(title="A", absolute_url="https://example.invalid/1",
                            first_published="2005-01-01T12:00:00Z"), "greenhouse", "B")
        other = scan.normalize(dict(title="B", absolute_url="https://example.invalid/2"), "greenhouse", "B")
        groups, counts = scan.screen([old,other],args,now)
        self.assertEqual(len(groups),2)
        self.assertEqual(groups[1][0]["check"], "verify date")
        html = scan.report(groups,counts,[],now,args)
        self.assertIn("ALL DATES",html)
        self.assertIn("Dated employer listings",html)
        self.assertNotIn("recent employer",html)
        args.hours=96
        self.assertEqual(len(scan.screen([old,other],args,now)[0]),1)

    def test_guided_any_date(self):
        args = argparse.Namespace(role="", location="", workplace="", exclude_company="", hours=96)
        with patch("builtins.input", side_effect=["", "", "", "ALL", ""]), contextlib.redirect_stdout(io.StringIO()):
            scan.guided_filters(args)
        self.assertIsNone(args.hours)

    def test_all_groups(self):
        ctx = argparse.Namespace(role="", location="", workplace="", exclude_company="", hours=24, limit=None)
        rows = [scan.normalize(dict(title="T", company="A", req=str(i),
                                    url="https://example.invalid/"+str(i)), "web", "") for i in range(510)]
        groups, stats = scan.screen(rows, ctx, datetime.now(timezone.utc))
        self.assertEqual(len(groups), 510)
        ctx.limit = 500
        self.assertEqual(len(scan.screen(rows, ctx, datetime.now(timezone.utc))[0]), 500)

    def test_invalid_input_then_retry(self):
        args = argparse.Namespace(role="", location="", workplace="", exclude_company="", hours=96)
        with patch("builtins.input", side_effect=["", "", "9", "3", "no", "24", ""]), \
                contextlib.redirect_stdout(io.StringIO()):
            scan.guided_filters(args)
        self.assertEqual((args.workplace, args.hours), ("remote", 24))


if __name__ == "__main__":
    unittest.main()
