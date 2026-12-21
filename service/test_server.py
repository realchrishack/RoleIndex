"""Exercise Flask and JobSpy together, with no traffic leaving the test process."""
from io import BytesIO
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import requests
from requests.adapters import HTTPAdapter
from urllib3.response import HTTPResponse

import server


PATH = '/api/linkedin'
QUERY = dict(title='Data Analyst', location='Dallas, Texas', mode='', days=0, radius=25)


def card(number, title='Data Analyst', date='2026-12-11'):
    return f'''<li><div class="base-card base-search-card job-search-card"
        data-entity-urn="urn:li:jobPosting:{number}">
        <h3 class="base-search-card__title">{title}</h3>
        <h4 class="base-search-card__subtitle"><a href="https://example.org/?tracking=x">A &amp; B</a></h4>
        <span class="job-search-card__location">Dallas, TX</span>
        <time datetime="{date}">1 week ago</time>
        </div></li>'''


def page(start=0):
    return ''.join(card(1000000 + start + i) for i in range(10))


def reply(body='', status=200, **headers):
    response = requests.Response()
    response.status_code = status
    response.headers.update(headers)
    response.raw = HTTPResponse(body=BytesIO(body.encode('utf-8')), preload_content=False)
    return response


class SearchTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client(use_cookies=False)
        self.origin = {'Origin': server.ORIGIN}
        self.enterContext(patch.object(server, 'cooldown', 0.0))
        self.clock = self.enterContext(patch.object(server, 'monotonic', return_value=100.0))
        self.enterContext(patch('jobspy.linkedin.time.sleep'))
        # Only replace requests' network transport. The service adapter still
        # sees streamed responses, and the installed JobSpy parses every page.
        self.send = self.enterContext(patch.object(HTTPAdapter, 'send', autospec=True))
        self.send.side_effect = AssertionError('unexpected upstream request')

    def post(self, **changes):
        return self.client.post(PATH, json={**QUERY, **changes}, headers=self.origin)

    def params(self, index=0):
        call = self.send.call_args_list[index]
        request = call.args[1]
        url = urlsplit(request.url)
        self.assertEqual(request.method, 'GET')
        self.assertEqual((url.scheme, url.netloc, url.path),
                         ('https', 'www.linkedin.com', '/jobs-guest/jobs/api/seeMoreJobPostings/search'))
        self.assertTrue(request.headers['User-Agent'].startswith('RoleIndex/'))
        for name in ('Authorization', 'Cookie', 'Referer', 'Origin'):
            self.assertNotIn(name, request.headers)
        self.assertFalse(call.kwargs.get('proxies'))
        self.assertTrue(call.kwargs['stream'])
        self.assertEqual(call.kwargs['timeout'], (3, 6))
        return parse_qs(url.query)

    def test_two_pages_checked_by_id_and_no_cached_queries(self):
        self.send.side_effect = [reply(page()), reply(page(10)), reply(card(2000000))]
        first = self.post()
        self.assertEqual(first.status_code, 200)
        self.assertFalse(first.json['partial'])
        self.assertEqual([r['id'] for r in first.json['jobs']], [str(1000000+i) for i in range(20)])
        self.assertEqual(first.json['jobs'][0], dict(id='1000000', title='Data Analyst',
                         company='A & B', location='Dallas, TX, USA', date='2026-12-11'))
        self.assertEqual(first.headers['Cache-Control'], 'no-store')
        self.assertNotIn('Set-Cookie', first.headers)
        self.assertEqual(self.params(), {'keywords':['Data Analyst'], 'location':['Dallas, Texas'],
                                         'distance':['25'], 'start':['0']})
        self.assertEqual(self.params(1)['start'], ['10'])
        second = self.post()
        self.assertEqual(second.json['jobs'][0]['id'], '2000000')
        self.assertEqual(self.params(2)['start'], ['0'])
        self.assertEqual(self.send.call_count, 3)

    def test_repeated_page_does_not_double_count(self):
        self.send.side_effect = [reply(page()), reply(page())]
        data = self.post().json
        self.assertEqual(len(data['jobs']), 10)
        self.assertEqual(self.send.call_count, 2)

    def test_overlapping_pages_stop_after_two(self):
        self.send.side_effect = [reply(page()), reply(page(5))]
        data = self.post().json
        self.assertEqual(len(data['jobs']), 15)
        self.assertEqual(len({r['id'] for r in data['jobs']}), 15)
        self.assertTrue(data['partial'])
        self.assertEqual(self.send.call_count, 2)

    def test_filters_and_reserved_characters_are_encoded_once(self):
        self.send.side_effect = [reply(server.empty_page) for _ in range(3)]
        for i, mode in enumerate(('On-site', 'Remote', 'Hybrid')):
            with self.subTest(mode=mode):
                result = self.post(title='C++ Developer, C# Engineer', location='Fort Worth, TX',
                                   days=7, radius=0, mode=mode)
                self.assertEqual(result.json, {'jobs': [], 'partial': False})
                self.assertEqual(self.params(i), {'keywords':['"C++ Developer" OR "C# Engineer"'],
                                 'location':['Fort Worth, TX'], 'distance':['0'], 'f_WT':[str(i+1)],
                                 'f_TPR':['r604800'], 'start':['0']})

    def test_location_defaults_without_a_radius_or_title(self):
        self.send.side_effect = [reply(server.empty_page)]
        self.assertEqual(self.post(title='', location='  ', radius=None).status_code, 200)
        self.assertEqual(self.params(), {'location':['United States'], 'start':['0']})

    def test_invalid_id_removed_and_undated_preserved(self):
        self.send.side_effect = [reply(card('untrusted') + card(2345678, date='unknown'))]
        data = self.post().json
        self.assertTrue(data['partial'])
        self.assertEqual([r['id'] for r in data['jobs']], ['2345678'])
        self.assertEqual(data['jobs'][0]['date'], '')

    def test_failure_is_distinct_from_no_results(self):
        for response in (reply('<html>Sign in</html>'), reply(''), reply(card('bad-id')),
                         reply(status=302, Location='https://example.org/signin'),
                         reply(status=403), reply(status=503), reply(card(1000000) + ' ' * 1000001)):
            with self.subTest(status=response.status_code):
                self.send.reset_mock()
                self.send.side_effect = [response]
                result = self.post()
                self.assertEqual((result.status_code, result.json), (503, {'error':'unavailable'}))
                self.assertEqual(self.send.call_count, 1)

    def test_timeout_leaks_no_search_term_or_exception(self):
        self.send.side_effect = requests.Timeout('Sensitive search query')
        result = self.post(title='Sensitive search query')
        self.assertEqual((result.status_code, result.json), (504, {'error':'timeout'}))
        self.assertNotIn(b'Sensitive', result.data)

    def test_rate_limit_returns_error_and_respects_retry_after(self):
        self.send.side_effect = [reply(status=429, **{'Retry-After':'120'}), reply(server.empty_page)]
        for now in (100, 219):
            self.clock.return_value = now
            result = self.post()
            self.assertEqual((result.status_code, result.json), (429, {'error':'rate_limited'}))
            self.assertEqual(result.headers['Cache-Control'], 'no-store')
            self.assertEqual(result.headers['Access-Control-Expose-Headers'], 'Retry-After')
            self.assertEqual(result.headers['Retry-After'], str(max(5, 220-now)))
            self.assertEqual(result.headers['Access-Control-Allow-Origin'], server.ORIGIN)
        self.assertEqual(self.send.call_count, 1)
        self.clock.return_value = 221
        self.assertEqual(self.post().status_code, 200)

    def test_date_limit_is_not_shortened_by_a_later_failure(self):
        with patch.object(server, 'time', return_value=0):
            server.pause_board('Thu, 01 Jan 1970 00:03:00 GMT')
        server.pause_board('invalid')
        self.assertEqual(self.post().headers['Retry-After'], '180')
        self.send.assert_not_called()

    def test_later_rate_limit_keeps_first_page_as_partial(self):
        self.send.side_effect = [reply(page()), reply(status=429)]
        result = self.post()
        self.assertEqual(result.status_code, 200)
        self.assertTrue(result.json['partial'])
        self.assertEqual(len(result.json['jobs']), 10)
        self.assertEqual(self.post().status_code, 429)
        self.assertEqual(self.send.call_count, 2)

    def test_busy_service_does_not_queue_or_make_requests(self):
        with server.slots, server.slots:
            busy = self.post()
            self.assertEqual(busy.status_code, 429)
            self.assertEqual(busy.headers['Retry-After'], '5')
        self.send.assert_not_called()

    def test_cors_preflight_and_health_do_not_search(self):
        result = self.client.options(PATH, headers=self.origin)
        self.assertEqual(result.status_code, 204)
        self.assertEqual(result.headers['Access-Control-Allow-Origin'], server.ORIGIN)
        self.assertEqual(result.headers['Access-Control-Allow-Methods'], 'POST')
        self.assertEqual(result.headers['Access-Control-Allow-Headers'], 'Content-Type')
        self.assertNotIn('Access-Control-Allow-Credentials', result.headers)
        self.assertEqual(self.client.get('/health').json['service'], 'roleindex-linkedin')
        for origin in ('https://example.org', server.ORIGIN + '.invalid', 'null'):
            result = self.client.post(PATH, headers={'Origin': origin}, json=QUERY)
            self.assertEqual(result.status_code, 403)
            self.assertNotIn('Access-Control-Allow-Origin', result.headers)
        self.assertEqual(self.client.post(PATH, json=QUERY).status_code, 403)
        self.assertEqual(self.client.post(PATH + '?title=secret', headers=self.origin, json=QUERY).status_code, 403)
        self.assertEqual(self.client.get(PATH, headers=self.origin).status_code, 405)
        self.send.assert_not_called()

    def test_invalid_requests_rejected_before_network(self):
        for fields in [dict(title='X'*161), dict(location='Y'*91), dict(mode='travel'),
                       dict(location='a\nb'), dict(title=['Analyst']), dict(days=True),
                       dict(days=2), dict(radius=-1), dict(radius=False), dict(radius=25.0),
                       dict(url='https://example.org'), dict(proxies=['proxy']), dict(skip=['private'])]:
            with self.subTest(fields=fields):
                self.assertEqual(self.post(**fields).status_code, 400)
        self.assertEqual(self.client.post(PATH, json={}, headers=self.origin).status_code, 400)
        self.assertEqual(self.client.post(PATH, data='oops', headers=self.origin,
                                          content_type='application/json').status_code, 400)
        self.assertEqual(self.client.post(PATH, data='text', headers=self.origin).status_code, 415)
        self.assertEqual(self.post(title='x'*5000).status_code, 413)
        self.send.assert_not_called()


if __name__ == '__main__':
    unittest.main()
