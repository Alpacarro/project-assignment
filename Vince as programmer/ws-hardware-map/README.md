# WS Hardware Map

The read-only `GET /api/planner/case-data` endpoint exports a timestamped case catalog and storage packages with recorded dimensions, gross weight, all barcode members and their inventory locations, plus tray location overrides. HWC Project Planner uses this snapshot for measured-size analysis. Shared packages are exported once; no inventory or package data is changed by this endpoint.

Desktop web interface for Thailand WS/CSP hardware inventory and HWC room storage.

## Data flow

The local API imports rows from MySQL where `SITE = 'THAILAND'`, `WS_FT` is `WS` or `CSP`, and `SYSTEM <> 'ALL'`.

The import copies hardware, tester, current location, cabinet, drawer, and slot into `data/inventory.sqlite`. The website reads this local snapshot at startup, so navigating does not query MySQL repeatedly.

Use **Refresh data** to replace the local snapshot with current database rows. Refresh continues while the user navigates between pages.

### ADI HMS wafer-sort hardware

When the `ADI_DB_*` settings are present, the API also imports ADI hardware from SQL Server `SQL_HMS_CENTRAL` (read-only login) into the separate `adi_inventory` table. The query is in `server/adi-inventory.js`:

- `HWInventory` rows with `Source = 'ADTH'` and `TestType = 'PRB'` (wafer sort / probe), excluding type `CORR WAFER`;
- the item's latest `HWStatus` row across all sites must be an ADTH status that is not `TGXFER`, `TGINTRAN`, `TGHOLD` or `TGSCRAP`, and `InvtStatus` must not be `SCRAP`.

The cabinet location comes from ADI `StockPosition` in these formats: `B1L1-WS50/1/3` (cabinet / shelf / slot), `B1L1-WS65/2` (cabinet / shelf, slot `-`) and the older `WS49:1:1` / `WS53:3`. ADI's NEW cabinet (`B1L1-NEW/2`, `B1L1-NEW:9`, `NEW:9`, `B1L1-NEW1`, or `B1L1-NEW` with no shelf, drawer `-`) maps to the Maxim `NEW` cabinet. The shelf is used as the drawer. Free-text positions stay unlocated.

- **Hardware database** lists ADI rows under **ADI HMS · PRB**, with the ADI hardware ID, raw stock position and latest HMS status (as the current location).
- **HWC room** includes located ADI hardware in its cabinets: cabinet tiles show an **ADI** count, the cabinet page shows the ADI total, and ADI rows are highlighted with a **Source** column.
- **Flagged hardware** marks a flag as found when its barcode matches an ADI barcode or ADI hardware ID, with the ADI item and its cabinet.
- An ADI item whose barcode is already in the Maxim import is shown once, as the Maxim record. ADI rows are not used by the hardware summary, matching sample, shelf case survey, documentation status or planner data.
- **Refresh data** refreshes both sources; an ADI failure is shown on the Hardware database page and does not block the Maxim refresh.

## Setup

1. Copy `.env.example` to `.env` and supply the MySQL connection settings (and optionally the `ADI_DB_*` SQL Server settings).
2. Run `npm install`.
3. Run `npm run dev`.
4. Open `http://127.0.0.1:5173/`.

The API loads the sibling `hw-retrieval-lookup/server/.env` first (if present) and then this project's `.env`, which adds to or overrides it. Credentials are never sent to the browser or stored in SQLite.

## Hardware case relation analysis

Open **Hardware case relation analysis** from Home to compare recorded case types and hardware types by tester. It uses the Maxim WS/CSP inventory snapshot and saved package-to-case links; ADI-only hardware and unrecorded case assignments are not inferred. The overview counts distinct packages per tester and distinct hardware barcodes, and reports hardware without an identified case. The case-type table counts each package once per tester and case type. The hardware-type detail counts each package once for every tester and hardware type represented in that package, so totals across groups can overlap. Tray cases are separate and do not replace the package case. These are documented relationships, not retrieval counts or a complete census. Use the **Large cases** tab on the same page for the existing large-case analysis.

## Matching sample

