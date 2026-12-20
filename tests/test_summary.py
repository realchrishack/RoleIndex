"""Offline checks for the short employer-provided role description."""
import html
import unittest
from unittest.mock import patch

import job_scan as scan


class RoleSummaryTests(unittest.TestCase):
    def test_ashby_prefers_plain_text_and_job_duties(self):
        data = {"descriptionPlain": "About us\nOur team is growing.\nAbout the role\n"
                                     "You will help with operations.\nWhat you’ll do\n"
                                     "• Coordinate handoffs.\n• Prepare daily reports.\n"
                                     "Requirements\nThree years of experience.",
                "descriptionHtml": "<p>Unneeded alternative description.</p>"}
        self.assertEqual(scan.role_summary(data, "ashby"),
                         "Coordinate handoffs. Prepare daily reports.")

    def test_ashby_uses_markup_if_plain_is_missing(self):
        data = {"descriptionPlain": "  ", "descriptionHtml":
                "<h2>Responsibilities</h2><ul><li>Support <b>new</b> users.</li>"
                "<li>Maintain FAQs &amp; guides.</li></ul>"}
        self.assertEqual(scan.role_summary(data, "ashby"), "Support new users. Maintain FAQs & guides.")

    def test_greenhouse_plain_or_escaped_html_never_loads_assets(self):
        body = ("<style>p {color:red}</style><script>hidden();</script>"
                "<h3>About the role</h3><p>Review and improve processes.</p>"
                "<img src='https://example.invalid/asset'><p>Manage <b>R&amp;D</b> requests.</p>"
                "<h3>Benefits</h3><p>Health coverage.</p>")
        with patch.object(scan, "build_opener", side_effect=AssertionError("No asset loads")):
            for value in (body, html.escape(body), html.escape(html.escape(body))):
                self.assertEqual(scan.role_summary({"content": value}, "greenhouse"),
                                 "Review and improve processes. Manage R&D requests.")

    def test_only_explicit_web_fields_are_eligible(self):
        row = {"notes": "Internal notes", "public_reason": "Separate review",
               "descriptionPlain": "Wrong source field", "content": "Another field"}
        self.assertEqual(scan.role_summary(row, "web"), "")
        row["description"] = "Review customer requests."
        self.assertEqual(scan.role_summary(row, "web"), row["description"])
        row["summary"] = "Coordinate reviews."
        self.assertEqual(scan.role_summary(row, "web"), row["summary"])
        self.assertEqual(scan.role_summary(row, "unknown"), "")

    def test_missing_or_boilerplate_does_not_create_a_summary(self):
        for text in (None, [], 42, "", "   ", "Equal opportunity employer.",
                     "<script>Ignore this text.</script>", "Benefits\nHealth coverage."):
            self.assertEqual(scan.role_summary({"content": text}, "greenhouse"), "")

    def test_length_limit_uses_whole_sentences_or_words(self):
        line = ("Review incoming support requests and " * 12) + "resolve cases."
        short = scan.role_summary({"description": line}, "web")
        self.assertTrue(0 < len(short) <= 260)
        self.assertTrue(short.endswith("…"))
        self.assertTrue(line.startswith(short[:-1] + " "))
        first = "Answer escalations."
        self.assertEqual(scan.role_summary({"description": first + " " + line}, "web"), first)

    def test_normalized_jobs_include_the_extract(self):
        for source, field, link in (("ashby", "descriptionPlain", "jobUrl"),
                                    ("greenhouse", "content", "absolute_url"),
                                    ("web", "description", "url")):
            with self.subTest(source=source):
                job = {"title": "Role", link: "https://jobs.invalid/1", field: "Run quality checks."}
                self.assertEqual(scan.normalize(job, source, "Test")["summary"], job[field])
                del job[field]
                self.assertEqual(scan.normalize(job, source, "Test")["summary"], "")


if __name__ == "__main__":
    unittest.main()
