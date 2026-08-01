# ABS Café & Printing Press — Monthly Financial Dashboard

## Publishing an update (this is the important part)

The dashboard automatically loads whatever workbook sits at **`data/monthly-workbook.xlsx`**
inside this repo. To publish a new month for everyone who views the site:

1. In your GitHub repo, go to the `data/` folder (create it the first time).
2. Add or replace the file so it's named exactly `monthly-workbook.xlsx`.
3. Commit and push.
4. Within a few seconds of a viewer opening (or already having open) the site, they'll see
   the new figures — no upload button, no action needed on their end. Open tabs re-check
   every 5 minutes automatically; a fresh page load always gets the latest copy immediately.

That's it — GitHub Pages is just serving a static file, so there's no server, database, or
API key involved. The dashboard fetches it the same way it would fetch an image.

## The upload box on the dashboard itself
There isn't one anymore — publishing only happens through the `data/monthly-workbook.xlsx`
file in your repo, so there's no confusion about which copy is "the real one." If you want
to check the site is picking up a change without waiting for the 5-minute auto-check, use
the refresh icon in the top bar (or the "Check again" link on the waiting screen).

## Workbook format
One sheet per month (sheet name = month, e.g. "October"), with a header row containing
`DATE`, `DAILY AMOUNT`, `EXP.`, and the profit-share labels (`Shop`, `Manager`,
`School/Islamiyah`, `Staff`) placed anywhere on the sheet with the value in the next cell
to the right. "Grand Total" and "Remaining Amount" rows below the daily data are read the
same way. This matches your existing template exactly.

## Profit sharing
Read straight from the workbook whenever a value is present. If a month is missing one
(e.g. a brand-new blank sheet), it's recalculated from that month's Remaining Balance
using the split percentages in **Settings → Profit Split** (20/20/30/30 by default).

## First-time setup checklist
- [ ] Repo has a `data/` folder containing `monthly-workbook.xlsx`
- [ ] Site is served over `https://` (GitHub Pages does this automatically) — the auto-sync
      fetch needs a real web server, so double-clicking the HTML file locally won't find it
- [ ] `index.html`, `style.css`, and `script.js` are committed at the site root (or update
      the relative paths if you nest them in a subfolder)

## Other notes
- Requires internet the first time a browser opens the page (loads Bootstrap, Chart.js,
  DataTables, SheetJS, Font Awesome from public CDNs — then the browser caches them).
- All parsing happens in the visitor's browser; nothing is uploaded to any third party.
- Theme/settings choices reset on reload — no browser storage is used.
- Want the polling interval shorter/longer, or a different file path? Both are one-line
  changes at the top of `script.js` in the `SYNC_CONFIG` object.
