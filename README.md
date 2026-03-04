# Justice Epstein Bulk Downloader (Chrome Extension)

This extension opens from the Chrome toolbar and provides a UI to:

- Set a search term (for `keys=`)
- Configure max pages and download delay
- Start scraping with a button
- Watch live scrape/download progress

It targets:

- `https://www.justice.gov/epstein/search`

When you click **Scrape & Download**, it requests:

- `https://www.justice.gov/multimedia-search?keys=<term>&page=1...N`

It continues through pagination until pages are exhausted (or the configured page cap is reached), then downloads all unique `ORIGIN_FILE_URI` files.

## Install (Unpacked)

1. Open Chrome and go to `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select:
   - `/Users/garethwright/repos/chromeEpstienDownloader`

## Use

1. Open `https://www.justice.gov/epstein/search` in the active tab.
2. Click the extension icon.
3. Enter a search term and click **Scrape & Download**.
4. Keep the tab open while scraping/downloading runs.

## Output Folder

Downloads are saved to:

- `<isodate>-<searchterm>/`
- `<isodate>-<searchterm>/<subfolder-from-key>/`

Example:

- `2026-03-02-trump/DataSet_9/`

## Notes

- Progress includes pages fetched, files found, downloaded, and failed.
- Files are deduplicated by URL before download.
- Subfolders are derived from `_source.key` (directory path portion).
- If a file URL returns HTTP 404, the extension skips it and writes a report at:
  - `<isodate>-<searchterm>/404-missing-files.txt`
- Very large searches can queue many downloads.
