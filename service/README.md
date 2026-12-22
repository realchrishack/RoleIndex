# Live LinkedIn search

RoleIndex uses JobSpy to read one public LinkedIn search page per request over HTTPS. No LinkedIn account or API key is needed.

## Run locally

From this directory, build the container and start it on your loopback interface.

```sh
docker build -t roleindex-linkedin .
docker run --rm -p 127.0.0.1:10000:10000 -e ROLEINDEX_ORIGIN=http://127.0.0.1:10000 roleindex-linkedin
```

Check the service with `curl http://127.0.0.1:10000/health`. This makes no LinkedIn request. For offline tests, install `requirements.txt` in a Python 3.12 virtual environment and run `python -m unittest test_server`.

## Deploy

Render → Web Service → Public Git Repository → set the root to `service` → Docker → Free. Use `/health` for health checks. The container reads `PORT` and defaults to 10000.

The allowed browser origin defaults to `https://realchrishack.github.io`. To host elsewhere, set `ROLEINDEX_ORIGIN` to the exact origin of the frontend. Route `/api/linkedin` to this service or set its HTTPS address in `app/linkedin.js` and allow that address in the page’s `connect-src` policy.

## What gets sent

`POST /api/linkedin` takes six JSON fields. Start with `offset` set to 0, then pass the returned `nextOffset` with the same filters. The service accepts integer offsets from 0 through 999. A blank location searches the United States. The service sends the search without account credentials and stores no queries or results.

```json
{"title":"Data Analyst","location":"Dallas, Texas","mode":"Hybrid","days":7,"radius":25,"offset":0}
```

Each response contains `jobs`, `partial`, `nextOffset`, `remaining` and `stop`. JobSpy supplies the search filters and parses the cards. The service counts raw positions before skipping invalid or duplicate listings. A page normally has 10 positions and the service processes at most 20. A skipped position sets `partial` to true. Follow `nextOffset` even if the page has fewer usable jobs.

| `stop` | `nextOffset` | `remaining` | Meaning |
| --- | --- | --- | --- |
| `null` | Next absolute position | `null` | LinkedIn supplied a full page. The total is unknown. |
| `"exhausted"` | `null` | 0 | A nonempty page was short or the first page matched JobSpy’s empty-page marker. |
| `"empty"` | `null` | `null` | A later page matched JobSpy’s empty-page marker. This could indicate throttling or the end of results. The page has no jobs and `partial` is false. |
| `"source_limit"` | `null` | `null` | JobSpy’s 1,000-position limit was reached. The response is partial. |

The service never requests a second page to fill gaps. A busy service or board rate limit returns HTTP 429 with `Retry-After`. The board cooldown applies across requests. A timeout returns 504. A blocked, malformed or wholly unusable page returns 503. Keep jobs from earlier successful pages when stopping on an error.

During rollout, older clients that omit `offset` retain the previous response with only `jobs` and `partial`, covering up to two pages and 20 listings.
