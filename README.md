<a name="live-job-scan"></a>
<h1 align="center"><img src="Live-Job-Scan-Icon.png" alt="" width="112" height="112"><br>RoleIndex</h1>

<p align="center">
  <strong>Search 49 employer job boards at once.</strong><br>
  Free for Mac, Windows and Linux. No account or subscription required.
</p>

<p align="center">
  <a href="#get-the-app"><strong>Get the app</strong></a> &nbsp;·&nbsp;
  <a href="Live-Job-Scan-Quick-Start.txt">Quick start</a> &nbsp;·&nbsp;
  <a href="GUIDE.md">User guide</a>
</p>

![RoleIndex on macOS showing 123 locations within 25 miles of Seattle for a hybrid Product Designer search.](Live-Job-Scan-Screenshot.png)

## Features

- **Preview your search area.** See which towns fall within your radius or search a whole state.
- **Narrow the list.** Filter by title, work setup and posting date. Skip employers you choose.
- **Compare openings.** Sort by date or distance, preview roles and open the original postings.
- **Save a local report.** See which boards responded and which listings need a date check.

## Get the app

[Version 0.2.1 and checksums](https://github.com/realchrishack/RoleIndex/releases/tag/v0.2.1) · By [@realchrishack](https://github.com/realchrishack)

**Apple silicon Mac** · [Download the Mac installer](https://github.com/realchrishack/RoleIndex/releases/download/v0.2.1/RoleIndex-Mac-0.2.1.pkg)

This preview includes Python. The installer is unsigned and has not been notarized by Apple. macOS may block it. If that happens, use the source download below. Keep your Mac’s security settings in place.

Open the package and complete installation. In Finder, choose **Go → Home → Applications**, then open **RoleIndex**. RoleIndex saves reports in **~/Live Job Scan Reports** so you can reopen earlier searches. To uninstall, quit and move the app to the Trash. Your reports stay on your Mac.

**Windows, Mac or Linux** · [Download the source ZIP](https://github.com/realchrishack/RoleIndex/releases/download/v0.2.1/RoleIndex-Source-0.2.1.zip)

Extract the entire ZIP. This version needs [desktop Python 3.9 or newer](https://www.python.org/downloads/) with Tk 8.6 or newer. Double-click **Start on Windows.bat** or **Start on Mac.command**. Leave the terminal open while you search. On Linux, run `python3 -IB launchpad.py` from the extracted directory. See the [launch guide](GUIDE.md) for help. The Windows launcher has not been tested on Windows for this preview.

## Run a search

1. **Choose where to search.** Use **City & radius** for nearby jobs, or **Entire state** to search a US state, DC or Puerto Rico. For a city search, choose **City only**, **10**, **25**, **50** or **100 miles**. The starting radius is 25 miles. Add any other cities you want. Leave both city fields blank for all locations.
2. **Set your filters.** Enter 1 to 90 in **Posted within**. It starts at 4 days. In **Companies to skip**, search for a name, check as many as you like and select **Done**. To add another employer, type its full name and select **Add**. Nothing is excluded by default.
3. **Select Find jobs.** Python checks the employer boards online. Click any column heading to sort. Click a company or location to preview the job. When the employer supplies a description, the app shows a short excerpt.
4. **Open a listing.** Click its role title, the title in the preview, or **View job**. All three open the same posting. **Open application** appears when there is a separate application form. You decide whether to apply.

## Read your report

Select **Open report**. The report separates dated roles from leads with unclear dates. The date filter applies to known dates. Verify undated leads before treating them as recent. Check pay, qualifications and the worksite. A **Check location** label means the listing needs a closer look. A town name can match places in several states. Follow a source link to read the posting. A date alone can't confirm the job is still open.

**Source coverage** shows which boards responded. Expand a board at the bottom for all its links, including closed listings and jobs set aside by your filters. Select **Saved reports** to revisit an earlier search. The source version saves HTML files in **Reports** or, if necessary, **Live Job Scan Reports** in your home folder.

## What the search covers

The checkbox list includes the [2026 Fortune 500](https://fortune.com/ranking/fortune500/) and built-in employers. These choices help filter results. Selecting a company does not add a source to search. See [filter details and sources](GUIDE.md#filter-by-company).

- Python checks 49 public employer boards on Ashby and Greenhouse. Remote-only searches also check [Remotive](https://remotive.com) for jobs from more companies. Remotive delays listings by 24 hours. The app caches its public feed locally for up to six hours. Both the desktop app and the script show all matching groups from responding boards by default. A longer lookback cannot recover jobs an employer removed. If every board fails, you'll see an error and no report.
- Add up to 100 more employers by pasting one public Greenhouse or Ashby job link per line into [boards.txt](boards.txt). In the installed Mac app, choose **Tools → Edit extra employers**. Save it and start another search. The default search doesn't automatically check LinkedIn, Indeed or Glassdoor.
- Distances are straight-line estimates between places, calculated on your computer using [US Census place data](PLACES.md). A radius includes nearby town names, even across state lines. Check the actual address and commute. Missing or regional locations can hide a job. To cast a wider net, try a search with the location blank.
- Select **Entire state** and **Remote** to include US remote leads. Check **Eligibility** for dated roles that need state or work setup confirmation. Review **Verify date** separately.
- Outside the US, choose **City only** and enter the advertised location. For remote roles, try a blank location and the **Remote** filter. Jobs with an unknown work setup remain visible for you to check.

## Optional application help

You can skip this section and still use the entire search.

1. Keep the extracted source folder on your computer. If you used the Mac installer, choose **Tools → Set up optional browser helper** to get the browser folder. In desktop Chrome or Brave, open **Extensions** and **Manage extensions**. Only install code you trust. Turn on **Developer mode**, select **Load unpacked** and choose the [browser](browser) folder.
2. In the new tab, enter only the contact details you want to reuse. Select **Turn on application help**. You can also get here through the extension menu.
3. When you choose a job, open the employer's application in that browser. Select **RoleIndex** in the extensions menu, then **Check form**. Review the fields, uncheck anything you want to skip and choose **Fill selected**. The site may receive those details immediately.
4. Attach your résumé, answer the remaining questions and check the whole application. You handle logins, verification, consent and signatures.
5. To send it, use the employer's submit button **once** or reopen the helper and choose **Review submission** if available. For the helper to send it, check the confirmation box and choose **Submit this application**. Always look for the employer's confirmation before trying again.

The helper is experimental. It recognizes some English-language forms on Greenhouse, Ashby and Lever. If it can't identify the form or final button, finish on the employer's site. It never sends a batch.

**Your privacy.** Search filters stay on your computer. The helper keeps your contact details for this browser session. Select **Edit or clear my details**, then **Turn off and clear details** to remove its copy. That won't erase data already shared with an employer. Keep your reports, application history and customized employer list private.

[Quick start](Live-Job-Scan-Quick-Start.txt) · [Running from a terminal, adding listings and troubleshooting](GUIDE.md)
