"""Public listings, with an ephemeral WebKit view in the packaged Mac app."""
import csv
from pathlib import Path
import subprocess
import sys
import io
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.error import HTTPError
import json
import re

import job_scan as scan

NAMES = {"indeed": "Indeed", "glassdoor": "Glassdoor", "linkedin": "LinkedIn"}
LIMIT = 12_000_000
# State IDs used by Glassdoor public search URLs (IS<number>).
GLASS_STATES = {
    "AL": "105", "AK": "496", "AZ": "483", "AR": "1892", "CA": "2280", "CO": "2519",
    "CT": "2697", "DE": "3523", "DC": "1211", "FL": "3318", "GA": "3426", "HI": "1385",
    "ID": "132", "IL": "302", "IN": "2124", "IA": "2733", "KS": "3107", "KY": "1141",
    "LA": "2792", "ME": "758", "MD": "3201", "MA": "3399", "MI": "527", "MN": "1775",
    "MS": "1553", "MO": "386", "MT": "669", "NE": "792", "NV": "2756", "NH": "2403",
    "NJ": "39", "NM": "1181", "NY": "428", "NC": "1282", "ND": "3517", "OH": "2235",
    "OK": "847", "OR": "3163", "PA": "3185", "RI": "3156", "SC": "3411", "SD": "1502",
    "TN": "1968", "TX": "1347", "UT": "255", "VT": "1765", "VA": "323", "WA": "3020",
    "WV": "1939", "WI": "481", "WY": "1258", "PR": "1618",
}


def origin(source):
    return "https://www." + source + ".com"


def search_url(source, title, location):
    path, term, place = {"linkedin": ("/jobs/search/", "keywords", "location"),
                         "indeed": ("/jobs", "q", "l"),
                         "glassdoor": ("/Job/jobs.htm", "sc.keyword", "locKeyword")}[source]
    params = {term: title[:160], place: location[:90]}
    code = scan._STATE_CODES.get(location.split(",")[-1].strip().casefold())
    if source == "glassdoor" and code in GLASS_STATES:
        params = {term: title[:160], "locT": "S", "locId": GLASS_STATES[code]}
    return origin(source) + path + "?" + urlencode(params)


