# RoleIndex help

[Get the app](../README.md#get-the-app) · [First search](#first-search) · [Reports](#reports) · [Optional browser helper](#optional-browser-helper)

## Search in your browser

[Open RoleIndex](https://realchrishack.github.io/RoleIndex/) → Enter a title → Choose a city or state → **Search jobs**. No installation or account needed.

- Pick a US city from the suggestions to set a radius. Choose **Any date** to include undated jobs.
- Select the board count to see which employers responded. Retry any unavailable boards.
- Select a job → **View job** to check the original. Use the bookmark to keep it in **Saved jobs** on this browser.
- **Download report** saves a web page you can open later. Clearing site data removes bookmarks.

## Connect job boards

**In your browser** → Enter a title and location → **Add Indeed, Glassdoor & LinkedIn**. Pick either option.

- **Without installation** → Open a board → Check its location → Copy the results with links → Paste into RoleIndex. If the links or formatting are missing, save the results as HTML and choose **Open HTML**.
- **Chrome or Brave on desktop** → [Download RoleIndex Boards](https://github.com/realchrishack/RoleIndex/releases/download/v0.4.0/RoleIndex-Boards-0.4.0.zip) → Unzip → **Manage extensions** → **Developer mode** → **Load unpacked** → Choose the folder containing `manifest.json`. Reload RoleIndex → **Add Indeed, Glassdoor & LinkedIn** → **Search all three**.

Check the location on each tab, especially Glassdoor. If needed, sign in or load another page → **Read tabs again**. Use **Any date** for jobs without dates.

**Desktop app** → **Find jobs** checks the first page from each selected board. If a board blocks the request, choose **Add results** → Select saved HTML or a file from **Export for desktop** in the web app → **Find jobs**.

Board searches send your title and location to each site. Clear the desktop checkbox to keep those filters local. Only use extensions you trust. [How results are counted](Reference.md#job-board-results)

## Install on an Apple silicon Mac

[Download the Mac app](https://github.com/realchrishack/RoleIndex/releases/download/v0.4.0/RoleIndex-Mac-0.4.0.zip) → Unzip → Drag **RoleIndex** to **Applications** → Open it.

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

RoleIndex checks 49 employer boards on Greenhouse and Ashby. [Connect Indeed, Glassdoor and LinkedIn](#connect-job-boards) to include their readable listings. Check individual board counts to see what came through.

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
