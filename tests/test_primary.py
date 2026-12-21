"""Offline job-board cards, imports, coverage and duplicate handling."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import unittest
from unittest.mock import patch

import engine
import primary
import job_scan as scan

INDEED = """<li><div class="job_seen_beacon"><h3 class="jobTitle"><a data-jk="0123456789abcdef"
 href="/pagead/clk?ad=ignored">Analyst</a></h3><span data-testid="company-name">Example LLC</span>
 <div data-testid="text-location">Dallas, TX</div><span class="date">3 hours ago</span></div></li>"""
GLASS = """<li data-test="jobListing" data-jobid="1001234567890"><div>
 <div class="EmployerProfile_employerNameContainer__x"><span class="EmployerProfile_compactEmployerName__x">Example</span>
 <span>3.4</span></div><a data-test="job-title" href="/job-listing/analyst-JV.htm?jl=1001234567890&tracking=test">Analyst</a>
 <div data-test="emp-location">Dallas, TX</div></div></li>"""
LINKED = """<div class="base-search-card job-search-card"><a href="/jobs/view/engineer-at-example-1122334455?trk=x">Engineer</a>
 <h3 class="base-search-card__title">Engineer</h3><h4 class="base-search-card__subtitle"><a>Other</a></h4>
 <span class="job-search-card__location">Dallas, TX</span><time datetime="2025-01-20">one year ago</time></div>"""


class PrimaryBoards(unittest.TestCase):
    def setUp(self):
        # Direct-only tests run offline with an empty shared index.
        index = patch.object(primary, "recent_index", return_value=[])
        index.start()
        self.addCleanup(index.stop)

    def test_cards_are_clean_and_keep_link_evidence(self):
        job, = primary.parse("indeed", INDEED*2)
        self.assertEqual((job["url"],job["hours_ago"]),("https://www.indeed.com/viewjob?jk=0123456789abcdef",3))
        other, = primary.parse("glassdoor", GLASS)
        self.assertEqual(other["company"],"Example")
        self.assertEqual(scan.listing_id(other),"glassdoor:1001234567890")
        self.assertNotIn("tracking", other["url"])
        linked, = primary.parse("linkedin", LINKED)
        self.assertEqual(scan.listing_id(linked),"linkedin:1122334455")
        self.assertEqual(str(linked["days"][0]),"2025-01-20")
        self.assertEqual(scan.board_name(linked),"LinkedIn")

    def test_reject_non_jobs_and_old_relative_dates(self):
        self.assertFalse(primary.parse("indeed","<h2>100 results</h2>"))
        self.assertFalse(primary.parse("linkedin", LINKED.replace("Other","")))
        self.assertFalse(primary.parse("glassdoor", GLASS.replace('data-test="jobListing"','hidden data-test="jobListing"')))
        self.assertFalse(primary.parse("indeed", INDEED.replace("Analyst","Job expired")))
        self.assertFalse(primary.listing("linkedin","https://linkedin.com.invalid/jobs/view/123456789"))
        self.assertFalse(primary.listing("indeed","javascript:alert(1)"))
        self.assertFalse(primary.listing("glassdoor","https://www.glassdoor.com/Job/jobs.htm"))
        self.assertIsNone(primary.parse("indeed",INDEED,live=False)[0]["hours_ago"])

    def test_urls_and_redirects_remain_scoped(self):
        url=primary.search_url("indeed","C++ & data","Dallas, TX")
        self.assertIn("q=C%2B%2B+%26+data&l=Dallas%2C+TX",url)
        self.assertIn("locId=1347",primary.search_url("glassdoor","Design","Texas"))
        redirect=primary.BoardRedirect()
        req=primary.Request(url)
        for url in ["https://other.invalid/","https://www.indeed.com/login","http://www.indeed.com/"]:
            self.assertIsNone(redirect.redirect_request(req,None,302,"",{},url))

    def test_import_drops_private_fields_and_translates_dates(self):
        with TemporaryDirectory() as temp:
            path=Path(temp)/"test.json"
            row=dict(source="LinkedIn",company="Example",title="QA",location="Dallas, TX",
                     url="https://www.linkedin.com/jobs/view/123456789/?trk=test",
                     posted_day="2025-10-01",verified_match=True,apply_url="https://example.org/private")
            path.write_text(json.dumps([row,row,dict(row,source="Indeed")]))
            job,=primary.load_file(path)
            self.assertEqual(job["apply_url"],"")
            self.assertFalse(job["verified_match"])
            self.assertEqual(job["days"][0].isoformat(),"2025-10-01")

    def test_overlap_with_distinct_employer_requisitions_and_partial_access(self):
        pages={"indeed":INDEED,"glassdoor":GLASS}
        def fetch(key,title,place):
            self.assertEqual(place,"Texas")
            return (primary.parse(key,pages[key]),"") if key in pages else ([], "HTTP 403")
        def board(number):
            return scan.normalize(dict(title="Analyst",requisition_id=number,location={"name":"Dallas, TX"},
                        absolute_url=f"https://example.org/{number}"),"greenhouse","Example")
        with TemporaryDirectory() as temp, patch.object(engine,"ROOT",Path(temp)), \
                patch.object(scan,"BOARDS",{"greenhouse":{"test":"Example"}}), \
                patch.object(primary,"fetch",side_effect=fetch), \
                patch.object(scan,"fetch",return_value=([board("A"),board("B")],"")):
            result=engine.search("Analyst","",0,"","",96,"",state="Texas",include_boards=True)
            self.assertEqual((result["sources"],result["failed"],result["records"]),(4,1,4))
            self.assertEqual(len(result["jobs"]),2)
            self.assertIn("LinkedIn unavailable",result["board_stats"])
            report=Path(result["report"]).read_text()
            for word in ("Indeed","Glassdoor","HTTP 403"):
                self.assertIn(word,report)

    def test_import_succeeds_when_direct_sources_fail(self):
        with TemporaryDirectory() as temp, patch.object(engine,"ROOT",Path(temp)), \
             patch.object(scan,"fetch",return_value=([],"offline")), \
             patch.object(primary,"fetch",return_value=([],"HTTP 403")):
            jobs=primary.parse("indeed",INDEED)
            result=engine.search("Analyst","",0,"","",96,"",cards=jobs,include_boards=True)
            self.assertEqual(len(result["jobs"]),1)
            self.assertIn("file only",result["board_stats"])
            self.assertEqual(result["failed"],result["sources"]-1)

    def test_modern_linkedin_cards_and_guest_ids(self):
        button = """<div role="button" componentkey="job-card-component-ref-4455667788">
          <div componentkey="job-card-component-ref-4455667788">
          <p><span>Selected, Analyst (Verified job)</span><span aria-hidden="true">Analyst</span></p>
          <p>Example</p><p>Dallas-Fort Worth Metroplex (On-site)</p></div></div>"""
        job, = primary.parse("linkedin", button, live=False)
        self.assertEqual(job["title"], "Analyst")
        self.assertEqual(job["url"], "https://www.linkedin.com/jobs/view/4455667788/")
        self.assertEqual(scan.listed_states(job["location"], None), {"TX"})
        fragment = LINKED.replace('href="/jobs/view/engineer-at-example-1122334455?trk=x"',
                                  'data-entity-urn="urn:li:jobPosting:1122334455"')
        self.assertEqual(primary.parse("linkedin", fragment)[0]["url"], "https://www.linkedin.com/jobs/view/1122334455/")

    def test_guest_results_stop_on_repeat_and_keep_partial_results(self):
        batch = [{"url": str(i)} for i in range(10)]
        with patch.object(primary.time, "sleep"), patch.object(primary, "_page",
                side_effect=[(batch, ""), (batch, "")]) as fetch:
            jobs, error = primary.fetch("linkedin", "C++", "Texas")
            self.assertEqual((len(jobs),error), (10,""))
            self.assertEqual(fetch.call_count,2)
            self.assertIn("keywords=C%2B%2B&location=Texas&start=10", fetch.call_args.args[1])
        with patch.object(primary, "_page", return_value=([], "HTTP 403")) as fetch:
            self.assertEqual(primary.fetch("linkedin", "", ""), ([], "HTTP 403"))
            self.assertEqual(fetch.call_count,1)
        with patch.object(primary.time, "sleep"), patch.object(primary, "_page",
                side_effect=[(batch, ""), ([], "HTTP 429")]):
            self.assertEqual(primary.fetch("linkedin", "", ""), (batch, ""))

    def test_jobspy_imports_keep_only_board_links(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "jobs.csv"
            path.write_text('site,title,company,location,job_url,date_posted\n'
                            'indeed,Analyst,"Example, LLC","Dallas, TX",https://www.indeed.com/viewjob?jk=0123456789abcdef,2025-01-02\n'
                            'linkedin,Fake,Example,TX,https://example.org/jobs/view/12345678/,2025-01-03\n')
            job, = primary.load_file(path)
            self.assertEqual((job["title"],job["company"],str(job["days"][0])),("Analyst","Example, LLC","2025-01-02"))
            other = path.with_suffix(".json")
            other.write_text(json.dumps([dict(site="Glassdoor",company="Example",title="Sales",
                             location="Dallas, TX", job_url="https://www.glassdoor.com/job-listing/j?jl=1001234567890",
                             is_remote=True, description="private")]))
            row, = primary.load_file(other)
            self.assertEqual(scan.listing_id(row), "glassdoor:1001234567890")
            self.assertNotIn("private",str(row))
