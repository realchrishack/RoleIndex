"""Offline checks for place data. Files live only under a temporary home."""
import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import job_scan as geo


def sample():
    payload = b"USPS|NAME|INTPTLAT|INTPTLONG\nIA|Example City city|41|-94\n"
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as out:
        out.writestr("2026_Gaz_place_national.txt", payload)
    return stream.getvalue()


class Response(io.BytesIO):
    status = 200

    def geturl(self):
        return geo.CENSUS_URL


class PlaceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.file = root / "places.csv"
        self.cache = root / ".live-job-scan" / "places-2026.zip"
        for replacement in (patch.object(Path, "home", return_value=root),
                            patch.object(geo, "BUNDLE", self.file)):
            replacement.start()
            self.addCleanup(replacement.stop)
        opener = patch.object(geo, "build_opener")
        self.request = opener.start().return_value.open
        self.addCleanup(opener.stop)

    def test_suffixes_delimiters_and_encoding(self):
        source = "NAME|USPS|INTPTLAT|INTPTLONG \nTest City city|IA|41|-94\nCafé CDP|PR|18|-66"
        expected = [("Test City", "IA", 41, -94), ("Café", "PR", 18, -66)]
        self.assertEqual(geo._parse(source.encode("utf-8-sig"), True), expected)
        self.assertEqual(geo._parse(source.replace("|", "\t").encode("cp1252"), True), expected)
        source = b'city,state,lat,lon\n"Test, City",AK,52,176\n'
        self.assertEqual(geo._parse(source), [("Test, City", "AK", 52, 176)])

    def test_no_download_with_complete_bundle(self):
        self.file.write_bytes(b"city,state,lat,lon\nTest,IA,41,-94\n")
        with patch.object(geo, "_national", side_effect=bool):
            self.assertEqual(geo.load_places(), ([("Test", "IA", 41, -94)], ""))
        self.request.assert_not_called()
        self.assertFalse(self.cache.exists())

    def test_partial_or_missing_bundle(self):
        self.file.write_bytes(b"city,state,lat,lon\nTest,IA,41,-94\n")
        rows, warning = geo.load_places(refresh=True, download=False)
        self.request.assert_not_called()
        self.assertEqual(len(rows), 1)
        self.assertIn("limited", warning)
        self.request.side_effect = TimeoutError()
        self.assertEqual(geo.load_places(), (rows, warning))
        self.file.unlink()
        self.assertEqual(geo.load_places()[0], [])
        self.assertFalse(self.cache.exists())

    def test_cache_and_failed_refresh(self):
        self.request.return_value = Response(sample())
        with patch.object(geo, "_national", side_effect=bool):
            rows, warning = geo.load_places()
            self.assertEqual(rows, [("Example City", "IA", 41, -94)])
            self.assertEqual(warning, "")
            request = self.request.call_args.args[0]
            self.assertEqual(request.get_method(), "GET")
            self.assertEqual(request.full_url, geo.CENSUS_URL)
            self.assertIsNone(request.data)
            self.assertEqual(geo.load_places(), (rows, ""))
            self.request.assert_called_once()
            old = self.cache.read_bytes()
            self.request.return_value = Response(b"bad archive")
            same, warning = geo.load_places(refresh=True)
            self.assertEqual(rows, same)
            self.assertTrue(warning)
            self.assertEqual(self.cache.read_bytes(), old)

    def test_reject_incomplete_large_and_invalid_inputs(self):
        for row in (b"Test,AA,41,12", b"Test,IA,nan,17", b"Test,IA,41,181", b"short"):
            with self.assertRaises(ValueError):
                geo._parse(b"city,state,lat,lon\n" + row)
        with self.assertRaises(ValueError):
            geo._archive(sample())
        self.request.return_value = Response(sample())
        with patch.object(geo, "ZIP_LIMIT", 5), self.assertRaises(ValueError):
            geo._download()
        with patch.object(geo, "TEXT_LIMIT", 5), self.assertRaises(ValueError):
            geo._archive(sample())
        self.assertIsNone(geo.NoRedirect().redirect_request(None, None, 302, "", {}, geo.CENSUS_URL))
        self.assertFalse(self.cache.exists())


if __name__ == "__main__":
    unittest.main()
