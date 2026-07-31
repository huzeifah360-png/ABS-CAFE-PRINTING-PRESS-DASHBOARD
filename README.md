# ABS Café & Printing Press — Monthly Financial Dashboard

## How to open it
Double-click `index.html` (or open it in Chrome/Edge/Firefox). Requires an internet
connection the **first** time you open it — the dashboard loads Bootstrap, Chart.js,
DataTables, SheetJS, and Font Awesome from public CDNs so the three files stay small
and easy to update. Your browser caches them after that first load. If you need a
version that works with **zero** internet access ever (e.g. an offline PC), let me
know and I'll vendor the library files into the `assets/` folder instead.

## Uploading your workbook
Drag your `.xlsx` (or `.xls`) file onto the upload panel, or click "browse your files."
The parser is built around your actual template:

- One sheet per month (sheet name = month, e.g. "October")
- A header row with `DATE`, `DAILY AMOUNT`, `EXP.`
- Profit-share labels (`Shop`, `Manager`, `School/Islamiyah`, `Staff`) anywhere on the
  sheet, with the value in the next cell to the right
- "Grand Total" and "Remaining Amount" rows below the daily data

Re-uploading a file (each new month) instantly refreshes every KPI, chart, and table —
no page reload needed.

## Profit sharing
The dashboard reads Shop / Manager / School / Staff straight from your workbook
whenever a value is present. If a month is missing one (a brand-new blank sheet, for
example), it recalculates from that month's Remaining Balance using the split
percentages in **Settings → Profit Split** (20/20/30/30 by default).

## Known quirk in the sample file
A few of your blank month sheets (November onward) still show October's dates in the
`DATE` column — looks like a copy-pasted template that wasn't updated yet. The parser
doesn't rely on that column for grouping (it uses the sheet name + row position
instead), so this doesn't cause any incorrect figures — those months just correctly
show "No Record Found For This Month" until you fill them in.

## Notes
- All data is processed in your browser — nothing is uploaded anywhere.
- Theme/settings choices reset when you reopen the file (no browser storage is used).
