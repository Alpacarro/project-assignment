# Hardware Retrieval Lookup

Web app to look up **retrieval frequency** for Thailand hardware (`SITE = 'THAILAND'`,
`WS_FT IN ('WS','CSP')`) from the `whicd` database.

## How retrieval frequency is computed

For each hardware barcode, its `hist` rows are scanned in time order:

1. A row whose `LOCATION` starts with `TO TEST FLOOR` opens a **retrieval**.
2. The next row whose `LOCATION` is exactly `WAFERSORT HARDWARE CONTROL` closes it as a
   **return**, completing one retrieval transaction (other locations in between are ignored).
3. If another `TO TEST FLOOR` row shows up before the return, it just replaces the pending
   retrieval timestamp (so repeated "to test floor" scans still count as 1 transaction).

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

Then open http://localhost:4000 in a browser. The Express server also serves the `client/`
folder as static files, so there's no separate frontend server needed.

## Running the websites locally in VS Code

Open this project folder in VS Code and use **Terminal > Run Task**:

- **Start Hardware Retrieval Lookup**: open http://127.0.0.1:4000/.
- **Start WS Hardware Map**: open http://127.0.0.1:5173/. This task starts both
  the map frontend and its API on port 4170. It runs the API without file
  watching to avoid restarts while OneDrive loads project files.
- **Start HWC Room Planner**: open http://127.0.0.1:5180/. This is the new-room
  planner in the sibling `../hwc-room-planner` folder. It reads data from the
  other two sites.
- **Start FT Hardware Retrieval Lookup**: open http://127.0.0.1:4100/. This is the
  Final Test version in the sibling `../ft-retrieval-lookup` folder.
- **Start HWC Project Planner**: open http://127.0.0.1:5181/. This is the multi-project
  planner in the sibling `../hwc-project-planner` folder (own layouts and parameters per project).
  It reads data from the Retrieval Lookup and the Hardware Map.
- **Start all websites**: runs the five tasks above together.

Run the tasks for every website you want to use at the same time. The map project must be in
the sibling `../ws-hardware-map` folder. If it has no `.env`, it reuses
`server/.env` from this project for its database connection.

The servers are limited to this computer; these URLs are not available to other
computers on the network. Leave the task terminals running while using the
websites. Use **Terminal > Terminate Task** to stop them, and run the tasks again
after restarting VS Code or the computer. They do not start automatically at
Windows login.

## Location filter

The **Transactions**, **Table** and **Export** pages can filter by transaction location. Each
transaction carries a location: for a **retrieve**, the location the hardware was sent to (the row
that opened the checkout); for a **return**, the last location before it came back. Type in the
location box to filter on every location containing the text (e.g. `DESK` covers all the `TO DESK ...`
variants), or tick specific locations to filter on exactly those. On the Table and Export pages the
retrieval counts then include only retrievals sent to those locations, and hardware with none is left out.

The locations are kept in the retrieval store (`server/data/retrieval-store.json`, store version 3);
an older store file is rebuilt automatically on the next start.

## API

- `GET /api/hardware?page=&pageSize=&hwType=&tester=&stat=&search=&txLocation=&txLocationLike=` — paginated hardware list with retrieval counts
- `GET /api/hardware/filters` — distinct hardware types / testers / statuses for dropdowns
- `GET /api/hardware/search?q=` — quick search across barcode/name/type/tester
- `POST /api/hardware/lookup` with `{ "barcodes": [...] }` — look up a pasted barcode list (export page hardware picker)
- `GET /api/hardware/:barcode` — hardware detail + full retrieval transaction history
- `GET /api/hardware/transactions/all?tester=&type=&txLocation=&txLocationLike=&...` — all retrieve/return transactions
- `GET /api/hardware/transactions/locations?q=&limit=` — transaction locations containing `q`, busiest first, with retrieve/return counts
- `GET /api/hardware/export/data?testers=&txLocation=&txLocationLike=&...` — hardware with retrieval counts for export

`txLocation` is a comma-separated list of exact locations and `txLocationLike` a case-insensitive
"contains" match.

## Notes / next steps

- Retrieval counts on the table page are only computed for the current page (fast, since
  `hist.BARCODE` is indexed) — not for the entire ~20k hardware population at once.
- No auth is set up; add it before exposing this outside a trusted network.
