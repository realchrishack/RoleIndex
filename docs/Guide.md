# RoleIndex help

[Get the app](../README.md#get-the-app) · [First search](#first-search) · [Reports](#reports) · [Optional browser helper](#optional-browser-helper)

## Install on an Apple silicon Mac

Open the package → Install → Finder → Go → Home → Applications → **RoleIndex**.

Python is included. This preview installer is unsigned and hasn't been notarized by Apple. If macOS blocks it, use the ZIP. Keep your security settings in place.

## Open the ZIP

Install [desktop Python 3.9 or newer](https://www.python.org/downloads/) with Tk 8.6 or newer. Extract the whole ZIP, then open the **app** folder.

- **Windows** → Double-click **Start on Windows.bat**.
- **Mac** → Double-click **Start on Mac.command**.
- **Linux** → Open a terminal in **app** → Run `python3 -IB launchpad.py`.

Leave the terminal open during your search. [Trouble starting?](Reference.md#running-from-the-source-zip)

## First search

**Job title or keywords** → **City & radius** or **Entire state** → **Find jobs**.

Try "Product Designer" → Seattle, WA → 25 mi → Hybrid → 7 days. Leave the location blank to search everywhere.

**Results** → Select a company to preview a role → **View job** to open the listing. If you see **Open application**, it goes straight to the employer's form.

## Reports

**Open report** → Check the dates and locations → **Source coverage** shows which boards responded. Confirm details on the original posting before applying.

**Saved reports** → Open an earlier search. Reports stay on your computer. The ZIP saves them in `app/Reports`. The installed Mac app uses the original `~/Live Job Scan Reports` folder.

## Search coverage

RoleIndex checks 49 employer boards on Greenhouse and Ashby. Remote searches also check Remotive, whose listings have a 24-hour delay. LinkedIn, Indeed and Glassdoor are outside this search.

**Add employers** → Open **Tools → Edit extra employers** on the installed Mac app, or edit [app/boards.txt](../app/boards.txt) in the ZIP. Add one public Greenhouse or Ashby posting per line → Save → Run another search.

## Optional browser helper

You can search and open jobs without the helper. It fills blank contact fields you select on supported forms.

1. **Chrome or Brave** → **Manage extensions** → **Developer mode** → **Load unpacked** → Choose the [browser](../browser) folder. On the installed Mac app, first choose **Tools → Set up optional browser helper**.
2. Enter the details you want to reuse → **Turn on application help**.
3. Open the employer's form → **RoleIndex** → **Check form** → Review the fields → **Fill selected**.

The employer may receive the details immediately. Review your application before sending it once. Check for a confirmation before trying again.

To clear the helper's copy, select **Edit or clear my details** → **Turn off and clear details**.

[More on filters, privacy and advanced options](Reference.md) · [Place data](PLACES.md)
