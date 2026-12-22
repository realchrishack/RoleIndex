# RoleIndex help

[Get the app](../README.md#get-the-app) · [First search](#first-search) · [Reports](#reports) · [Optional browser helper](#optional-browser-helper)

## Search in your browser

[Open RoleIndex](https://realchrishack.github.io/RoleIndex/) → Enter a title → Choose a city or state → **Search jobs**. No installation or account needed.

- Pick a US city from the suggestions to set a radius. Choose **Any date** to include undated jobs.
- Select the source count → **All 52** or **Job boards 3** → Pick a source to see its matches.
- Select a job → **View job** to check the original. Use the bookmark to keep it in **Saved jobs** on this browser.
- **Download report** saves a web page you can open later. Clearing site data removes bookmarks.

## Connect job boards

**Browser** → Select **Search jobs** to send your keywords, location and filters to the RoleIndex service. Watch the LinkedIn counts update as pages arrive. Choose **Stop** to keep the current matches or let the search finish. If LinkedIn pauses the search after a page loads, wait for **Resume** to become available. Choose **Refresh sources** or change the work setup, date range or radius to repeat an active search. Saved jobs and excluded companies stay in your browser.

The first LinkedIn search after a quiet period may take longer while the free hosting service starts up. If LinkedIn returns partial results or is unavailable, try again later or select **LinkedIn** under **Job boards** to search on the site. You can still browse employer listings and the rotating US sample from Indeed and Glassdoor.

**Mac app** → Leave **Indeed, Glassdoor & LinkedIn** checked → **Find jobs**. The app searches all three sites directly. It opens and closes temporary windows for Indeed and Glassdoor. If a site is unavailable, the app can show recent listings from the shared sample for any of the three boards.

**Coverage** → Select a board’s count to see matches or its name to search on that site. RoleIndex samples US locations every four hours. Listings leave the sample 72 hours after collection. Check the job posting for its publication date.

[Optional imports, extra searches and privacy](Reference.md#job-board-results)

## Install on an Apple silicon Mac

[Download the Mac app](https://github.com/realchrishack/RoleIndex/releases/download/v0.5.0/RoleIndex-Mac-0.5.0.zip) → Unzip → Drag **RoleIndex** to **Applications** → Open it.

Python is included. This build has no Apple Developer ID signature or notarization. If macOS blocks it, [open RoleIndex in your browser](https://realchrishack.github.io/RoleIndex/) and keep your security settings in place.

## Open the ZIP

For the source ZIP, install [desktop Python 3.9 or newer](https://www.python.org/downloads/) with Tk 8.6 or newer. Extract the whole ZIP, then open the **app** folder.

- **Windows** → Double-click **Start on Windows.bat**.
- **Mac** → Double-click **Start on Mac.command**.
- **Linux** → Open a terminal in **app** → Run `python3 -IB launchpad.py`.

Leave the terminal open during your search. [Trouble starting?](Reference.md#running-from-the-source-zip)

## First search

**Desktop app** → **Job title or keywords** → **City & radius** or **Entire state** → **Find jobs**.

Try "Product Designer" → Seattle, WA → 25 mi → Hybrid → 7 days. Leave the location blank to search everywhere.

**Results** → Select a company to preview a role → **View job** to open the listing. If you see **Open application**, it goes straight to the employer's form.

## Reports

**Desktop app** → **Open report** → Check the dates and locations → **Source coverage** shows which boards responded. Confirm details on the original posting before applying.

**Saved reports** → Open an earlier search. Reports stay on your computer. The source version saves them in `app/Reports`. The installed Mac app uses the original `~/Live Job Scan Reports` folder.

## Search coverage

RoleIndex checks 49 employer boards on Greenhouse and Ashby. [The three job boards](#connect-job-boards) contribute only listings RoleIndex could read. Check individual board counts to see what came through.

**Browser** → State searches look for the state name or abbreviation. **Remote** also includes US remote jobs. Check eligibility on the employer’s site.

**Desktop** → Results can include city names without a state, flagged **Check location**. Remote searches also check Remotive, whose listings have a 24-hour delay.

**Add employers** → Open **Tools → Edit extra employers** on the installed Mac app, or edit [app/boards.txt](../app/boards.txt) in the source ZIP. Add one public Greenhouse or Ashby posting per line → Save → Run another search.

## Optional browser helper

You can search and open jobs without the helper. It fills blank contact fields you select on supported forms.

1. **Chrome or Brave** → **Manage extensions** → **Developer mode** → **Load unpacked** → Choose the [browser](../browser) folder. On the installed Mac app, first choose **Tools → Set up optional browser helper**.
2. Enter the details you want to reuse → **Turn on application help**.
3. Open the employer's form → **RoleIndex** → **Check form** → Review the fields → **Fill selected**.

The employer may receive the details immediately. Review your application before sending it once. Check for a confirmation before trying again.

To clear the helper's copy, select **Edit or clear my details** → **Turn off and clear details**.

[More on filters, privacy and advanced options](Reference.md) · [Place data](PLACES.md)
