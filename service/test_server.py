"""Exercise Flask and JobSpy together, with no traffic leaving the test process."""
from io import BytesIO
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import requests
from requests.adapters import HTTPAdapter
from urllib3.exceptions import ReadTimeoutError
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
        self.assertTrue(request.headers['User-Agent'].startswith('RoleIndex/0.7.0 '))
        for name in ('Authorization', 'Cookie', 'Referer', 'Origin'):
            self.assertNotIn(name, request.headers)
        self.assertFalse(call.kwargs.get('proxies'))
        self.assertTrue(call.kwargs['stream'])
        self.assertEqual(call.kwargs['timeout'], (3, 6))
        return parse_qs(url.query)

    def test_one_page_per_offset_keeps_filters_and_does_not_count_a_total(self):
        self.send.side_effect = [reply(page()), reply(page(10)), reply(card(1000020))]
        for index, offset in enumerate((0, 10, 20)):
            result = self.post(offset=offset, mode='Hybrid', days=4)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(self.send.call_count, index + 1)
            self.assertEqual(self.params(index), {'keywords':['Data Analyst'], 'location':['Dallas, Texas'],
                             'distance':['25'], 'f_WT':['3'], 'f_TPR':['r345600'], 'start':[str(offset)]})
            data = result.json
            jobs = data.pop('jobs')
            self.assertEqual([r['id'] for r in jobs], [str(1000000 + offset + i)
                             for i in range(10 if offset < 20 else 1)])
            if offset < 20:
                self.assertEqual(data, dict(partial=False, nextOffset=offset+10, remaining=None, stop=None))
            else:
                self.assertEqual(data, dict(partial=False, nextOffset=None, remaining=0, stop='exhausted'))

    def test_offset_counts_raw_positions_even_for_duplicates_and_invalid_cards(self):
        cards = [card(1234567), card(1234567), card('bad'), card(1234568, title=''),
                 card(1234569).replace('Dallas, TX', ''), card(1234570).replace('<h3', '<p'),
                 card(1234571).replace('data-entity-urn', 'other'), card(1234572, date='unknown'),
                 card(1234573), card(1234574)]
        for count in (10, 11):
            with self.subTest(count=count):
                self.send.reset_mock()
                self.send.side_effect = [reply(''.join(cards + cards[:count - 10]))]
                data = self.post(offset=40).json
                self.assertEqual([r['id'] for r in data.pop('jobs')], ['1234567', '1234572', '1234573', '1234574'])
                self.assertEqual(data, dict(partial=True, nextOffset=40+count, remaining=None, stop=None))
                self.send.assert_called_once()

    def test_source_boundary_is_partial_and_never_claims_zero_remaining(self):
        for offset in (990, 997):
            with self.subTest(offset=offset):
                self.send.reset_mock()
                self.send.side_effect = [reply(page(offset))]
                data = self.post(offset=offset).json
                self.assertEqual(len(data.pop('jobs')), 1000 - offset)
                self.assertEqual(data, dict(partial=True, nextOffset=None, remaining=None, stop='source_limit'))
                self.send.assert_called_once()

    def test_first_exact_empty_marker_confirms_no_results(self):
        self.send.side_effect = [reply(server.empty_page)]
        self.assertEqual(self.post(offset=0).json, dict(jobs=[], partial=False, nextOffset=None,
                                                      remaining=0, stop='exhausted'))
        self.send.assert_called_once()

    def test_later_exact_empty_marker_is_distinct_from_a_block_or_invalid_page(self):
        self.send.side_effect = [reply(server.empty_page), reply(''), reply('<html>Sign in</html>'),
                                 reply(card('bad') * 10), reply(status=302), reply(status=403),
                                 reply('x' * 1000001), requests.Timeout('sensitive')]
        self.assertEqual(self.post(offset=30).json, dict(jobs=[], partial=False, nextOffset=None,
                                                       remaining=None, stop='empty'))
        for _ in range(6):
            result = self.post(offset=30)
            self.assertEqual((result.status_code, result.json), (503, {'error':'unavailable'}))
        timeout = self.post(offset=30)
        self.assertEqual((timeout.status_code, timeout.json), (504, {'error':'timeout'}))
        self.assertEqual(self.send.call_count, 8)

    def test_paged_rate_limit_applies_to_all_offsets_and_legacy_searches(self):
        self.send.side_effect = [reply(page()), reply(status=429, **{'Retry-After':'90'})]
        self.assertEqual(self.post(offset=0).json['nextOffset'], 10)
        for fields in ({'offset':10}, {'offset':20}, {}):
            limited = self.post(**fields)
            self.assertEqual((limited.status_code, limited.json), (429, {'error':'rate_limited'}))
            self.assertEqual(limited.headers['Retry-After'], '90')
        self.assertEqual(self.send.call_count, 2)

    def test_bad_offsets_are_rejected_before_network(self):
        for offset in (None, False, True, -1, 1000, 1001, 0.0, '10', [], {}):
            with self.subTest(offset=offset):
                self.assertEqual(self.post(offset=offset).status_code, 400)
        self.assertEqual(self.post(offset=0, extra=True).status_code, 400)
        self.send.assert_not_called()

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

    def test_read_timeout_after_headers_is_still_a_timeout(self):
        response = reply()
        self.send.side_effect = [response]
        with patch.object(response.raw, 'stream', side_effect=ReadTimeoutError(None, '', 'sensitive')):
            result = self.post(offset=10)
        self.assertEqual((result.status_code, result.json), (504, {'error':'timeout'}))
        self.send.assert_called_once()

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
