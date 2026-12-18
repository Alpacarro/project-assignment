# FT Hardware Retrieval Lookup

Web app to look up **retrieval frequency** for Thailand Final Test hardware (`SITE = 'THAILAND'`,
`WS_FT = 'FT'`) from the `whicd` database.

## How retrieval frequency is computed

For each hardware barcode, its `hist` rows are scanned in time order:

1. A row whose `LOCATION` is not `HARDWARE CONTROL` opens a **retrieval**.
2. The next row whose `LOCATION` is exactly `HARDWARE CONTROL` closes it as a
   **return**, completing one retrieval transaction (other locations in between are ignored).
3. If the hardware has not come back to `HARDWARE CONTROL` yet, the transaction stays open
   (`returned_at` is null).

This logic lives in `server/src/retrieval.js` and runs in Node (not SQL), since the DB is
MySQL 5.6 and doesn't support window functions.

## Project layout

```
server/   Express + mysql2 API (reads .env for DB connection)
client/   Static HTML/CSS/JS frontend (no build step)
```

## Setup

```bash
cd server
copy .env.example .env    # fill in DB_HOST / DB_USER / DB_PASSWORD / DB_NAME
npm install
npm start
```

Then open http://localhost:4100 in a browser. The Express server also serves the `client/`
folder as static files, so there's no separate frontend server needed.

In VS Code, **Terminal > Run Task > Start FT Hardware Retrieval Lookup** does the same
(`npm --prefix server start`). The task is also in `../hw-retrieval-lookup` and
`../hwc-room-planner`, where **Start all websites** starts every local site at once.

## Pages

This site has the same features as the WS/CSP Hardware Retrieval Lookup (`../hw-retrieval-lookup`):

- **Home**: dashboard with today's retrievals and returns, averages per active day, last activity and a timeline.
- **Search** and **Table**: hardware lookup with retrieval counts, filters, sorting, column options and a detail panel.
  **Retrieved To** counts only retrievals sent to the chosen locations and hides hardware with none.
- **Transactions**: every retrieve and return, filterable by tester, date, type and location, with a Location column.
- **Export**: download hardware with retrieval counts. Pick testers from a searchable dropdown, and type or paste
  specific hardware into a selection table; you can also filter by retrieval location, minimum count or rank range.
- **Analysis**: retrievals by tester and by hardware type, retrievals over time, and time of day.

### Location filter

Each transaction carries a location: for a **retrieve**, the location the hardware was sent to (the row
that opened the checkout); for a **return**, the last location before it came back to `HARDWARE CONTROL`.
Type in the location box to filter on every location containing the text (e.g. `DESK` covers all the
`TO DESK ...` variants), or tick specific locations to filter on exactly those. The list shows the busiest
matches with their retrieve counts.

Times are shown in Thailand time. `hist` timestamps are recorded in US Pacific time
(`server/src/sourceTime.js`) and converted.

### Growth / legacy platforms (turned off)

The growth/legacy platform split from the WS site is **turned off** in FT until its tester
list is confirmed. The platform filters, analysis tabs, coloured tester tags and the export
`Platform` column are all hidden.

To turn it back on, set `PLATFORM_SPLIT_ENABLED = true` in `client/js/common.js`. Then review
`GROWTH_TESTERS` in `server/src/platforms.js` and its copy in `client/js/common.js`, and keep
the two lists in sync. Testers that only exist in FT (such as 93000 XP, EAGLE XP, LTX CX/MX,
NIGP4 and J750) are not on the list yet and would count as legacy.

## API

- `GET /api/hardware?page=&pageSize=&hwType=&tester=&stat=&location=&platform=&txLocation=&txLocationLike=&sortBy=&search=` — paginated hardware list with retrieval counts
- `GET /api/hardware/filters` — distinct hardware types / testers / statuses / locations for dropdowns
- `GET /api/hardware/search?q=` — quick search across barcode/name/type/tester
- `POST /api/hardware/lookup` with `{ "barcodes": [...] }` — look up a pasted barcode list (export page hardware picker)
- `GET /api/hardware/:barcode` — hardware detail + full retrieval transaction history
- `GET /api/hardware/transactions/all?tester=&startDate=&endDate=&type=&platform=&txLocation=&txLocationLike=&sortBy=&sortDir=&page=&pageSize=` — all retrieve/return transactions
- `GET /api/hardware/transactions/locations?q=&limit=` — transaction locations containing `q`, busiest first, with retrieve/return counts
- `GET /api/hardware/export/data?testers=&platform=&minRetrievalCount=&specific=&rankFrom=&rankTo=&txLocation=&txLocationLike=` — hardware with retrieval counts for export

`txLocation` is a comma-separated list of exact locations and `txLocationLike` a case-insensitive
"contains" match; when given, retrieval counts include only retrievals sent to a matching location.
- `GET /api/hardware/dashboard/overview`, `/dashboard/today`, `/dashboard/timeline` — home dashboard data
- `GET /api/hardware/analysis/retrievals-by/:groupKey`, `/analysis/retrievals-timeline?range=`, `/analytics/transaction-timeline?period=&platform=` — analysis charts
- `GET /api/hardware/store/status`, `POST /api/hardware/store/sync?full=true` — retrieval store status and refresh

## Notes / next steps

- Retrieval counts come from a local store (`server/data/retrieval-store.json`) built from a full scan of
  `hist`. Later starts only re-scan hardware whose history changed. The first full build takes about 10 minutes.
  The store also keeps each retrieval's and return's location (store version 3); an older store file is
  rebuilt automatically on the next start.
- No auth is set up; add it before exposing this outside a trusted network.
