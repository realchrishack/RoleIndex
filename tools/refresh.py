"""Publish a short-lived, public sample for the static web app.

Only the scheduled region list goes out. No user accounts, visitor queries,
tracking parameters, raw HTML, application links or reports are inputs.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from collections import Counter
import argparse
import json
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))
import primary
import job_scan as scan


def regions(now):
    # Every four hours. Rotate through 50 states, DC and Puerto Rico over
    # 9 runs. Each location is a sample of the board's public first page.
    areas = ["Texas"] + [name for name in scan._STATES.values() if name != "Texas"]
    start = int(now.timestamp() // (4*3600)) * 6 % len(areas)
    return (areas + areas)[start:start+6]


def read(helper, provider, area):
    if provider != "linkedin":
        return primary.native_cards(helper, provider, "", area)
    jobs, error = primary._page(provider, primary.search_url(provider, "", area))
    seen = datetime.now(timezone.utc).isoformat(timespec="seconds")
    rows = []
    for job in jobs:
        date = job["posted"].isoformat() if job["posted"] else ""
        if not date and job.get("days"):
            date = job["days"][0].isoformat()
        rows.append(dict(provider=provider, title=job["title"], location=job["location"],
                         company=job["company"], url=job["url"], date=date, seen=seen))
    return rows, error


def collect(helper, provider, areas):
    results = []
    for n, area in enumerate(areas):
        if n:
            time.sleep(6)
        rows, error = read(helper, provider, area)
        print(f"{primary.NAMES[provider]} · {area} · {len(rows)}", error, flush=True)
        results.extend(rows)
        if error and not error.startswith("No readable"):
            # Do not keep querying a site that has refused the request.
            break
    return results


def serialize(rows, now):
    ordered = sorted(primary.public_cards(rows, now), key=lambda item:item["seen"], reverse=True)
    chunks = []
    size = 50
    for row in ordered[:6000]:
        encoded = json.dumps(row, ensure_ascii=False, separators=(",", ":")).encode()
        size += len(encoded)+2
        if size > primary.INDEX_LIMIT:
            break
        chunks.append(encoded)
    return b'{"version":1,"rows":[\n' + b',\n'.join(chunks) + b'\n]}\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("helper", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--previous", type=Path, help="Local seed or prior public index")
    parser.add_argument("--areas", nargs="+", choices=list(scan._STATES.values()))
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    areas = args.areas or regions(now)
    if args.previous:
        prior = json.loads(args.previous.read_bytes())["rows"]
    else:
        prior = primary.recent_index()
    if not args.helper.is_file():
        raise SystemExit("Build the public board reader first.")
    fresh = []
    with ThreadPoolExecutor(max_workers=3) as pool:
        for batch in pool.map(lambda source: collect(args.helper.resolve(),source,areas), primary.NAMES):
            fresh.extend(batch)
    if not fresh:
        raise SystemExit("No boards reported. Keeping the previous index and original observation times.")
    payload = serialize(fresh + prior, datetime.now(timezone.utc))
    saved = json.loads(payload)["rows"]
    if not saved:
        raise SystemExit("No verified job links")
    args.output.write_bytes(payload)
    print("New page counts", dict(Counter(r["provider"] for r in fresh)))
    print("Rolling index", dict(Counter(r["provider"] for r in saved)))


if __name__ == "__main__":
    main()
