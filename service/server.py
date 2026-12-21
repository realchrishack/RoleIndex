"""RoleIndex's live, read-only LinkedIn endpoint. No query or result storage."""
import os
import re
from email.utils import parsedate_to_datetime
from math import ceil
from threading import BoundedSemaphore, Lock
from time import monotonic, time
from urllib.parse import urlsplit

from flask import Flask, jsonify, request
from jobspy.linkedin import LinkedIn
from jobspy.linkedin.constant import empty_page
from jobspy.model import ScraperInput
from requests import Timeout
from requests.adapters import HTTPAdapter

app = Flask(__name__, static_folder=None)
app.config['MAX_CONTENT_LENGTH'] = 4096
ORIGIN = os.environ.get('ROLEINDEX_ORIGIN', 'https://realchrishack.github.io')
MODES = {'On-site': '1', 'Remote': '2', 'Hybrid': '3'}
MAX_JOBS = 20
slots = BoundedSemaphore(2)
cooldown = 0.0
cooldown_lock = Lock()


def pause_board(value):
    # Retry-After can be a delay in seconds or an HTTP date. A concurrent
    # shorter response must never end an existing cooldown early.
    global cooldown
    try:
        seconds = int(value) if re.fullmatch('[0-9]{1,12}', value) else parsedate_to_datetime(value).timestamp() - time()
    except (TypeError, ValueError, OverflowError, OSError):
        seconds = 60
    with cooldown_lock:
        cooldown = max(cooldown, monotonic() + max(60, seconds))


def validate(data):
    if type(data) is not dict or set(data) != {'title', 'location', 'mode', 'days', 'radius'}:
        raise ValueError
    for k, limit in [('title', 160), ('location', 90), ('mode', 10)]:
        text = data[k]
        if not isinstance(text, str) or len(text) > limit or re.search(r'[\x00-\x1f\x7f\ud800-\udfff]', text):
            raise ValueError
    if data['mode'] and data['mode'] not in MODES:
        raise ValueError
    if type(data['days']) is not int or data['days'] not in (0, 1, 4, 7, 14, 30, 90):
        raise ValueError
    radius = data['radius']
    if radius is not None and (type(radius) is not int or radius not in (0, 10, 25, 50, 100)):
        raise ValueError
    terms = [term.strip() for term in data['title'].split(',') if term.strip()]
    title = ' OR '.join('"' + t.replace('"', '') + '"' for t in terms) if len(terms) > 1 else ''.join(terms)
    return ScraperInput(site_name=['linkedin'], search_term=title or None,
                        location=data['location'].strip() or 'United States', distance=radius,
                        hours_old=data['days'] * 24 or None, results_wanted=MAX_JOBS,
                        user_agent='RoleIndex/0.6.0 (+https://github.com/realchrishack/RoleIndex)')


class GuestPages(HTTPAdapter):
    """Constrain JobSpy's per-search session, including when cards repeat."""
    count = 0
    reason = None
    empty = False

    def send(self, request, **kwargs):
        target = urlsplit(request.url)
        if (request.method != 'GET' or target.scheme != 'https' or target.netloc != 'www.linkedin.com'
                or target.path != '/jobs-guest/jobs/api/seeMoreJobPostings/search' or self.count >= 2):
            raise ValueError('Page limit or unexpected target')
        if monotonic() < cooldown:
            self.reason = 'rate_limited'
            raise ValueError('Cooling down')
        self.count += 1
        kwargs.update(timeout=(3, 6), stream=True)
        try:
            reply = super().send(request, **kwargs)
            with reply:
                if reply.status_code == 429:
                    self.reason = 'rate_limited'
                    pause_board(reply.headers.get('Retry-After', '').strip())
                if reply.status_code != 200:
                    raise ValueError('Board unavailable')
                # JobSpy reads the response as text. Bound the decoded HTML
                # before returning it and never follow redirects to a login.
                body = bytearray()
                for chunk in reply.iter_content(32768):
                    body.extend(chunk)
                    if len(body) > 1_000_000:
                        raise ValueError('Page too large')
                reply._content = bytes(body)
                reply.encoding = 'utf-8'
                self.empty = reply.text.strip() == empty_page
                return reply
        except Timeout:
            self.reason = 'timeout'
            raise


class Search(LinkedIn):
    def __init__(self, mode):
        super().__init__()
        self.mode = mode
        self.pages = GuestPages()

    def _search_params(self):
        # JobSpy 1.5 constructs a new session just before building these params.
        self.session.trust_env = False
        self.session.mount('https://', self.pages)
        self.session.mount('http://', self.pages)
        params = super()._search_params()
        if self.mode:
            params['f_WT'] = MODES[self.mode]
        return params

    def fail(self, message):
        # Transport exceptions can contain the submitted query.
        self.error = self.pages.reason or 'unavailable'


def search(args, mode):
    scraper = Search(mode)
    try:
        jobs = scraper.scrape(args)
    finally:
        if hasattr(scraper, 'session'):
            scraper.session.close()
    rows = {}
    for job in jobs:
        key = re.fullmatch(r'li-([0-9]{6,18})', job.id or '')
        if not key or not job.title.strip() or not (job.company or '').strip() or not job.location:
            continue
        rows[key[1]] = dict(id=key[1], title=job.title[:300], company=job.company[:300],
                            location=job.location.display_location()[:300],
                            date=job.date_posted.isoformat() if job.date_posted else '')
    if not rows and (scraper.error or not scraper.pages.empty):
        code = scraper.error or 'unavailable'
        return {'error': code}, {'rate_limited': 429, 'timeout': 504}.get(code, 503)
    return {'jobs': list(rows.values()), 'partial': bool(scraper.error or len(rows) < len(jobs))}, 200


@app.after_request
def headers(reply):
    reply.headers['Cache-Control'] = 'no-store'
    reply.headers['X-Content-Type-Options'] = 'nosniff'
    reply.headers['Vary'] = 'Origin'
    if reply.status_code == 429:
        # A full worker pool can clear quickly. Board limits take precedence.
        reply.headers['Retry-After'] = str(max(5, ceil(cooldown - monotonic())))
        reply.headers['Access-Control-Expose-Headers'] = 'Retry-After'
    if request.headers.get('Origin') == ORIGIN:
        reply.headers['Access-Control-Allow-Origin'] = ORIGIN
        reply.headers['Access-Control-Allow-Methods'] = 'POST'
        reply.headers['Access-Control-Allow-Headers'] = 'Content-Type'
        reply.headers['Access-Control-Max-Age'] = '600'
    return reply


@app.get('/health')
def health():
    return jsonify(service='roleindex-linkedin', version=1)


@app.route('/api/linkedin', methods=['POST', 'OPTIONS'])
def linkedin():
    if request.headers.get('Origin') != ORIGIN or request.query_string:
        return jsonify(error='forbidden'), 403
    if request.method == 'OPTIONS':
        return '', 204
    if request.mimetype != 'application/json':
        return jsonify(error='invalid_request'), 415
    try:
        data = request.get_json(silent=True)
        args = validate(data)
    except (TypeError, ValueError, RecursionError):
        return jsonify(error='invalid_request'), 400
    if monotonic() < cooldown or not slots.acquire(blocking=False):
        return jsonify(error='rate_limited'), 429
    try:
        return search(args, data['mode'])
    except Exception:
        return jsonify(error='unavailable'), 503
    finally:
        slots.release()