The home page's **Matching sample** tool draws a repeatable, smaller case-matching checklist.
Default budget is 1,000 unmatched storage units (configurable from 1 to 10,000).
Already case-identified units are excluded; shared package members are sampled once.
The targets are 40% estimated smaller, 40% estimated larger, and 20% unknown sizes.
Size is only a provisional proxy: median storage-envelope litres from at least three independent
measured packages of the same type/tester, otherwise type. Mixed-type/tester packages and insufficient
evidence stay unknown. The catalog median envelope is the sampling split, not a physical fit rule
or a new planner classification. Cylinder envelopes use diameter squared times height. Partial
package dimensions do not fall back silently to the catalog.

**Load / refresh Retrieval Lookup** reads `retrievals.last_year` from the local lookup website's
`/api/hardware/export/data` endpoint (`RETRIEVAL_URL`, default `http://127.0.0.1:4000`).
The lookup computes a rolling-year window. Aim for 75% recently retrieved units within each size
band and 25% without recent evidence; shortages redistribute with warnings. Missing lookup records
are unknown, not invented zeros. Counts are cached with a read timestamp in SQLite metadata and
survive API restarts; they do not roll forward until refreshed. Source log synchronization can lag.
Failed refreshes retain the previous snapshot and display an error, never a silent all-zero fallback.
Live refresh is explicit because it can take several minutes; disable priority explicitly to draw
without retrieval data. This does not alter the retrieval website.

Within size/retrieval pools, distribute slots round-robin across type x tester x cabinet strata
(seed-random order), sample without replacement using Fisher-Yates, then randomize work order.
The same seed, data and settings reproduce the same draw. Coverage gaps and quota shortages are
visible. Conditional within-stratum draw probabilities are exported; zero-funded strata prohibit
whole-inventory inference. The displayed finite-population 95% sample-size formula is an **SRS
proportion reference only**, not a confidence guarantee for this deliberately disproportionate
checklist, individual sizes, mean volume or cabinet fit. Existing convenient matches can bias proxies.

Lists stay fixed and are saved in this browser/origin's local storage. Export a full CSV before
replacing a campaign. Refresh matching progress after adding cases; matched rows are marked complete,
not silently replaced. Barcode links prefill **Add hardware data**; press Search to inspect and match.
The CSV retains draw-time evidence, quotas, retrieval read time and seed, plus current matching
progress. Sampling never assigns cases, changes inventory locations or changes planner settings.

## Shelf case survey

Open **Shelf case survey** from Home (`/shelf-cases`) to record which case types physically sit on
each shelf of cabinets WS1-WS74 and J, K, L, O. Click a cabinet to list its shelves, then click a
shelf to add the case types found on it: choose a case type and click **Add case type**. Quantities
and front/back positions are not collected for now; each case type is listed once per shelf.

- Shelves come from the current inventory drawers. Drawers such as `6F`/`6B` are merged into
  physical shelf `6`. Use **Add another shelf** for a shelf with no inventory drawer.
- Mike, Slimjim and Cargo are tray boxes. The same tray type can be added several times, and each
  tray lists the small case types inside it (D-Tiny, Micro-D and DDX are offered first). Trays
  cannot be nested.
- Each save replaces that shelf's entries. Tick **Shelf survey complete** to mark a shelf done;
  cabinet tiles turn amber when started and green when every shelf is complete. **Clear shelf**
  deletes the shelf's survey.
- The shelf page also shows how many inventory hardware sit on the shelf and which cases are
  already matched through Add hardware data, as a cross-check.
- Data is stored locally in `shelf_surveys` and `shelf_case_entries` (`GET /api/shelf-cases`,
  `PUT`/`DELETE /api/shelf-cases/:cabinet/:shelf`). A case type used on a shelf cannot be deleted
  until it is removed from those shelves. The survey does not change inventory, hardware matching
  or planner data.

## Bulk box assignment

Under **Add hardware data**, select **Bulk mode** beside **Package** and **Tray**. Select a box
type by name or code, then scan into **Scan hardware barcode**. The scanner does not need to
send Enter: the field recognises a scan from its typing speed (a burst of keystrokes under
60 ms apart, followed by a 200 ms pause) and adds the row automatically, then clears the field
and keeps focus there for the next scan. Barcodes typed by hand are never auto-added; press
Enter or click **Add barcode**. Enter never saves the batch. The tray editor's **Registered
package or hardware barcode** field works the same way, so packages can be scanned into a tray
continuously. You can also paste a newline-separated list, or
remove individual rows. An unfinished scan is included if you click Save.

