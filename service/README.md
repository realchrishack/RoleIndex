# Live LinkedIn search

RoleIndex sends a search to JobSpy over HTTPS. Each request checks up to two public pages and returns at most 20 distinct listings. No LinkedIn account or API key is needed.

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

`POST /api/linkedin` takes JSON with five fields. The browser sends the job title, location, work setup, posting age in days and city radius in miles. A blank location searches the United States. The service forwards the search to LinkedIn without account credentials. The application does not store queries or results.

The response contains `jobs` and a `partial` flag. A busy service or board rate limit returns HTTP 429 when no results are available. Other upstream failures return 503 or 504. The browser keeps the other sources available and excludes sample LinkedIn listings.
