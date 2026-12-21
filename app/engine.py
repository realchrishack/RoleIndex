"""Shared data for the desktop window. Public board results and employer feeds are filtered locally."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from html import unescape
from pathlib import Path

import job_scan as scan
import primary


ROOT = Path(__file__).resolve().parent
INSTALLED = (ROOT / "installed.flag").is_file()


def data_folder():
    return Path.home() / "Live Job Scan" if INSTALLED else ROOT


STATE_NAMES = tuple(sorted(scan._STATES.values()))
days_to_hours = scan.days_to_hours


def company_names():
    """Combine the offline suggestions with configured employers."""
    names = [company for group in scan.BOARDS.values() for company in group.values()]
    try:
        names.extend((ROOT / "companies.txt").read_text(encoding="utf-8").splitlines())
    except OSError:
        pass
    return sorted({n.strip() for n in names if n.strip()}, key=str.casefold)


def suggest(text):
    return scan.city_index(download=False).suggest(text)


def get_area(place, miles, extras="", state=""):
    area = scan.Area(place, miles, extras, state=state)
    return {"label": area.label, "places": area.places, "warning": area.warning}


def job_info(group, args, now):
    # Keep links that belong to this exact listing, never a sibling's application form.
    job = group[0]
    direct = scan.safe_link(job.get("apply_url"))
    if job["held"] or job["date_state"] == "conflicting" or direct == job["url"]:
        direct = ""
    stamp = job.get("posted")
    location = job["location"] or "Location unclear"
    if job.get("area_name") and job["area_name"] not in location and " / " in location:
        location = job["area_name"] + " · other locations in report"
    reason = unescape(scan.review_reason(group, args))
    if len(group) > 1:
        reason += " See the report for all " + str(len(group)) + " listing links."
    return {
        "title": job["title"], "company": job["company"] or "Employer unclear",
        "location": location, "distance": scan.distance_text(job), "miles": job.get("miles"),
        "workplace": job["mode"], "date": scan.evidence(job, now, True),
        "pay": job["pay"], "reason": reason, "summary": job.get("summary", ""),
        "url": "" if job["held"] else job["url"], "apply_url": direct,
        "held": job["held"], "recent": job["date_state"] == "in window",
        "remote_check": job.get("remote_check", ""),
        "timestamp": stamp.timestamp() if stamp else None,
    }


def report_folders():
    if INSTALLED:
        return (Path.home() / "Live Job Scan Reports",)
    return (ROOT / "Reports", Path.home() / "Live Job Scan Reports")


def saved_reports():
    for folder in report_folders():
        try:
            if folder.is_dir() and any(path.is_file() for path in folder.glob("Job-Search-*.html")):
                return folder
        except OSError:
            continue
    return None


def write_report(page, now):
    name = now.strftime("Job-Search-%Y%m%d-%H%M%S-%f.html")
    for folder in report_folders():
        try:
            folder.mkdir(mode=0o700, exist_ok=True)
            path = folder / name
            with open(path, "x", encoding="utf-8", opener=scan.private_create) as report:
                report.write(page)
            return str(path.resolve())
        except OSError:
            continue
    raise OSError("Could not save your report. Check the free space and folder permissions on your computer.")


def search(role, place, miles, extras, workplace, hours, exclude, progress=lambda message: None, state="", include_boards=False, cards=()):
    area = scan.Area(place, miles, extras, state=state)
    if hours is not None and (type(hours) is not int or not 1 <= hours <= 87600):
        raise ValueError("Please choose a time window.")
    args = argparse.Namespace(role=role.strip(), location=place.strip(), area=area, radius=miles, also=extras.strip(),
                              workplace=workplace, hours=hours, exclude_company=exclude, state=area.state,
                              history=None, limit=None)
    scan.screen([], args, datetime.now().astimezone())
    custom = data_folder() / "boards.txt"
    boards = scan.search_boards(workplace, added=scan.extra_boards(custom) if custom.exists() else [])
    extra = {key: {} for key in primary.NAMES}
    for job in cards:
        extra[job["primary"]][scan.listing_id(job)] = job
    added = [("primary", key) for key in primary.NAMES if include_boards or extra[key]]
    boards.extend(added)
    args.primary_boards = bool(added)
    label = "job boards" if added or scan.REMOTIVE in boards else "employer boards"
    progress(f"Checking {len(boards)} {label}…")
    # As each source finishes, update the window. Restore board order for the report.
    def read(board):
        source, key = board
        if source != "primary":
            return scan.fetch(board)
        found, error = primary.fetch(key, role.strip(), area.state or place.strip()) if include_boards else ([], "")
        jobs = dict(extra[key])
        jobs.update((scan.listing_id(job),job) for job in found)
        if extra[key]:
            file_sources[key] = "file + page" if found else "file only"
        return list(jobs.values()), "" if jobs else error

    file_sources = {}
    received = {}
    with ThreadPoolExecutor(max_workers=5) as pool:
        requests = {pool.submit(read, board): board for board in sorted(boards, key=lambda b: b[0] != "primary")}
        for ready in as_completed(requests):
            board = requests[ready]
            try:
                received[board] = ready.result()
            except (OSError, ValueError, scan.HTTPException):
                received[board] = [], "could not read this board"
            progress(f"Checked {len(received)} of {len(boards)} {label}")
    # A refused request need not leave the user with an empty board.
    # Retrieve one shared snapshot without sending keywords or location.
    missing = {key for board, key in added if include_boards and received[board, key][1]}
    if missing:
        try:
            recent = primary.recent_index()
        except (OSError, ValueError, scan.HTTPException, RecursionError):
            recent = []
        for key in missing:
            cards_for_board = [card for card in recent if card["provider"] == key]
            if not cards_for_board:
                continue
            latest = max(scan.timestamp(card["seen"]) for card in cards_for_board).astimezone()
            file_sources[key] = "index · " + latest.strftime("%b %d %H:%M %Z")
            received["primary", key] = ([primary.from_card(card) for card in cards_for_board], "")
    rows, coverage = [], []
    for board in boards:
        source, slug = board
        jobs, error = received[board]
        if source == "primary":
            name = primary.NAMES[slug]
            if slug in file_sources:
                name += " (" + file_sources[slug] + ")"
        else:
            name = scan.source_label(source, slug)
        coverage.append((name, len(jobs), error))
        rows.extend(jobs)
    failed = sum(bool(error) for _, _, error in coverage)
    if failed == len(boards):
        errors = sorted({error for _, _, error in coverage if error})
        raise OSError(f"No {label} responded. All {failed} feeds failed " +
                      "(" + ", ".join(errors) + "). Check your connection and try again. No report was created.")
    progress("Grouping jobs and saving your report…")
    now = datetime.now().astimezone()
    audit = []
    groups, _counts = scan.screen(rows, args, now, audit=audit)
    report = write_report(scan.report(groups, _counts, coverage, now, args, audit), now)
    warning = area.warning
    if failed:
        first = next((name, error) for name, _, error in coverage if error)
        warning = (f"{failed} of {len(boards)} boards unavailable. {first[0]} ({first[1]}). "
                   "See Source coverage in the report. " + warning)
    board_stats = []
    for _, key in added:
        found, error = received[("primary",key)]
        matches = sum(any(item.get("primary")==key for item in group) for group in groups)
        info = "unavailable" if error else f"{matches} matching / {len(found)} read"
        if key in file_sources:
            info += " (" + file_sources[key] + ")"
        board_stats.append(primary.NAMES[key] + " " + info)
    if added and failed:
        warning = f"{failed} sources unavailable. See Source coverage for details. " + area.warning
    if any(v.startswith("index") for v in file_sources.values()):
        warning = (warning + " Live access limited. Indexed boards show a recent US sample.").strip()
    lookback = "Any date" if hours is None else f"Last {hours} hours"
    if hours and hours % 24 == 0:
        lookback = "Last " + scan.plural(hours // 24, "day")
    criteria = [role.strip() or "All titles", area.label, workplace or "Any work setup", lookback]
    if exclude:
        criteria.append(scan.plural(len(scan.excluded_companies(exclude)), "company", "companies") + " skipped")
    return {"state": area.state, "jobs": [job_info(g, args, now) for g in groups], "criteria": "   ·   ".join(criteria),
            "report": report, "sources": len(boards), "failed": failed, "records": len(rows),
            "warning": warning.strip(), "board_stats": "   ·   ".join(board_stats)}