In the **Tray** editor, entering a cabinet, drawer and tray number opens that tray automatically:
a saved tray shows its package list, and a new tray code shows a blank list. Changing the location
switches to the other tray's list (saved lists are never deleted). If the current list has unsaved
changes, you choose between discarding them or using that list for the new tray code. After
**Save tray** the list is reloaded from the database and shows the time it was saved.
Click **Save packages** to create one
separate package per unique barcode using that box type and its dimensions.
Gross weight remains blank. Duplicate scans are ignored case-insensitively.

The batch is all-or-nothing: missing barcodes or hardware already in any package
(including attached hardware) are listed as errors and nothing is saved. Correct
the list and retry. Existing packages are never overwritten. Successful saves
show each barcode and its generated package code, and clear the scan list while
keeping the selected box type.

After a rejected save, problematic rows are highlighted with the server's reason
(not found, already assigned, or existing physical data). Highlights remain when
you scan more items or remove unrelated rows. Use **Flag for review** on a row or
**Flag all problematic barcodes** to save them in the home page's flagged list.
Flagging preserves the reason and never changes inventory, removes batch rows,
or bypasses the all-or-nothing save. Remove problematic rows explicitly and retry.
Flagging failures appear on the affected row and can be retried.

## Small-hardware shelves

**Cabinet scope (for now).** Only hardware in **WS1–WS74, J, K, L, O and NEW** is used: the Hardware database, room and cabinet pages, documentation status, large-case analysis, shelf pickers and `GET /api/inventory` (so the HWC Project Planner too) leave every other cabinet out (`server/hardware-scope.js`). The inventory table itself keeps all hardware, and single-barcode lookups (scan, package entry) still find it.

**Automatic small shelves.** Every J, K, L and O shelf except level 8 (level 8 holds identified hardware) is a small-hardware shelf without being marked, including the drawer code `O` of cabinet O. These shelves are listed as *Automatic*, cannot be unmarked, and start with no trays (the planner then uses the average small size). Saving trays on one turns it into a normal saved shelf; unmarking that shelf returns it to automatic.

**Documentation status** counts unregistered hardware on small-hardware shelves as **small class**: it is shown next to *Case identified*, included in *covered*, and not counted as *remaining*.

**Add hardware data > Small-hardware shelves** handles shelves that hold only small hardware, without registering each item. It works one shelf at a time:

