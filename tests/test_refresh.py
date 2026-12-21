import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
import subprocess
import engine
import primary
from tools import refresh

NOW = datetime(2026,12,21,2,tzinfo=timezone.utc)
ROW = dict(provider="indeed", company="Example", title="Analyst", location="Dallas, TX", date="3h",
           url="https://www.indeed.com/viewjob?jk=0123456789abcdef&source=test",seen=NOW.isoformat())


class Refresh(TestCase):
    def test_expiry_and_validation(self):
        rows = [dict(ROW,seen=(NOW - timedelta(hours=72)).isoformat()),dict(ROW,seen="bad"),
                dict(ROW,seen=(NOW + timedelta(minutes=6)).isoformat()),dict(ROW,url="https://example.org"),
                dict(ROW,closed=True),dict(ROW,provider=["bad"]),dict(ROW,company=""),None]
        self.assertEqual(primary.public_cards(rows,NOW),[])
        rows.extend([dict(ROW,title="Older",seen=(NOW - timedelta(hours=11)).isoformat()),dict(ROW,profile="me")])
        card, = json.loads(refresh.serialize(rows,NOW))["rows"]
        self.assertNotIn("profile",card)
        self.assertNotIn("source=",card["url"])
        job = primary.from_card(card)
        self.assertEqual((job["title"],job["observed"],job["hours_ago"]),("Analyst",NOW,3))
        self.assertIsNone(primary.from_card(dict(card,date="30+ days ago"))["hours_ago"])

    def test_rolling_coverage_and_state_ids(self):
        selected = set()
        for n in range(9):
            selected.update(refresh.regions(NOW+timedelta(hours=n*4)))
        self.assertEqual(selected,set(engine.STATE_NAMES))
        self.assertEqual(set(primary.GLASS_STATES), set(engine.scan._STATES))
        self.assertIn("locId=2280",primary.search_url("glassdoor","Nurse","California"))
        self.assertIn("locId=1347",primary.search_url("glassdoor","Nurse","Dallas, TX"))

    def test_native_reader_never_uses_the_shell_or_another_site(self):
        data = {"provider":"indeed","rows":[ROW,ROW,dict(ROW,provider="glassdoor")]}
        with patch.object(primary.subprocess,"run",return_value=subprocess.CompletedProcess([],0,stdout=json.dumps(data))) as run:
            rows, error = primary.native_cards("reader","indeed","C++ & QA","Texas")
            self.assertEqual((len(rows),error),(1,""))
            self.assertIn("q=C%2B%2B+%26+QA",run.call_args.kwargs["input"])
            self.assertEqual(run.call_args.args[0],["reader"])
            self.assertFalse(primary.native_cards("reader","glassdoor","QA","Texas")[0])
        with patch.object(primary.subprocess,"run",side_effect=subprocess.TimeoutExpired("reader",16)):
            self.assertTrue(primary.native_cards("reader","indeed","","Texas")[1])

    def test_single_automatic_fallback_and_labels(self):
        with TemporaryDirectory() as temp, patch.object(engine,"ROOT",Path(temp)), \
                patch.object(engine.scan,"BOARDS",{}),patch.object(primary,"fetch",return_value=([],"unavailable")), \
                patch.object(primary,"recent_index",return_value=[ROW]) as loader:
            result=engine.search("Analyst","",0,"","",None,"",state="Texas",include_boards=True)
            loader.assert_called_once_with()
            self.assertEqual(result["failed"],2)
            self.assertIn("index ·",result["board_stats"])
            self.assertIn("Glassdoor unavailable",result["board_stats"])
            self.assertEqual(len(result["jobs"]),1)
            self.assertIn("Live access limited",result["warning"])

    def test_single_refusal_stops_that_source_only(self):
        with patch.object(refresh,"read",return_value=([], "HTTP 403")) as read:
            self.assertEqual(refresh.collect(None,"indeed",["Texas","Ohio"]),[])
            self.assertEqual(read.call_count,1)
