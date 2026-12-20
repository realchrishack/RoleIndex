"""Exercise the HTML delivered by the CLI with offline, isolated inputs."""
import contextlib
import io
import json
import tempfile
import unittest
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from unittest.mock import patch

import job_scan


class Report(HTMLParser):
    """Read visible table data and link destinations without a browser."""

    def __init__(self, html):
        super().__init__()
        self.html = html
        self.ids = []
        self.links = defaultdict(list)
        self.index = []
        self.rows = defaultdict(list)
        self.section = ""
        self.details = 0
        self.cell = None
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.append(attrs["id"])
            if attrs["id"] in {"dated", "watch", "coverage", "all"}:
                self.section = attrs["id"]
        if tag == "details":
            self.details += 1
        if tag == "a" and "href" in attrs:
            href = attrs["href"]
            self.links[self.section].append(href)
            if self.details and self.section == "all":
                self.index.append(href)
        if tag == "tr":
            self.rows[self.section].append([])
        if tag in {"td", "th"}:
            self.cell = []

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag == "details":
            self.details -= 1
        if tag in {"td", "th"}:
            self.rows[self.section][-1].append(" ".join(self.cell).strip())
            self.cell = None

    @property
    def hrefs(self):
        return [href for links in self.links.values() for href in links]


class ReportTests(unittest.TestCase):
    def item(self, key, age=1, **extra):
        row = dict(company="X", title="T " + key, url="https://board.invalid/" + key)
        if age is not None:
            row["posted_at"] = (datetime.now(timezone.utc) - timedelta(hours=age)).isoformat()
        return dict(row, **extra)

    def render(self, rows, *options, history=None):
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "input.json"
            target = Path(temp) / "result.html"
            source.write_text(json.dumps(rows), encoding="utf-8")
            args = ["--web-only", "--web-json", str(source), "--hours", "24",
                    "--output", str(target), *options]
            if history is not None:
                prior = Path(temp) / "prior.json"
                prior.write_text(json.dumps(history), encoding="utf-8")
                args += ["--history", str(prior)]
            with patch.object(job_scan, "fetch", side_effect=AssertionError), \
                    contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(job_scan.main(args), 0)
            return Report(target.read_text(encoding="utf-8"))

    def test_navigation_dates_and_verification(self):
        recent, unknown = self.item("a"), self.item("b", age=None)
        page = self.render([recent, unknown])
        for target in ["dated", "watch", "coverage", "all"]:
            self.assertIn("#" + target, page.hrefs)
        for href in page.hrefs:
            if href.startswith("#"):
                self.assertEqual(page.ids.count(href[1:]), 1, href)
        self.assertIn(recent["url"], page.links["dated"])
        self.assertIn(unknown["url"], page.links["watch"])
        self.assertNotIn(unknown["url"], page.links["dated"])
        watch = " ".join(cell for row in page.rows["watch"] for cell in row)
        self.assertRegex(watch.lower(), r"verif|confirm|check|unknown|missing|unclear|undated")

    def test_index_survives_filters_holds_and_display_limit(self):
        rows = [self.item("one"), self.item("two"), self.item("old", age=72),
                self.item("closed", closed=True), self.item("held", hold=True),
                self.item("other", title="Z"), self.item("skip", company="Y"),
                self.item("history")]
        page = self.render(rows + [rows[0]], "--limit", "1", "--role", "T",
                           "--exclude-company", "Y", history=[{"url": rows[-1]["url"]}])
        originals = {row["url"] for row in rows}
        self.assertCountEqual([href for href in page.index if href in originals], originals)
        self.assertEqual(len(set(page.links["dated"]) & {r["url"] for r in rows[:2]}), 1)

    def test_coverage_counts_distinct_links_and_overlapping_closure(self):
        rows = [self.item("one"), self.item("two", closed=True),
                self.item("old", age=72), self.item("unknown", age=None)]
        page = self.render(rows + [rows[0]])
        # Date categories partition the links. Closure flags are independent.
        totals = [[int(x) for x in row if x.isdigit()] for row in page.rows["coverage"]]
        self.assertIn([4, 2, 1, 1, 0, 1], totals)

    def test_application_link_preserves_source_and_respects_holds(self):
        rows = [self.item(k, apply_url="https://apply.invalid/" + k)
                for k in ("ok", "held", "prior", "closed", "excluded")]
        rows[1]["hold"] = True
        rows[3]["closed"] = True
        rows[4]["company"] = "Y"
        page = self.render(rows, "--exclude-company", "Y",
                           history=[{"url": rows[2]["url"], "notes": "PRIVATE-HISTORY"}])
        self.assertIn(rows[0]["apply_url"], page.links["dated"])
        self.assertIn(rows[0]["url"], page.index)
        for row in rows[1:]:
            self.assertNotIn(row["apply_url"], page.hrefs)
        self.assertNotIn("PRIVATE-HISTORY", page.html)

    def test_public_fields_are_escaped_and_notes_are_private(self):
        row = self.item("a", title="<script>unit</script>", company="<b>INJECTED-FIELD</b>",
                        review="PRIVATE-REVIEW", notes="PRIVATE-NOTES",
                        apply_url="javascript:void(0)")
        page = self.render([row, self.item("b", apply_url="http://apply.invalid/b")])
        self.assertIn("&lt;script&gt;", page.html)
        for text in ["<script>unit", "<b>INJECTED-FIELD</b>", "PRIVATE-REVIEW", "PRIVATE-NOTES"]:
            self.assertNotIn(text, page.html)
        self.assertTrue(all(link.startswith(("#", "https://")) for link in page.hrefs))
        self.assertIn(row["url"], page.index)

    def test_no_matches_still_has_sources_and_coverage(self):
        closed = self.item("none", closed=True, apply_url="https://apply.invalid/none")
        page = self.render([closed])
        self.assertIn(closed["url"], page.index)
        self.assertNotIn(closed["apply_url"], page.hrefs)
        self.assertTrue(page.rows["coverage"])
        self.assertNotIn(closed["url"], page.links["watch"])


    def test_dated_import_with_a_held_copy_and_exact_date_boundaries(self):
        at = "2025-02-07T17:00:00-06:00"
        rows = [self.item("recent", None, posted_day="2025-02-07"),
                self.item("full", None, posted_day="2025-02-06"),
                self.item("old", None, posted_day="2025-01-12"),
                self.item("early", None, posted_day="2025-02-05"),
                self.item("disagree", None, posted_days=["2025-01-12", "2025-02-06"])]
        page = self.render(rows, "--as-of", at, "--hours", "48")
        self.assertIn(rows[1]["url"], page.links["dated"])
        self.assertIn(rows[0]["url"], page.links["watch"])
        self.assertIn(rows[3]["url"], page.links["watch"])
        counts = [[int(x) for x in row if x.isdigit()] for row in page.rows["coverage"]]
        self.assertIn([5, 1, 1, 2, 1, 0], counts)
        self.assertIn("Saved snapshot", page.html)

    def test_secret_links_and_cross_listing_holds(self):
        for raw in ("?access_token=unit", "#id_token=unit", "?session_id=unit", "?email=unit"):
            self.assertFalse(job_scan.safe_link("https://board.invalid/x" + raw))
        rows = [self.item("hide", closed=True), self.item("defer", hold=True)]
        rows += [self.item("x", apply_url=rows[0]["url"]), self.item("y", official=rows[1]["url"])]
        page = self.render(rows)
        self.assertNotIn(rows[0]["url"], page.links["dated"])
        self.assertEqual(page.hrefs.count(rows[1]["url"]), 2)
        self.assertNotIn('class="apply"', page.html)

    def test_verified_count_needs_explicit_recent_review_and_consistent_date(self):
        at = "2025-02-07T17:00:00-06:00"
        job = self.item("a", None, posted_at="2025-02-07T10:00:00-06:00",
                        verified_match=True, checked=at)
        page = self.render([job], "--as-of", at)
        self.assertIn("1 verified match", page.html)
        for fields in (dict(hold=True), dict(date_conflict=True), dict(checked=""),
                       dict(posted_day="2025-02-06"), dict(verified_match=False)):
            page = self.render([dict(job, **fields)], "--as-of", at)
            self.assertIn("0 verified matches", page.html)
        page = self.render([job, dict(job, date_conflict=True)], "--as-of", at)
        self.assertNotIn(job["url"], page.links["dated"])

    def test_feed_links_and_imported_links_can_coexist(self):
        row = self.item("a")
        direct = "https://apply.invalid/a"
        page = self.render([row, dict(row, apply_url=direct)])
        self.assertIn(direct, page.links["dated"])
        page = self.render([dict(row, apply_url=direct), dict(row, apply_url=direct+"2")])
        self.assertNotIn(direct, page.hrefs)
        self.assertNotIn(direct+"2", page.hrefs)
        post = dict(jobUrl=row["url"], title="T", applyUrl=direct, publishedAt=row["posted_at"])
        record = job_scan.normalize(post, "ashby", "X")
        self.assertEqual(record["apply_url"], direct)
        self.assertIn(direct, job_scan.source_links([dict(record, held=False, date_state="in window")]))
        self.assertNotIn(direct, job_scan.source_links([dict(record, held=True, date_state="in window")]))

    def test_source_groups_and_public_reason_are_optional(self):
        rows = [self.item(str(i), None, source_group="r", public_reason="Check <hours>.",
                          review_order=1) for i in range(2)]
        page = self.render(rows)
        self.assertIn("Check &lt;hours&gt;.", page.html)
        self.assertEqual(len(page.rows["watch"]), 2)
        self.assertEqual(len(page.index), 2)
        self.assertNotIn("<hours>", page.html)


if __name__ == "__main__":
    unittest.main()