1. Pick the **Cabinet** and then the **Shelf** (the list shows each shelf's hardware and how many are not registered yet). The shelf's hardware is listed below.
2. Click **Add tray** for each tray type on the shelf, pick the tray box with one click (**Mike**, **Slimjim** or **Cargo**, with their sizes) and the number of trays with one click (**1–5**; a shelf holds at most five), then **Mark as small-hardware shelf** (or **Save trays** for a shelf already marked). Rows of the same tray type are added together. A shelf can also be saved with no trays.
3. Every hardware on a marked shelf is the **small** size class, except hardware registered before (it already has a package or saved physical data), which stays unchanged. Membership is worked out live, so hardware that later appears on the shelf is included and hardware registered later drops out. ADI-only hardware located on the shelf is included.

The shelf's average hardware per tray is `small hardware ÷ total trays`. Until small hardware is measured, one small hardware is assumed to be the **average small size**: the mean length, width and height of every registered package whose case is in the Small case class (measured package dimensions first, otherwise the case dimensions; cylinders as diameter × diameter × thickness). The page shows this size.

The Hardware database shows **Size class** (`Small (shelf WS10:4)`) and **Avg per tray** for these items. **Edit** reopens a shelf in the picker and **Unmark** removes a shelf and its tray list. Data is stored in the `small_shelves` and `small_shelf_trays` tables; the API is `GET/POST/DELETE /api/small-shelves`, `GET/PUT /api/small-shelves/shelf` (PUT marks the shelf and replaces its trays in one step), `PUT /api/small-shelves/trays` and `GET /api/small-shelves/average-size`.

**Planner export.** `GET /api/planner/case-data` also lists assumed packages for small-hardware shelves (`assumed` is set on them; IDs from 900000001):
- A shelf with trays gives one package per tray, with the tray case type, so the planner moves the whole tray at once and checks that it fits the new cabinets. The shelf's small hardware is split evenly over its trays in slot order; trays beyond the number of small hardware are not exported.
- A shelf without trays gives each small hardware its own package of the assumed case **Small hardware (average)** (`AVG-S`, ID 900000000, the average small size), which the planner packs into trays like other small cases.

## Adding hardware cases

When adding or editing a case, entering all dimensions shows similar existing
cases of the same shape within **±20 mm (2 cm) per dimension**, inclusive.
Rectangular dimensions are compared allowing rotation; cylinders compare diameter
and thickness without swapping them. The case being edited is excluded. Matches
are sorted by their largest dimension difference, with links to inspect each
case in another tab without losing your form. Suggestions never prevent saving.

The hardware cases list includes a **Photo** column showing **Missing photo** when
no photo has been added, or **Photo added** otherwise.

The list's **Sort by** control orders case types by box code (default), exact height
or catalog volume, with ascending and descending size options. Ties use numeric-aware
box-code order. **Case class** filters the list and shows the number of case types
in each class, not the number of hardware assigned to those cases.

Each case type gets one class, checked in this order:

1. **Tray box**: Mike, Slimjim and Cargo; other (small) cases are stored inside them.
2. **D class**: D-series cases whose name contains a standalone capital D
   (D-Box, D-Tiny, Micro-D, DDX, Jamal-D, Preedee (D)).
3. **Small**: height up to 100 mm (the former H1 and H2), rectangles and flat
   cylinders alike.
4. **Cylindrical**: flat cylinders thicker than 100 mm.
5. **H3 and above**: remaining rectangles in fixed 50 mm bands, `H = ceil(heightMm / 50)`;
   H3 means `100 < height <= 150 mm`, H4 `150 < height <= 200 mm`, etc.

Missing/invalid heights remain unclassified (tray boxes and D-series cases keep
their class). Width, length and diameter do not change the class, and cases are not rotated.
The 50 mm step provides stable, easy-to-read browsing bands across the current
24-620 mm catalog range; adding cases does not move existing boundaries. Close
heights can fall on opposite sides of a boundary. Missing, non-positive or non-finite
heights are explicitly unclassified; invalid measurements sort last in either direction.
Volume uses the existing catalog calculation: rectangular `length * width * height`
or cylindrical `pi * (diameter / 2)^2 * thickness`.
**How case classes and size sorting work** explains the algorithm on the page.
Classes and sorting are display-only: they do not alter saved cases, assignments,
shelf-fit rules or planner data, and do not certify fit or lifting safety.

The **Height classes** tab next to **Case list** visualizes the same catalog without
another fetch. A horizontal bar chart counts case types in each populated class;
select a bar to filter the comparisons below, or select it again to show all classes.
The shared height-class dropdown applies to both tabs and retains its selection.
Case silhouettes are grouped by class and ordered by exact height. All silhouettes
use one common vertical scale, from zero to the catalog's tallest valid height rounded
up to 50 mm, even while filtered. Silhouette widths are deliberately identical and
do not depict real width/diameter; cylinder height means thickness. Invalid heights
are listed as unclassified without a scaled silhouette. Case links open full details.
Arrow keys and Home/End switch the tabs; list sorting is retained when switching back.

For single-hardware lookup, scan into **Hardware barcode or name**. The scanner's
Enter searches immediately without clicking **Search**. After lookup, the input
is focused and its text selected so the next scan replaces the previous barcode.
The Search button and tray workflow remain available as before.

## Hardware summary

Open **Hardware summary** from Home (`/hardware-summary`), or use **Open hardware
summary in a new window** in the Database page. The summary also has an
**Open in a new window** link so it can be used beside the other pages.

Select any combination of tester types, hardware types and cabinets, plus optional
barcode/name/type/tester/cabinet/location search. Selected values within a filter
combine with OR; different filters combine with AND. **All** includes every value,
**None** matches no records, and **Clear all filters** restores the entire snapshot.
The cabinet preset selects exactly NEW, WS, WS1-WS74, J, K, L and O (not NEW T,
WS+5, J5 or other near matches). For example, choose **EAGLE ETS88** and this preset
to see how many hardware records and distinct hardware types ETS88 has there.

Filtered totals show record count, distinct known hardware types and distinct known
tester types. The entire snapshot's totals remain visible separately.
**By tester type** shows record and distinct hardware-type counts for each tester.
**Hardware types by tester** shows record counts in each type/tester cell, row and
column totals, and the number of known tester types containing each hardware type.
These totals are recomputed from the same filtered records, not summed distinct counts.
Blank type/tester values are explicitly shown as unknown, counted as records but not
as known distinct types. Labels are trimmed; tester type uses inventory `SYSTEM`,
not a count of physical tester machines. Each inventory record counts once, including
attached package members. Cabinet filtering uses inventory cabinets, not tray overrides.
The summary reads the existing local snapshot and never changes database records.

## Flagging missing hardware

In **Add hardware data > Package**, when no barcode or name matches, a warning
popup automatically offers **Ignore** or **Flag hardware**. No mode toggle is
needed. Ignore (or Escape) returns focus to the search field without
saving anything. Failed searches caused by server/network errors do not offer flags.
Bulk scanning is unchanged.

Use the home page's **Flagged hardware** link to review saved barcodes and flag
dates. Use **Reload list** to see flags
added from another window and **Remove flag** to remove a reviewed entry.
Flags are saved locally in SQLite across restarts, deduplicated without regard
to barcode casing, and never create or modify inventory records. Existing flags
remain until removed even if a later inventory refresh finds that barcode.
Bulk assignment problems can also be flagged, including barcodes that already
have saved data. The list includes each flag's reason; repeated flags are
deduplicated case-insensitively and the reason is updated if the problem changes.

## Documentation status

Tables are organized into a **tabbed interface**: **Cases identified**,
**Weight documentation**, **By cabinet**, **Measurements**, and **Measurement graphs**. Only the selected
table is visible; summary cards remain above the tabs. Use the tab buttons or
Left/Right arrow keys (Home/End for the first/last tab) to switch tables.
Switching tabs uses the loaded snapshot without fetching the data again.

**Measurement graphs** has separate **Volume** and **Weight** subtabs above the
graph and hardware-type tabs below it. The selected measurement is on the vertical
axis; packages are arranged by package code along the horizontal axis (a package
index, not time or a second measurement). Each package with a finite, non-negative
value for the selected measurement contributes one dot, even if its other
measurement is missing. Zero values are included; missing/invalid values are
excluded and counted. Select a hardware type below the graph to filter it, or
choose **All hardware types**. The measurement and type selections are independent.
The vertical axis starts at zero and rescales for each selection. Hover, focus,
or tap a dot for details, or expand the plotted-data table for exact values.
Volume (cm³) is the saved
package volume, not a recalculation from the case catalog; package dimensions
currently use a bounding-box volume, including cylindrical cases.

**Hardware cases identified** shows the number of records assigned to an existing
box type, the number remaining, and completion percentage, overall and by hardware
type. Like weight documentation, each package counts once (attached members are
not counted separately), while hardware without a package counts individually.
This is separate from **Case types documented**, which tracks the box-type catalog.

**Documentation by cabinet** shows totals, documented and remaining counts, and
completion percentages for cases, weights, and dimensions in each cabinet. A
package uses its tray's cabinet when assigned, otherwise its primary hardware's
cabinet. Unassigned hardware counts individually. Blank cabinets appear as
**No cabinet**; cabinet names are grouped case-insensitively and sorted naturally.

## Commands

- `npm run dev`: start the API and web application
- `npm run dev:api`: start only the inventory API
- `npm run dev:web`: start only Vite
- `npm run build`: create a production client build
- `npm run lint`: run Oxlint
- `node --test server/bulk-hardware.test.js server/case-similarity.test.js`: test bulk assignment, flags, documentation, and similar-case matching