class BoardRedirect(HTTPRedirectHandler):
    """A board may use a readable slug. Stay on the same public job site."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        before, after = urlsplit(req.full_url), urlsplit(newurl)
        if after.scheme != "https" or after.netloc != before.netloc:
            return None
        if re.search(r"/(?:authwall|login|signin|challenge|captcha|checkpoint)(?:/|$)", after.path, re.I):
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def listing(source, raw, fallback=""):
    if source not in NAMES or not isinstance(raw, str):
        return ""
    home = origin(source)
    try:
        link = urlsplit(urljoin(home, raw))
        if link.scheme != "https" or link.netloc not in (source+".com", "www."+source+".com"):
            return ""
        query = parse_qs(link.query, max_num_fields=150)
    except ValueError:
        return ""
    if source == "linkedin":
        match = re.fullmatch(r"/jobs/view/(?:[^/]*-)?(\d{6,18})/?", link.path)
        number = match[1] if match else fallback
        return home+"/jobs/view/"+number+"/" if re.fullmatch(r"\d{6,18}", number) else ""
    if source == "indeed":
        number = query.get("jk", [fallback])[0]
        return home+"/viewjob?jk="+number.lower() if re.fullmatch(r"[a-fA-F0-9]{16}", number) else ""
    number = query.get("jl", query.get("jobListingId", [fallback]))[0]
    if not re.fullmatch(r"\d{6,20}", number):
        return ""
    if re.fullmatch(r"/job-listing/[a-zA-Z0-9,_%-]+\.htm", link.path):
        return home+link.path+"?jl="+number
    return home+"/partner/jobListing.htm?jobListingId="+number


def record(source, item):
    """Only accept listing fields. Never import actions or private review flags."""
    link = listing(source, item.get("url"))
    company = scan.clean(item.get("company"))
    if not link or not company or item.get("closed") or item.get("active") is False:
        return None
    data = {key: scan.clean(item.get(key)) for key in
            ("title", "location", "posted_at", "posted_day", "workplace", "checked")}
    data.update(company=company, url=link, event="Posted", source=NAMES[source])
    if not data["workplace"]:
        mode = re.search(r"\b(?:hybrid|remote|on[ -]?site)\b", data["location"], re.I)
        data["workplace"] = mode[0] if mode else ""
    age = item.get("hours_ago")
    if type(age) is int and 0 <= age <= 24000:
        data["hours_ago"] = age
    job = scan.normalize(data, "web", "")
    if job:
        job["primary"] = source
        if item.get("range") == 24:
            job["age_width"] = 24
    return job


def load_file(path):
    with path.open("rb") as f:
        data = f.read(LIMIT+1)
    if len(data) > LIMIT:
        raise ValueError("Choose a results file smaller than 12 MB.")
    if path.suffix.lower() in (".htm", ".html"):
        return [job for source in NAMES for job in parse(source, data.decode("utf-8", "replace"), live=False)]
    text = data.decode("utf-8-sig")
    if path.suffix.lower() == ".csv":
        try:
            items = list(csv.DictReader(io.StringIO(text, newline=""), strict=True))
        except csv.Error as exc:
            raise ValueError("Could not read this CSV.") from exc
    else:
        items = json.loads(text)
    if not isinstance(items, list) or len(items)>3000:
        raise ValueError("Choose a RoleIndex board export with up to 3,000 jobs.")
    by_name = {v:k for k, v in NAMES.items()}
    jobs = {}
    for item in items:
        if isinstance(item, dict):
            if isinstance(item.get("site"), str) and item["site"].lower() in NAMES:
                # JobSpy's exported records. Discard descriptions, redirects and extra fields.
                item = {"source": NAMES[item["site"].lower()], "url": item.get("job_url"),
                        "title": item.get("title"), "company": item.get("company"),
                        "location": item.get("location"), "posted_day": item.get("date_posted"),
                        "workplace": "Remote" if str(item.get("is_remote")).lower() == "true" else "",
                        "closed": item.get("closed"), "active": item.get("active")}
            key = by_name.get(scan.clean(item.get("source")))
            if key and (job := record(key, item)):
                jobs[job["url"]] = job
    return list(jobs.values())


# Restrict matching to result cards. Do not parse scripts, account data or page totals.
CARDS = {
    "linkedin": ("job-search-card", "base-search-card", "job-card-container", "jobs-search-results__list-item"),
    "indeed": ("job_seen_beacon", "jobsearch-SerpJobCard", "resultContent"),
    "glassdoor": ("jobListing", "jobCard")
}
FIELDS = {
    "linkedin": {
        "title": ("base-search-card__title","job-card-list__title--link","job-card-list__title","job-title"),
        "company": ("base-search-card__subtitle","job-card-container__primary-description","artdeco-entity-lockup__subtitle","company-name"),
        "location": ("job-search-card__location","job-card-container__metadata-item","artdeco-entity-lockup__caption","job-location"),
        "age": ("job-card-container__footer-job-state",)
    },
    "indeed": {
        "title": ("jobTitle","jcs-JobTitle"), "company": ("company-name","companyName","company"),
        "location": ("text-location","companyLocation","location"), "age": ("myJobsStateDate","job-age","date")
    },
    "glassdoor": {
        "title": ("job-title","JobCard_jobTitle"), "company": ("employer-name","EmployerProfile_employerName","EmployerProfile_compactEmployerName","JobCard_employerName"),
        "location": ("emp-location","location","JobCard_location"), "age": ("job-age","job-age-text","JobCard_listingAge")
    }
}


class Cards(HTMLParser):
    void = set("area base br col embed hr img input link meta param source track wbr".split())

    def __init__(self, source, live):
        super().__init__()
        self.source, self.live = source, live
        self.stack, self.jobs = [], {}
        self.item = None

    def handle_starttag(self, tag, attrs):
        if tag in self.void:
            return
        attr = {key: val or "" for key, val in attrs}
        tokens = (attr.get("class","")+" "+attr.get("data-test","")+" "+attr.get("data-testid","")).split()
        hidden = (self.stack and self.stack[-1][2]) or tag in {"script","style","template","noscript","svg"} or "hidden" in attr or attr.get("aria-hidden")=="true"
        owned, field = False, ""
        component = self.source == "linkedin" and re.fullmatch(r"job-card-component-ref-(\d{6,18})", attr.get("componentkey", ""))
        if not hidden and self.item is None and (any(t in CARDS[self.source] for t in tokens)
             or self.source=="glassdoor" and attr.get("data-jobid")
             or component or self.source=="linkedin" and attr.get("data-occludable-job-id")):
            self.item = {"paragraphs": 0, "url": listing("linkedin", "", component[1])} if component else {}
            owned = True
        if not hidden and self.item is not None:
            item = self.item
            fallback = attr.get({"indeed":"data-jk","glassdoor":"data-jobid","linkedin":"data-job-id"}[self.source]) or attr.get("data-occludable-job-id","")
            if self.source == "linkedin" and not fallback:
                urn = re.fullmatch(r"urn:li:jobPosting:(\d{6,18})", attr.get("data-entity-urn", ""))
                fallback = urn[1] if urn else ""
            if tag=="a" or fallback:
                link = listing(self.source, attr.get("href",""), fallback)
                if link:
                    item["url"] = link
            if tag=="p" and "paragraphs" in item and item["paragraphs"] < 3:
                field = ("title", "company", "location")[item["paragraphs"]]
                item["paragraphs"] += 1
            elif tag=="time":
                item["stamp"] = attr.get("datetime","")
                field="age"
            else:
                for name, selectors in FIELDS[self.source].items():
                    if any(t in selectors or (self.source=="glassdoor" and t.startswith(tuple(s+"_" for s in selectors))) for t in tokens):
                        field=name
                        break
            if not field and not owned and self.stack:
                field=self.stack[-1][1]
        if len(self.stack)>800:
            raise ValueError("Page has too many nested tags.")
        self.stack.append((tag,field,bool(hidden),owned))

    def handle_data(self, data):
        if self.item is None or not self.stack or self.stack[-1][2]:
            return
        if re.search(r"\b(no longer accepting applications|job (?:has )?expired|applications closed)\b",data,re.I):
            self.item["closed"]=True
        key = self.stack[-1][1]
        if key:
            if key == "company" and self.source == "glassdoor" and re.fullmatch(r"\s*\d\.\d\s*", data):
                return
            self.item[key]=(self.item.get(key,"")+" "+data)[:800]

    def handle_endtag(self, tag):
        for i in range(len(self.stack)-1, max(-1, len(self.stack)-250), -1):
            if self.stack[i][0]==tag:
                if any(entry[3] for entry in self.stack[i:]) and self.item is not None:
                    self.finish(self.item)
                    self.item=None
                del self.stack[i:]
                break

    def finish(self, item):
        if len(self.jobs)>=500:
            return
        if "paragraphs" in item:
            if item["paragraphs"] != 3 or not item.get("location"):
                return
            item["title"] = re.sub(r"^Selected,\s*|\s*\(Verified job\)$", "", scan.clean(item.get("title")), flags=re.I)
        stamp=item.get("stamp","")
        if re.fullmatch(r"\d{4}-\d\d-\d\d",stamp):
            item["posted_day"]=stamp
        elif scan.timestamp(stamp):
            item["posted_at"]=stamp
        elif self.live:
            age=scan.clean(item.get("age")).casefold()
            match=re.search(r"\b(\d{1,3})\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d)\b",age)
            if match or re.search(r"\b(just posted|just now|today)\b",age):
                n, unit = (int(match[1]),match[2][0]) if match else (0,"d" if "today" in age else "h")
                item.update(hours_ago={"h":n,"m":n//60,"d":24*n}[unit],
                            checked=datetime.now(timezone.utc).isoformat(),range=24 if unit=="d" else 1)
        try:
            job=record(self.source,item)
        except ValueError:
            return
        if job:
            self.jobs[job["url"]]=job


def parse(source, html, live=True):
    reader=Cards(source,live)
    reader.feed(html)
    reader.close()
    return list(reader.jobs.values())


def _page(source, url, timeout=12):
    req=Request(url, headers={"Accept":"text/html", "User-Agent":"RoleIndex/0.5.0 (+https://github.com/realchrishack/RoleIndex)"})
    try:
        with build_opener(BoardRedirect).open(req,timeout=timeout) as response:
            data=response.read(LIMIT+1)
        if len(data)>LIMIT:
            return [], "Page too large. Check the original board."
        jobs=parse(source,data.decode("utf-8","replace"))
        return (jobs,"") if jobs else ([], "No readable cards. Check the board in your browser.")
    except HTTPError as exc:
        return [], f"HTTP {exc.code}. Check the original board."
    except (OSError, ValueError, HTTPException):
        return [], "Unavailable. Check the original board."


def fetch(source, title, place):
    # Follow the public LinkedIn guest pagination pattern from speedyapply/JobSpy.
    # Keep the larger initial search page and stop on a partial or repeated page.
    if source in ("indeed", "glassdoor") and native_available():
        rows, error = native_cards(READER, source, title, place)
        return [job for row in rows if (job := from_card(row))], error
    start_time = time.monotonic()
    jobs, error = _page(source, search_url(source, title, place))
    if source != "linkedin" or error or not jobs:
        return jobs, error
    unique = {job["url"]: job for job in jobs}
    for start in range(len(jobs), len(jobs) + 20, 10):
        if time.monotonic() - start_time > 10:
            break
        time.sleep(3)
        query = urlencode({"keywords": title[:160], "location": place[:90], "start": start})
        url = origin("linkedin") + "/jobs-guest/jobs/api/seeMoreJobPostings/search?" + query
        page, error = _page(source, url, timeout=4)
        before = len(unique)
        unique.update((job["url"], job) for job in page)
        if error or len(page) < 10 or len(unique) == before:
            break
    return list(unique.values()), ""


READER = Path(__file__).resolve().with_name("RoleIndexWeb")
INDEX_URL = "https://raw.githubusercontent.com/realchrishack/RoleIndex/public-index/listings.json"
INDEX_LIMIT = 4_000_000


def native_available():
    return (sys.platform == "darwin" and READER.with_name("installed.flag").is_file()
            and READER.is_file() and READER.with_name("reader.js").is_file())


def from_card(card):
    """Translate a board's date at observation time, never at cache retrieval time."""
    data = {k: scan.clean(card.get(k)) for k in ("title", "company", "location", "url")}
    stamp = scan.clean(card.get("date"))
    if scan.timestamp(stamp):
        data["posted_at"] = stamp
    elif re.fullmatch(r"\d{4}-\d\d-\d\d", stamp):
        data["posted_day"] = stamp
    elif scan.timestamp(card.get("seen")):
        match = re.fullmatch(r"(?:posted\s+)?(\d{1,3})\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d)(?: ago)?", stamp, re.I)
        if match or stamp.lower() in ("just posted", "just now", "today"):
            n, unit = (int(match[1]), match[2][0].lower()) if match else (0, "d" if stamp.lower()=="today" else "h")
            data.update(checked=card["seen"], hours_ago={"d":24*n,"h":n,"m":n//60}[unit], range=24 if unit=="d" else 1)
    try:
        return record(card["provider"], data)
    except ValueError:
        return None


def public_cards(rows, now):
    """Keep only public fields, trusted board links and recent observations."""
    if not isinstance(rows, list):
        return []
    clean = {}
    for row in rows[:6000]:
        if not isinstance(row, dict) or row.get("closed") or row.get("active") is False:
            continue
        provider = row.get("provider")
        seen = scan.timestamp(row.get("seen"))
        if not isinstance(provider, str) or provider not in NAMES or not seen:
            continue
        if not -300 <= (now - seen).total_seconds() < 72*3600:
            continue
        url = listing(provider, row.get("url"))
        if not url or len(url)>300:
            continue
        card = {key: scan.clean(row.get(key)) for key in ("company", "title", "location", "date")}
        card.update(provider=provider, url=url, seen=seen.isoformat(timespec="seconds"))
        if not card["company"] or not card["title"] or not from_card(card):
            continue
        key = scan.listing_id(card)
        if key not in clean or card["seen"] >= clean[key]["seen"]:
            clean[key] = card
    return list(clean.values())


def native_cards(helper, source, title, place):
    """Search a public page in the app's built-in, disposable WebKit view."""
    try:
        request = search_url(source, title, place)
        reply = subprocess.run([str(helper)], input=request+"\n", encoding="utf8", capture_output=True,
                               timeout=16, check=True)
        data = json.loads(reply.stdout)
        if not isinstance(data, dict) or data.get("provider") != source or not isinstance(data.get("rows"), list):
            return [], "Unexpected board response"
        if data.get("error"):
            return [], scan.clean(data["error"], 90)
        now = datetime.now(timezone.utc)
        rows = [dict(r, seen=now.isoformat()) for r in data["rows"][:500]
                if isinstance(r, dict) and r.get("provider") == source]
        cards = public_cards(rows, now)
        return cards, "" if cards else "No readable listings"
    except (OSError, subprocess.SubprocessError, ValueError, RecursionError):
        return [], "Search view unavailable"


def recent_index():
    """No search terms leave the app in this request. Never follow redirects."""
    request = Request(INDEX_URL, headers={"User-Agent":"RoleIndex/0.5.0"})
    with build_opener(scan.NoRedirect).open(request, timeout=7) as response:
        raw = response.read(INDEX_LIMIT+1)
    if len(raw) > INDEX_LIMIT:
        raise ValueError("Index too large")
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("rows"), list):
        raise ValueError("Unexpected index format")
    return public_cards(data["rows"], datetime.now(timezone.utc))
