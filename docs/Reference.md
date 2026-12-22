# RoleIndex reference

[Back to the short guide](Guide.md)

## Open RoleIndex

[Open the web app](https://realchrishack.github.io/RoleIndex/) to browse 49 employer feeds and a rotating US sample from Indeed and Glassdoor. Your browser requests the feeds directly from Ashby and Greenhouse and may request details when you open a listing. The app can reuse these feeds and the sample for five minutes. Select **Search jobs** to start a [live LinkedIn search](#job-board-results).

If you see few matches, clear the location or choose **Any date**. A US city radius uses straight-line distances. Downloaded HTML reports include links, your search criteria and board coverage. The desktop app adds custom boards, extra location checks and a local report history.

The standalone Apple silicon app includes Python. Unzip and move RoleIndex into Applications. This build has an ad hoc signature and no Apple notarization. Use the browser version if macOS blocks it.

If you used Live Job Scan, RoleIndex keeps your installed app’s employer list in `~/Live Job Scan` and your reports in `~/Live Job Scan Reports`. If you run from source, keep your original `Reports` folder and any changes you made to `boards.txt` when switching to a new download.

## Running from the source ZIP

If the launcher doesn't open, check that you extracted the ZIP and installed [Python 3.9 or newer](https://www.python.org/downloads/). Open a terminal inside the extracted `app` folder containing `job_scan.py`. Run all search commands below from that folder. On a Mac you can type `cd` followed by a space, drag the extracted folder into Terminal and press Return. On Windows open the folder, type `cmd` in File Explorer's address bar and press Enter. Only run code from sources you trust.

**Mac or Linux**

    python3 -IB launchpad.py

**Windows**

    py -3 -IB launchpad.py

If Windows can't find `py`, try `python` instead of `py -3`. On Windows, replace `python3` in later examples with `py -3` or `python`.

The launchpad needs Tk 8.6 or newer. To check, run `python3 -m tkinter`. If the small test window doesn't open, install the desktop version of Python with Tcl/Tk. On Linux, use your distribution's Tk package for Python 3. If you only need a report, you can run `python3 -IB job_scan.py --ask` without Tk.

## Search an entire state

Select **Entire state**, then choose a US state, the District of Columbia or Puerto Rico. The state selection replaces all city and distance filters. Switching back restores those city settings. State codes and full state names are matched. If only a city matches, confirm the state before you apply. Choose **Remote** with a state to include nationwide US remote leads. **Eligibility** shows dated listings that still need a state or work setup check. Listings with uncertain dates stay under **Verify date**. An explicit invitation for candidates in your state can appear here even if the main location names a different state. The scanner checks common state exclusions when text is available. Read each listing for additional residence, time-zone and travel requirements.

## Filter by company

Select **Companies to skip**. Search by name, check multiple companies and use **Selected only** to review your choices. **Add** includes a custom company and **Clear all** removes all your choices. Select **Done** to return to the search. The selections stay in memory during this session.

The offline [suggestion file](../app/companies.txt) contains 500 US company names sorted alphabetically from the [2026 Fortune 500](https://fortune.com/ranking/fortune500/), checked against the [Best Firms company table](https://www.bestfirms.org/fortune-500-companies-list/) on December 18, 2026. The menu also includes the scanner’s built-in employers. Starting a new session selects none of them.

Filtering uses the full employer name. Capitalization, punctuation and common endings such as Inc., LLC and Corp. are normalized. Different brands and subsidiaries may need separate selections. Skipped jobs stay in the full source index for transparency. These suggestions do not expand the list of employer feeds.

## Search nearby

Enter a US city and state, such as **Philadelphia, PA**. Select a matching place if the app shows a list. The radius starts at 25 miles. Check the list of nearby places before selecting **Find jobs**. Enter extra cities separated by a semicolon to include them by name regardless of distance. To search around two places, enter both in the main field, for example `Philadelphia, PA; Wilmington, DE`.

Distances use [Census place coordinates](PLACES.md). The program compares advertised place names to cities within the circle. It cannot measure the distance to the actual office. It may miss a neighborhood, abbreviation or region that doesn't name a city. Near a border, the list can include places in another state. Check ambiguous locations before applying. **City only** uses text matching and can also search regions. With no location or extra cities, all locations are eligible.

The ZIP includes the place list. No location lookup is sent to a map provider. If you run just the standalone script with a radius, it can download and cache the national Census file when needed. For offline imports, keep `places.csv` next to the script or omit the radius.

## Finding better matches

- **Too few results?** Try one title word, increase the radius, leave the location blank or raise **Posted within** up to 90 days. Separate title alternatives with commas. A remote job may list a country instead of your city.
- **Too many results?** Enter a more specific phrase. For companies to skip, enter complete names as shown in the results. Different spellings may need separate entries.
- **Missing a company?** Add its public job or board link to `boards.txt`. Use a link beginning with `https://jobs.ashbyhq.com/`, `https://job-boards.greenhouse.io/` or `https://boards.greenhouse.io/` followed by the company's board name. Only the board name is used. Keep a personal copy outside any folder you publish.
- **A board failed?** Check the report, then try again later. A source may be unavailable, too large to process or using an unexpected format. A company may have moved to a different board. Never count a failed source as an empty board.
- **The browser didn't open?** Copy the displayed job link into your preferred browser. If your default browser doesn't have the optional helper, copy the link into the browser where you installed it.

## More ways to run a scan

    python3 job_scan.py --state PA --days 90
    python3 job_scan.py --state "New Jersey" --days 30 --limit 1000
    python3 job_scan.py --location "Philadelphia, PA" --radius 25 --days 4
    python3 job_scan.py --location "Philadelphia, PA" --radius 10 --also "Wilmington, DE" --all
    python3 job_scan.py --guided --all
    python3 job_scan.py --hours all --all
    python3 job_scan.py --role "engineer,designer" --hours 96 --all
    python3 job_scan.py --hours 24 --limit 100 --workplace hybrid,remote
    python3 job_scan.py --board ashby:linear --board greenhouse:rocketlab
    python3 job_scan.py --help

In the terminal, omit `--radius` for a text-only location search. Use `--radius` with a number from 1 to 250 for nearby places. `--also` adds places by name. These flags are optional.

`--guided` adds terminal questions and an option to open a selected job. The default lookback is 4 days (96 hours). Use `--days` for 1 to 90 whole days or `--hours` to specify hours. The command line still accepts `--hours all` for any date. All matching groups appear by default. `--all` is optional. Use `--limit` and a positive whole number to cap the display. The complete source index remains available. A 90-day search covers available postings only. It cannot recover removed listings. The scanner reads the full response from each configured board up to 48 MiB per response and flags larger responses as failed. The site controls what it returns.

Use `--boards-file boards.txt` to add employers. Each `--board` selects one employer instead of the built-in list. Repeat it for more. Use `--exclude-company` with comma-separated full names to skip employers.

## Read the report

On the desktop, click a company or location to read a preview. Open the original posting from the table title, the card title or **View job**. The report also links eligible role titles. If the listing supplies a description, the scanner looks for job duties or an overview and selects up to 260 characters of plain text. It leaves the excerpt blank when no usable description is available. The employer page has the full details.

- **Start at the top.** The count of listing links covers all distinct URLs or job IDs before filters. The highlighted roles give you a place to start. Explicit reviewer choices come first when supplied. Otherwise the report favors dated listings and direct application links. A highlight never guarantees a match.
- **Dated roles.** Check the date, employer, location and notes. Review an application through its source link. **Apply** goes to a separate application page if the source supplies one. **Employer page** opens an additional employer link from an import. Confirm the destination before sharing information.
- **Dates to verify.** The first 15 leads appear in the table. Expand the remaining leads if available. Confirm posting dates, eligibility and workplace requirements. The report can show an explicitly supplied explanation or flag missing and uncertain information itself.
- **Source coverage.** Date categories add up to the number of distinct listing links. Closures are counted separately and can overlap any date category. Open the individual results for failed boards or empty feeds. The scanner does not check every link individually.
- **Source links.** Expand a board for the full index, including filtered, older, closed and excluded listings. Repeated board IDs count once. Matching group numbers indicate possible copies. A terminal report limit applies to the main review tables and terminal list. The desktop app shows all matching groups. The index remains complete.
- **Application history.** A previous record can trigger a hold. Check the reason and find a receipt before trying again. A previous sighting is not proof of submission.

The report only calls a job a verified match if a recent review explicitly confirms that status. Without review data, it shows roles to review. A filter match or a score never substitutes for a review. Keep reports private because they may reflect your search, notes and history.

## Optional local files

Keep these files private. Use UTF-8, a JSON array of objects or one JSON object per line, up to 12 MB per file. No sample jobs or personal data are provided.

### Add listings

    python3 job_scan.py --web-json jobs.json
    python3 job_scan.py --web-json jobs.json --web-only --hours 24 --output review.html

The first command also checks live employer boards. The second runs offline. Choose a new output filename each time. To replay a historical review, use `--web-only` with `--as-of` and its original ISO date and time, including a UTC offset. The report labels it a saved snapshot. Omit this setting for a current search. The optional `--label` changes only the heading.

| Field | What to enter |
| --- | --- |
| `title`, `url` | Required title and direct public HTTPS job link. The alias `label` also works for title. |
| `company`, `req` | Employer and requisition number as text, if known. The alias `org` also works for company. |
| `location`, `workplace`, `pay` | Worksite, on-site/hybrid/remote and employer pay text. Omit unknowns. |
| `posted_at` | Posting or repost timestamp in ISO 8601 with a UTC offset. An edit time alone does not count. |
| `posted_day`, `posted_days`, `date_conflict` | For a known calendar day use YYYY-MM-DD in the report time zone, or a list of such days. Only a whole day inside the window qualifies. Set the conflict flag to true if sources disagree. |
| `apply_url`, `official` | Public HTTPS application or employer page. Never enter private invitations or sign-in links. Keep `url` for the original listing. |
| `summary`, `description` | Optional public job description. The report can display an excerpt. Keep personal notes out of these fields. |
| `source_group` | Optional unique group label shared only by copies of one job. Without this field the scanner uses requisition numbers or employer, title and location to suggest groups. |
| `public_reason`, `review_order` | Optional text explicitly intended for the report and a positive integer for review priority. The report leaves unrelated private review and notes fields out. |
| `verified_match` | Supply true only after checking the opening, requirements and applicant fit. Requires a valid `checked` time within the previous 24 hours, date evidence in the window, a known employer and no hold. |
| `checked`, `event`, `source`, `hours_ago` | For relative ages on a live ad, provide observation time with offset, Posted or Reposted, source name and the displayed whole hours. Borderline ages need rechecking. Cached ages are ignored. |
| `closed`, `hold`, `index_only` | Optional JSON booleans. Closed and index-only listings appear in the source index. Holds stay in review without a separate application shortcut. |
| `parts` | Optional array of five reviewer judgments from 0 to 10, in the order shown below. |

If you supply ratings for duties, mandatory qualifications, function, industry and scope, the script uses relative weights of 30, 20, 15, 10 and 10, normalized to 100. Missing ratings stay blank. This estimate does not predict an interview or override a requirement. The scanner does not read your résumé.

### Check your own application history

    python3 job_scan.py --history history.jsonl --web-json jobs.json

Include only previously submitted or unresolved applications. Each record needs a public `url` or both `company` and `req`. Include `title` for possible employer and title matches. No database is required. The report cannot detect applications missing from your file.

### Measure interview invitations

    python3 job_scan.py --outcomes outcomes.jsonl

This offline command prints aggregate JSON. Supply a private `application_key`, `first_source`, `role_family`, `fit_band`, `submitted_at`, `employer_receipt` and optionally `screen_invited_at`. Use timestamps with offsets. Only a literal JSON `true` for a verified receipt counts. Never include the actual receipt. Each key counts once. A first invitation within 30 days counts after the full observation period. Newer applications remain pending. A null rate means there is no mature cohort yet.


## Application help and privacy

The optional extension fills selected blank contact fields in a supported form on the active tab. Open the application in its own tab. Embedded forms, custom employer domains and some forms with more than one step may need manual entry. For a separate send option, the helper looks for a single visible final submission button in a standard form that posts to the same site. If the form changes, check it again. The review expires after 90 seconds. The helper never handles a whole queue.

Review your records first. The helper remembers its own send attempts during this session only. It cannot confirm that the employer received an application or track manual applications across sessions. There is no automatic transfer to a history file. If you're unsure, look for a confirmation or check your applicant account before sending anything else.

To remove the extension, open **Manage extensions**, find **RoleIndex** and choose **Remove**. You can still run Python.

Both apps request public feeds from [Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api) and [Greenhouse](https://developers.greenhouse.io/job-board.html). Sites and hosting providers receive normal request information such as your network address. The web app sends [LinkedIn search criteria](#job-board-results) through the RoleIndex service. With job boards enabled, the desktop app sends your title and location directly to Indeed, Glassdoor and LinkedIn. Its filters and report history stay on your device.

Keep private reports, board lists, imports, résumés, passwords and sign-in links out of public folders. Share the original clean download.

## Optional AI instructions

If you already have an assistant that can execute Python with internet access, you can attach just the original `job_scan.py` in a private chat and ask it to inspect the file, run `python3 job_scan.py --prompt` and follow the printed instructions to run a real scan. That command alone prints instructions. A hosted service has its own privacy rules and may charge for access. No AI service is required for local use.

## Offline checks for contributors

From the repository root, run the Python tests with Python 3.9 or newer. The JavaScript tests use a current version of Node.js. Neither suite connects to employers.

    python3 -B -m unittest discover -v
    node --test tests/*.test.js tests/*.test.mjs

To try the web app locally, run `python3 -m http.server 8000 --bind 127.0.0.1` at the repository root and open `http://127.0.0.1:8000/`. Opening the app requests live listings.

The isolated inputs under tests exercise logic only. They never supply search results. The optional offline test page is separate from the installable extension. These checks cannot establish whether an employer's current form works with the helper.


## Job board results

**LinkedIn on the web** → **Search jobs** and **Refresh sources** send your keywords, location, work setup, date range and city radius to the RoleIndex service. It uses [JobSpy](https://github.com/speedyapply/JobSpy) to search public LinkedIn listings. A blank location defaults to the United States for LinkedIn. Results arrive one page at a time. **Retrieved** counts distinct readable LinkedIn job IDs. **Filtered out** includes jobs outside your filters and grouped copies. **Matches** counts the live results left. Board totals may also include listings you added. **Remaining** stays unknown until the public search ends.

**Search limits** → RoleIndex pauses between pages and slows down when pages overlap. It keeps previous results if you stop, a page fails, LinkedIn limits access, two pages in a row add no new IDs, or JobSpy reaches its 1,000-position public search window. After a rate limit, **Resume** continues from the interrupted page once the wait ends. A finished public search can differ from a signed-in search. A job’s work setup may come from the LinkedIn search filter. Confirm it on the original posting.

Changing the work setup, date range or radius repeats an active search. Editing the title or location clears the live results until you search again. The service does not save queries or results. Bookmarks, company exclusions and imported listings stay in your browser.

**LinkedIn status** → The free hosting service can take time to start after a period of inactivity. Check **Job boards** for **Live**, **Partial results**, **Rate limited**, **Timed out** or **Unavailable**. If the search fails, try again later or select **LinkedIn** to search there. Other sources and your imports remain available.

**Indeed and Glassdoor on the web** → Your browser downloads a [shared public index](https://github.com/realchrishack/RoleIndex/blob/public-index/listings.json) without sending your search terms. The web app uses only the Indeed and Glassdoor listings from this file. A [scheduled task](../.github/workflows/refresh.yml) checks the first public results page for a rotating selection of US states, DC and Puerto Rico every four hours. Updates can be delayed or blocked. Listings expire from the sample 72 hours after collection. Check the posting date separately.

**Mac** → With **Indeed, Glassdoor & LinkedIn** checked, the packaged app sends your title and location directly to each board. Indeed and Glassdoor use temporary, read-only WebKit windows with separate storage. Glassdoor searches the state when a US state code is available. RoleIndex applies your city or radius locally. LinkedIn can return up to two additional guest pages. If a board is unavailable, the Mac app can show listings from the shared index for any of the three boards. Look for **index** and a timestamp in the report. Source builds without the native component try regular web requests.

**Optional extra results** → **More options** on the website lets you paste cards or open files. In the Mac app use **Import (optional)**. For the optional [Chrome or Brave connector](https://github.com/realchrishack/RoleIndex/releases/download/v0.5.0/RoleIndex-Boards-0.5.0.zip), extract the ZIP → **Manage extensions** → **Developer mode** → **Load unpacked** → Select the folder. Reload RoleIndex to choose when to open and read results tabs. The connector keeps tab IDs in session storage. It is separate from the application helper.

- **Read** counts job links before filters. **Matching** includes jobs shared with other boards. A search link, sign-in prompt or a site's estimated total never adds a listing.
- **Total** counts groups after filters. RoleIndex compares listing IDs and groups similar titles at the same employer and location. Different employer requisitions stay separate. A group can contain different openings, so compare the links.
- **Dates** can be missing. The browser starts on **Any date**. A time filter requires dates. Desktop flags uncertain dates for review. Saved HTML with relative ages cannot establish a posting date.
- **Coverage** depends on the cards loaded. Confirm each board's location and check the original posting. Imported cards stay in memory until cleared or the app closes. Keep downloaded pages, exports and reports private.

The desktop LinkedIn search follows the [JobSpy public search workflow](https://github.com/speedyapply/JobSpy/blob/c1be997b61d6acefec8328f5f56c968ceef7e28a/jobspy/linkedin/__init__.py). RoleIndex also reads JobSpy CSV and JSON exports with up to 3,000 jobs per file. Only individual links to the three boards with a title and employer qualify. No JobSpy installation is required.

## Remote searches

Select Entire state and Remote to see state listings alongside a separate group of national and worldwide leads. Review the lettered state lists, travel, office visits and training in each posting. A title search still looks at titles. Enter multiple phrases separated by commas to cover related work. A state name in a pay disclosure does not establish eligibility.

The default Remote-only scan also reads the [Remotive public feed](https://remotive.com). The feed has a 24-hour delay and a local cache of up to six hours in `~/.live-job-scan/remotive.json`. Only public listings go in this cache. Click a Remotive job link to check the full listing. Remotive dates are board dates. Explicit command-line `--board` selections and `--web-only` skip Remotive. The desktop app filters Remotive listings locally.

This is a search of participating sources. The Fortune 500 suggestions are exclusions only. Check individual sources for outages and missing dates.
