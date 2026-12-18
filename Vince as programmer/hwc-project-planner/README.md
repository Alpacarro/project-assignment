# HWC Project Planner

A multi-project version of the HWC Room Planner (`../hwc-room-planner`). Each **project** has:

- its own **floor plan**, loaded from a layout JSON file;
- its own **source cabinets**: which old cabinets in the Hardware Map supply the hardware;
- its own **parameters**: operator height, walking speed, picking time, carriage move time, and all the lifting and classification settings.

By default, each project runs the same size classification, OSHA/NIOSH shelf profiles, capacity plan and frequency/family placement as the original planner. With the bundled HWC layout and picking time set to 0, the default results are identical to the original planner. The optional volume/space-only model explicitly defers weight, reach and lifting validation.

| Source | Endpoint used | What it provides |
| --- | --- | --- |
| WS Hardware Map (`:5173`) | `GET /api/inventory` | hardware, type, tester, old cabinet / level / slot |
| WS Hardware Map (`:5173`) | `GET /api/planner/case-data` | measured case catalog, package dimensions/weight, member barcodes and tray locations; plus assumed packages for small-hardware shelves (one per tray with the tray case, or the average small size per item when a shelf has no trays) |
| Hardware Retrieval Lookup (`:4000`) | `GET /api/hardware/export/data` | status + retrieval counts |

## Assignment flowcharts

- [Frequency cabinet assignment (section 03 only)](./docs/frequency-assignment-flow.svg)
- [Family cabinet assignment (section 03 only)](./docs/family-assignment-flow.svg)
- [Space-oriented (space-saving) cabinet assignment (section 03 only)](./docs/space-assignment-flow.svg)

## Run

```powershell
npm start            # http://127.0.0.1:5181
npm test             # engine, layout, project-store and equation tests (node:test, no dependencies)
```

Or in VS Code: **Terminal > Run Task > Start HWC Project Planner**, or **Start all websites**. Environment overrides: `PORT`, `HW_MAP_URL`, `RETRIEVAL_URL`.

## Projects

The site has a **home page** (http://127.0.0.1:5181/) and one **workspace window per project**.

**Home page:** a card for every project, showing:
- a floor-plan thumbnail;
- the layout, cabinet count and source cabinets;
- the key parameters and when the project was last changed.

On the home page you can:
- Open **Current room mapping** to identify every cabinet in the current HWC room. The drawing is rendered from the vector PDF `B1L1_WW50-Model.pdf`, and all 149 closed outlines in the room (cabinets, “WS shelf” boxes, large cabinets, pillars, furniture) were traced from its exact geometry into `public/current-room-trace.json`. A new or empty map starts with all of them as unidentified (pillars as obstacles); **Add traced outlines** restores any that were deleted without touching identified ones. Trolleys (“CAR”), doors and walls are not traced; draw other obstacles yourself. Select an outline, set its category and use the exact Hardware Map cabinet name for the inventory preview. Unknown and unmarked areas are not assumed empty. This is a separate mapping workspace, not a planner project or automatic assignment.
- **Faster identification:** click an outline (or its button in the list) to open the identification dialog; drawing a new outline opens it too. **Ctrl + click** (⌘ + click on Mac) adds or removes outlines from a multi-selection (purple); Esc clears it. **Edit selected…** sets the category, double/single and notes of all selected outlines at once, deletes them, or assigns Hardware Map names in order: enter names or ranges such as `WS1-20`, `WS30-WS21` or `J, K`, choose rows left → right, rows right → left or columns, and check the order numbers shown on the plan. Each double cabinet takes two names (left then right, or top then bottom). Nothing is saved if the name count or a duplicate name does not fit.
- **Double cabinet:** many plan outlines are two cabinets side by side. Tick **Double cabinet** to give an outline two Hardware Map names; it is split across its longer side (left | right, or top | bottom when drawn upright), shown with a dashed divider, and the inventory preview combines both cabinets. The 90 standard 117 × 60 cm outlines start as double cabinets; untick it for single cabinets such as J, K, L, O and WS65–WS68. Each Hardware Map name can be used only once across the map.
- Current-room outlines are saved in the current browser's local storage, not on the planner server or in project files. Use **Export map** for a JSON backup and **Import map** to restore it or move it to another browser. A second tab changing the same map requires a reload before further saves. Sizes are scaled from the drawing's 19.5 m and 17.395 m dimension lines (16.55 PDF points per metre) and should be verified on site; maps drawn on the earlier screenshot cannot be converted (an empty one is replaced automatically). The mapping page itself calculates no route, physical feasibility or source-location update (see **Current room KPI** below). Inventory previews use the planner's cached joined snapshot, include all statuses, and omit source records without a cabinet. A zero match does not establish that a cabinet is empty.
- **Current room KPI** (`current-kpi.html`, linked from Home and from the mapping page) calculates the same indicators as the projects for the room as it is today. It uses the browser's current-room map and every active barcode (Maxim HWCDB + ADI, status filter and retrieval window from the chosen project) at its recorded Hardware Map cabinet. Outlines with “work desk” in the name or notes are the desks. Each retrieval and each return is a desk → cabinet → desk trip: `t = 2 d / v + pick + height` (retrieval) and `t = 2 d / v + put-back + height` (return), weighted by the retrieval score. `d` is the shortest walk on a 5 px (≈ 7.6 cm) grid (8 directions, no corner cutting) around all outlines grown by a 15 cm clearance, inside the outer walls, to the middle of the cabinet's long side (short side as fallback), never reached through a wall. The double line between the desk zone and the cabinet room is treated as a wall with its only opening at the top of the right-hand walkway (toggle **Wall between the desks and the room**). The nearer desk is used by default (or the average, or a fixed desk). The page shows KPI cards (retrieval time and boxes vs used cabinet space highlighted), a heat map with a clickable route per cabinet, the busiest cabinets, a table of all cabinets, a shelf-height table, a cabinet-space table, a comparison with the planner projects and a CSV export. **Floor plan → Room layout of the selected project** uses a planner project's room layout instead of the browser map (chosen automatically for a project whose layout has Hardware Map cabinet names, e.g. Room 1; `current-kpi.html?project=<id>` preselects a project): the hardware stays at its recorded cabinet, `d` is the walk from the layout's start point on its 10 cm grid, and a cabinet in a mobile block adds **carriage move time** × the carriages moved to open its aisle from the parked aisle, on the retrieval and on the return (`routeLayout` in `current-kpi.js`).
  - Shelf height uses the same rules as the new room (toggle **Shelf height**). Each barcode's recorded level (`2F`/`2B` are the same shelf) gives the shelf surface: levels are numbered **from the top** in the WS cabinets (level 1 = top shelf, so the biggest number is the lowest shelf) and from the bottom in J/K/L/O (level 0 = bottom); this numbering only applies to the existing HWC cabinets, not the new room. With **Build the shelf levels from the floor** (default) each cabinet's levels are stacked from the lowest shelf surface upwards (the cabinet's biggest recorded WS level first, J/K/L/O level 0 first), each opening = the tallest measured box recorded on that level + 50 mm rounded up to 10 mm, or at least the level spacing when sizes on the level are unknown (the assumed average small size counts as unknown); cabinets whose levels then reach above the cabinet top are listed as a warning. Without it, levels are evenly spaced. Set per cabinet group under **Shelf levels of the existing cabinets** (defaults: J/K/L/O levels 0–8, WS49–64/WS69–74 and WS65–68 eight levels, WS1–48 seven levels, lowest shelf 100 mm; replace them with measured values). Hand height = shelf + the size class's grip height, at most the level spacing. Retrieval and return both add `verticalSecPerCm × |hand − elbow|`; a shelf passes from the floor when the hand height is in the class zone and NIOSH LI ≤ 1; a shelf that is only too high is used from the step for the step classes (+ step time); every other failing shelf needs a lift assist (+ lift-assist time). Operator height, vertical time, step height and times come from the chosen project and can be changed on the page. Barcodes without a shelf level get no height time. The level table is saved in the browser.
  - Not modelled: doors and drawers, front/back rows, trolleys and blocking moves. Cabinet volume is width × depth × height from the existing-cabinet dimensions below (plan footprint × an assumed height for any other cabinet), and box volume counts only barcodes with a matched case package, so boxes vs used space is a lower bound. The project comparison uses each project's own timing and coverage, so it is indicative rather than like-for-like.
- **Open ↗** a project in its own browser tab. Each project has its own named window, so opening it again goes back to that window. **⧉ New window** opens it as a separate browser window instead.
- Create a project with **+ New project**: give it a name and source cabinets, then upload a layout file or copy the layout of an existing project. Parameters can start from the defaults or from another project. The new project opens in its own window.
- **Duplicate** or **Delete** a project, and filter the list by name, description or source cabinets.

**Workspace** (`project.html?id=<id>`): plans one project. The window title is the project name, so several open projects are easy to tell apart. Use **← All projects** to go back to the home page.
- **Algorithms** tab: groups **Size classes**, **Lifting & shelves**, **Capacity**, **Algorithms**, and **Case categorization** into five subtabs, plus **Volume & occupancy** when space-only mode is enabled and **Current HWC packed shelves** when case data is available. The selected subtab is remembered when switching to another main tab and back.
- Updated rules have typeset equations with numbered tags and symbol/unit explanations: **V1-V5** (volume bands and totals), **S1-S3** (dimension-only cells/profiles), **C1-C2** (capacity/value search), **A1-A4** (box retrieval scores and space-only access), **O1-O2** (earlier count-only evidence), and **P1-P5** (current-HWC residual footprint, actual-case candidates and finer groups). The placement Algorithms subtab links directly to the packed-shelf equations; analysis-only equations do not imply that placements use those estimates.
- Each new equation family has a visible **Parameters** legend defining its indices, sets, variables, constants, units and measured/configured/calculated provenance. Legends distinguish current-source dimensions from new-cabinet dimensions, footprint from volume, and retrieval ranking value from physical weight. All-time retrieval mode is explicitly a raw-count score, so annual time in that mode is only a score-based proxy.
- **Hardware cases** tab: searchable, paginated **Case types**, **Linked boxes**, and **Shelf evidence** views. The catalog includes all source case types; linked boxes and current-shelf evidence include only project-scope hardware (all inventory statuses). Missing dimensions, photos, conflicting locations and incomplete measurement coverage are explicit. **Algorithms > Case categorization** explains the analysis.
- Case data is cached separately in `data/case-data.json`. **Refresh case data only** (in the case tabs) and **Refresh matched cases** (in every project's header) update links and measurements without re-exporting retrieval transactions, recalculate the plan and show how many more barcodes now have a matched case. **Refresh data** updates both snapshots. Failed case refreshes display a warning and the previous case snapshot, if available; case failures do not prevent inventory planning. Snapshot timestamps are displayed separately.
- **Parameters > Size classification > Use box-aware classification and reassignment** enables measured-data planning for that project. The setting is saved with the project; disabling it restores legacy barcode-by-barcode planning. Case data is required in this mode. Refreshing cases, inventory, scope or settings recalculates the proposed plan; no proposed locations are written to WS Hardware Map.
- The catalog's **case class** matches WS Hardware Map, checked in this order: **Tray box** (Mike, Slimjim, Cargo; other cases go inside), **D class** (names with a standalone capital D), **Small** (height up to 100 mm, the former H1–H2, flat cylinders included), **Cylindrical** (cylinders thicker than 100 mm), then **H3, H4, …** in 50 mm bands. Missing or invalid heights are unclassified (tray and D keep their class). Base dimensions do not affect these labels. These descriptive labels do not change placement, capacity, tray handling or lifting.
- The separate **planning class** column uses ideal upright uniform-grid counts with existing density boundaries in legacy mode. In ordinary box-aware mode it uses the three-class measured-volume boundaries; effective class capacities/openings feed placement. Matched-case packing retains its separate existing name/shape/volume-based handling rules for reach and tray handling. Cylinders always use square bounding storage footprints.
- The **Hardware list** also shows equivalent storage litres per barcode and evidence. Complete package dimensions take precedence; linked case dimensions are used only when all package dimensions are absent. Shared box envelope volume is divided by **all** members, including out-of-scope members. This is allocated storage space, not hardware dimensions. Missing records use median equivalent shares from the same type/tester, type, then existing shelf-density class, requiring at least **3 independent project-linked packages** per group. Estimates show sample counts and observed ranges (not confidence intervals); insufficient evidence stays unknown. Shelf totals count each located measured box once, use tray location when present, omit ambiguous boxes, and explicitly report incomplete coverage rather than treating unknowns as zero.
- The floor plan shows the count of in-scope **hardware barcodes** with a proposed location (no share of the total), and how many are not placed; members of a shared box count separately as barcodes. For **0 · As stored now** the barcodes not placed are those recorded in cabinets that are not in the room. This is assignment coverage, not case-match rate or physical validation.
- **Standard comparison set** (`planning.standardSet`, Parameters checkbox; `public/lib/standard-set.js`): the project plans exactly the hardware of the standard set instead of its source cabinets and status filter — every barcode in `WS1-74, J, K, L, O, NEW`, **whatever its status**, whose box has a matched case type with measured dimensions (the hardware matched-case packing plans with “measured hardware only”: 10,192 barcodes in 4,555 storage units with the 26 Nov 2026 snapshot). Every project with the option, and the Current room KPI page when such a project is chosen, works on the same hardware, so their times, space and box KPIs compare fairly. Results, the algorithm and project comparisons and the KPI page show counts of barcodes placed, not percentages of the total. It needs the case data. Room 1 and **New HWC room – all matched hardware, all statuses** use it: Room 1 as stored places 10,081 (111 are recorded in WS69–74 and NEW, which are not in the Room 1 layout), the new room places all 10,192; Room 1's Frequency / Family re-plans use the slot-based space-only model and place fewer (the rest overflow).
- The **floor plan** keeps only the key KPIs: barcodes assigned, cases stored with shelf-space use, retrieval / return time, retrieval + return hours per year, blocking cases moved per year (matched-case packing only) and overflow. **Full analysis →** opens the **Analysis** tab.

### Analysis tab and pilot indicators

Every project has an **Analysis** tab with all indicators of the selected algorithm, charts and comparisons:

1. **Cases stored and shelf space occupied:** storage units housed, barcodes assigned, cabinets and shelves used, share of used shelf floor covered by cases (matched-case packing) or of planned slots filled (slot-based modes; slots belong to one size class), overflow, and the space KPIs.
2. **Retrieval and return time:** per access, retrieval-weighted, and hours per year, with a chart of retrievals by time band:
   `retrieval = round trip + height penalty + staircase/lift-assist penalty + blocking cases × blocking-case time` and
   `return = retrieval − picking time + put-back time`. Parameters: **Put-back time** (`access.returnSec`, blank = picking time) and **Time per blocking case moved** (`access.blockerSec`, 8 s default).
3. **Blocking cases moved:** a blocking case must be taken out and put back first — a case higher in the same cylinder stack, a case on a higher layer of the same tray box, or (on multi-row shelves) every case in front of it whose width overlaps. Each is counted at retrieval and at return. Modeled only for matched-case packing; slot-based modes show “not modeled”. CSV export adds `modeled_retrieval_s`, `modeled_return_s` and `blocking_cases` for every mode.
4. **Handling difficulties, case condition and operator feedback:** modeled situations (staircase, lift assist, behind another case, under a stack, under a tray layer) plus a **pilot observation log**. Record date, operator, barcode, cabinet, measured retrieval and return time, blocking cases moved, case condition (good / minor / damaged), difficulty 1–5 and feedback. Observations are saved with the project (`observations` in the project file), compared with the model for the same barcode, summarised, and downloadable as CSV.
5. **Other KPIs** (family cohesion, staircase and lift-assist shares), 6. **Algorithm comparison** table and charts, and 7. **Compare with the other projects**, which recalculates every project with the loaded data.

The working views (floor plan, Analysis, Spare capacity, Hardware list, Retrievals, Hardware cases, cabinet panel, Parameters, and the Current room mapping, Current room KPI and layout editor pages) show figures, tables and charts without explanation text. Method write-ups and equations stay in the **Algorithms** tab, this README and the **?** help.

### Spare capacity tab

For matched-case packing projects, the **Spare capacity** tab counts how many new boxes still fit the space left by each plan (**1 · Frequency**, **2 · Family**, **3 · Space-saving**), without changing the plan (`public/lib/spare-capacity.js`).

- **Size classes:** the WS Hardware Map classes with Small split back into **H1** (≤ 50 mm) and **H2** (> 50–100 mm): Tray box → D class → H1, H2 (flat cylinders included) → Cylindrical → H3, H4, … in 50 mm bands (`caseDetailedCategory` in `public/lib/cases.js`).
- **New box of a class:** the class's most common case type among the WS Hardware Map packages (assumed average small-shelf sizes excluded), with its weight from recorded packages of that case (median of ≥ 3), else size × median density. It is handled as the plan would handle it: small cases inside the tray type holding most per litre, D cases standing on their narrow side (front/back rows), identical cylinders stacked and in rows when those options are on, tray boxes short side to the aisle.
- **Where it can go:** gaps on used shelves (MaxRects on the shelf's remaining free floor, single front row unless `allowBehind`, multi-row shelves only for multi-row boxes, opening ≥ box height + 50 mm), room left inside existing tray boxes, new shelves above the top shelf of used cabinets, and empty cabinets. New shelves use the same opening rule (at least the tray minimum) and 2 mm boards.
- **NIOSH applied:** every new box must pass its reach zone and the NIOSH lifting index from the floor, or from the step for staircase classes (no lift assist). Lowest-levels-only boxes (listed case names, classes such as Large, and boxes that fail at every height) only use low-level shelves: gaps on them, another low level on cabinets holding only low-level shelves, or the lowest levels of empty cabinets.
- **NIOSH ignored:** physical space only; reach, lifting and the lowest-levels rule are not applied.
- Each class is counted on its own (as if only that class arrives). The Where they fit table splits the totals per place and lists how many boxes of each class the plan stores now.

### Box-aware reassignment

#### Volume-first / space-only option

**Parameters > Volume / space only** enables `planning.volumeOnly` and also enables box-aware planning.
This is a dimensional proposal only: weights are retained but weight, reach, NIOSH lifting, staircase and lift-assist rules do not constrain it.
Switch it off to restore the normal lifting-constrained model. Neither option writes source inventory locations.

- **Size bands:** fit three contiguous Jenks groups on log storage-envelope litres with one vote per valid case type, avoiding barcode-frequency bias.
  If the catalog lacks three distinct sizes, use linked package measurements, then explicit 5/25 L fallback boundaries with provenance.
  **Algorithms > Volume & occupancy** shows log-volume dots, two- versus three-band explained variance, observed ranges and adjacent gaps.
  Three fitted bands are provisional labels, not proof of three naturally separated populations.
- **Occupancy evidence:** count shared physical packages once and other barcodes as provisional individual units, across all statuses.
  Tray locations take precedence; ambiguous locations are omitted. Cabinet and shelf tables are paginated with measured coverage and case-type counts.
  Spearman correlations use one row per location and tied ranks; these describe association, not available capacity.
- **Count-based estimates:** compare log shelf count, cabinet count and both using up to seven nearest measured packages within a factor-of-two count distance.
  Require three neighbours on three shelves in at least two cabinets and 60% case-type agreement. Retain actual dimensions of a median-volume winning box.
  Whole-cabinet-held-out tests must cover at least 10 packages and half of located measured packages across at least three cabinets,
  beat majority-case accuracy by five percentage points, and lower mean absolute log-volume error by at least 10% against a median-volume baseline.
  Unsupported models are never applied. Validated count estimates precede the existing type/tester, type and explicit density fallbacks.
  This observational validation is not a guarantee of inference quality at other locations.
- **Space profiles:** class openings use the maximum box height plus 20 mm rounded up to 10 mm, without configured class-opening minima.
  Density fallback still uses configured assumed heights. Enumerate dimensionally maximal count vectors within the cabinet, including boards/plinth.
  L/M/T shelf order is a convention, and placement prefers lower shelves without using operator stature or assessed reach.
  Frequency and Family share this profile mix; the weight-based Fit-all / lift-assist comparison is deferred.
  Conservative class footprint cells remain in use, not optimal mixed-box packing.
- **Reporting:** total active envelope volume counts shared boxes once, includes estimates and blocked units, and excludes clearance, boards and packing loss.
  It is not proof of cabinet fit. UI/CSV explicitly mark lifting validation deferred, not passed.
  Further case matching and later weight/handling validation are necessary before physical moves.

#### Current HWC packed-shelf analysis

Tray-aware amendment (this analysis only): Mike, Slimjim and Cargo are outer trays; D-Tiny, Micro-D and DDX are small tray contents regardless of the volume-class label.
Recorded `tray.code` groups packages into one shelf unit. At the user's request, each recorded tray uses **assumed Mike** catalog dimensions (604 x 264 x 144 mm with the current snapshot), never labeled measured.
Only the assumed outer footprint enters residual-area accounting; inner packages remain available as case/type evidence and visible contents.
Small cases without tray links are unresolved, not standalone shelf candidates, and suppress residual-footprint inference on their shelf.
P1/P2 and parameter legends distinguish measured shelf footprints from assumed tray footprints.
Conflicting locations for one tray ID are omitted explicitly. Invalid inner measurements remain inspectable.
Inner upright bases/heights exceeding the assumed outer envelope are flagged: current D-Tiny/Micro-D/DDX heights (170/160/175 mm) exceed Mike's 144 mm outer height.
Internal clearances, nesting orientation, tray fill and capacities are not established. No automatic tray membership or container fit is inferred.
The earlier volume/count-only views and original class-grid packing/assignments remain unchanged and are explicitly labeled not tray-aware.
The optional front-row trial described below also consolidates recorded tray IDs.

**Algorithms > Current HWC packed shelves** is a separate, non-mutating experiment; it does not replace the new-room three-class packing engine or change any assignments.
It retains actual case types and supplies finer footprint groups instead of forcing three classes.

Nominal existing-cabinet dimensions supplied by the user (width x depth x overall height, mm):

| Existing cabinets | Dimensions | Notes |
| --- | --- | --- |
| KGU | 380 x 460 x 1330 | Exact cabinet name only; unknown aliases are omitted |
| J, K, L, O | 1150 x 700 x 2080 | |
| WS49-64, WS69-74 | 1640 x 500 x 1500 | No multiplication by source-image quantity |
| WS65-68 | 1210 x 750 x 2400 | |
| WS1-48 | 1100 x 700 x 2400 | |

- Assumptions: each recorded shelf is full, single layer, upright cases, no stacking; dimensions above are treated as nominal shelf footprints.
  Suffixed levels such as `2F` and `2B` mean front/back on the **same physical shelf**, sharing one footprint.
  This supersedes the earlier separate-full-shelf assumption. Only F/B units permit up to two rows; ordinary levels allow one front-access row.
  Internal clearances, shelf openings, divider geometry, trays and empty gaps are not known. Overall cabinet height is only an upper-bound rejection check, not a shelf opening.
- Count **all inventory**, all statuses, before project filtering. Known shared packages count once; unlinked barcodes provisionally count as separate boxes.
  Tray locations override member locations. Display only shelves containing project hardware, but count their external-to-project occupants too.
  Conflicting locations, non-shelf locations and unknown cabinet mappings are explicitly counted as omissions.
- Average footprint is shelf width x depth / physical-unit count. Subtract known measured footprints before dividing the residual by unknown boxes.
  Complete package dimensions override case dimensions; invalid/partial package dimensions are flagged, not replaced by catalog measurements.
  Known boxes that exceed nominal area/base fit or overall cabinet height flag contradictory geometry; no inference is offered for that shelf.
  Fully measured shelves show their implied area occupancy to challenge the packed assumption.
- Rank actual case types by multiplicative footprint difference, retaining coherent base dimensions and actual heights.
  A 1.35x footprint-similarity window is an exploratory tolerance, not confidence or fit proof. Within it, prioritize other-shelf measured links for the same type/tester, then type, then geometry-only candidates.
  Count independent packages, exclude the target shelf, and display support counts. Context never turns an out-of-window case into a match.
  Outside the window, nearest alternatives are explicitly labeled **not matches**. Cases face shortest base edge out: short edge across width, long edge into depth, without tipping or arbitrary base rotation. They must fit the nominal base and overall cabinet height; actual shelf opening fit remains unverified.
  Cylinder storage envelopes use diameter x diameter. Ideal uniform-grid capacity is only a comparison, not mixed-box packing.
- Finer groups are deterministic complete-link footprint bands: both sorted base edges must stay within 25% of every other case in a group.
  Heights do not merge into the footprint estimate; actual case dimensions, heights and envelope-volume ranges remain visible.
  The group count is data-driven, not preset; broader catalog differences cannot chain into a single wide group.
- Search/paginate source shelves, select one for type/tester-specific actual-case alternatives, or inspect all finer groups.
  Results recalculate with data refresh. This is hypothesis-based analysis; it writes neither source records nor project settings and is not included as a verified placement in the plan CSV.

#### Optional duplicated-project front-row trial

Enable `planning.frontRowTrial` only with `caseAware` and `volumeOnly`. Leave the original project unchanged and enable it on a copy.
This replaces the conservative class-cell placement engine for that project only:

- Pack each unit's own measured/estimated dimensions. Shortest **base** edge faces the aisle; the longer base edge runs into cabinet depth. No tipping, stacking or rotation to hide a non-fit.
- Ordinary units use one front-access row. Only units whose consistent source drawers end in numeric F/B levels may use a separate two-row shelf. F/B grants permission; it does not preserve old front/back position or guarantee two rows fit.
- Sum widths within each row; sum the maximum depths of occupied rows within the cabinet depth. Ordinary and F/B units are not mixed on the same shelf.
- Mixed volume-class labels are allowed. Shelf opening is the tallest placed height plus 20 mm, rounded up to 10 mm. Plinth, openings and intervening boards must fit total cabinet height. Shelves may grow only if the total still fits.
- Group each recorded tray ID once using an **assumed Mike external envelope**. Contents share one location and contribute summed retrieval scores. Do not use assumed trays as measured inference samples. Invalid inner dimensions block placement; inner-envelope conflicts remain prominent, unverified nesting warnings. Unlinked D-Tiny/Micro-D/DDX are blocked rather than placed as standalone boxes.
- Frequency processes hottest summed unit scores first. Family processes families by total score, then their hottest units. Visit cabinets by access time; reuse a compatible shelf requiring least height growth, then smallest row-width remainder, otherwise open a shelf if height permits. These are independent greedy plans and may house different sets.
- Manual per-class slot limits only reduce placements; a mixed shelf uses the minimum limit of all labels present. Report actual occupied units, not a fictional nominal spare capacity.
- Type/tester inference and explicit legacy-density fallback dimensions remain estimates. Current-source packed-shelf case candidates are **not** automatically used as placement dimensions. Neither greedy overflow nor housed estimates prove optimal or physically verified fit. Weight, reach, loads, internal tray fit and handling safety remain unassessed.

Algorithms shows R1-R3 equations with parameter definitions and per-plan totals. Hardware list, cabinet shelves and Find item show rows and evidence.
Trial CSV retains the normal 35 fields and appends `row`, `facing_width_mm`, `depth_mm`, `row_x_mm`, `row_y_mm`, `two_row_eligible`, `assumed_outer_tray`, `tray_nesting_conflict`.
Rows have independent x coordinates; rear-row y starts after the final maximum front-row depth. Shared members have identical coordinates. Planning mode is `front-row-trial`; deferred lifting fields remain blank.

#### Matched-case precise packing

Enable `planning.matchedPack` (with `caseAware`, not with the front-row trial) on a separate project. The bundled example is **New HWC room - matched cases precise packing**.

- **Weight:** recorded package weight; else the median of ≥3 weighed packages of the same case type; else box volume × the median recorded density (kg/L). Sources are shown per box and exported to CSV; estimates must be confirmed by weighing.
- **Reach and lifting** (when `volumeOnly` is off): each box's hand height is shelf surface + box height. It must lie in its size class's reach zone and pass the NIOSH lifting index with its weight. Boxes share a shelf only if a common safe height exists; cabinets are filled bottom-up with the most height-constrained shelf first, then staircase shelves, then lift-assist shelves. With `volumeOnly` on, these checks are skipped.
- **Minimum opening:** every shelf opening is at least the tallest outer tray case (Mike, Slimjim, Cargo) + 50 mm, so trays holding small hardware always fit.
- **Trays from small-hardware shelves:** WS Hardware Map exports each tray entered on a small-hardware shelf as one package (`assumed: 'small-shelf tray'`) with the tray case and the shelf's small hardware split evenly over its trays. The planner moves each such tray as one unit at the tray's own size and volume, short side facing the aisle. A tray that also holds obsolete or scrap hardware still moves whole (it is not blocked for mixed statuses). Shelves without trays are exported per item at the average small size and packed into trays by the planner.
- **Tray reach class** (`trays.reachClass`, default `T`): every tray box, recorded or planned, uses this class's reach zone and lifting check. The current room's guideline lets trays stand above eye level, so the default Tiny zone allows them from the floor up to overhead reach, then from the step. Trays are never first-level only.

- Only active storage units whose package is linked to a case type with valid dimensions are planned. Unmatched hardware, packages without a case type, and packages inside recorded trays (outer tray case not recorded) are listed as not matched, not estimated.
- Boxes stay upright as recorded (no tipping or stacking); both 90° base orientations are tried. Boxes are taken tallest first and go on the existing shelf with the lowest sufficient opening, so short boxes fill gaps before a new shelf opens. Shelf opening = tallest box on the shelf + 50 mm (5 cm), rounded up to 10 mm. Cylinder cases are drawn as circles in the shelf top view. The Hardware list hides the Size evidence column unless "Show size evidence" is ticked.
- Each shelf floor uses MaxRects best-short-side-fit with exact x/y positions; boxes placed behind another box are flagged. Shelf groups are fitted into cabinets by height; a shelf may stand in any cabinet at least as deep as the shelf needs, so 550 mm shelves can sit above an 800 mm first-level shelf. The busiest cabinet groups (by retrieval heat) are assigned first, each to the nearest cabinet (shortest modeled access time) that is deep enough and still leaves a deep-enough cabinet for every remaining group: for each depth d, groups needing ≥ d must not exceed free cabinets ≥ d. If there are more groups than suitable cabinets, the older depth-first rule is used and the rest overflow. This is a greedy heuristic, not a guarantee of minimum retrieval time.
- **First level only** (`floorOnly`, Parameters > Matched-case packing): listed case types (default **Blue Box**), whole planning classes (default **Large**) and, with `nioshFail`, every box that fails reach/NIOSH at every shelf height may only stand on the lowest shelf levels (`floorOnly.levels`, default **2**: the first two levels, where Large cases are stored today). Each such shelf sits at the plinth and opens its own cabinet, busiest first; only when there are more of these shelves than deep-enough cabinets do the least-retrieved ones go on level 2 of a cabinet opened by another (lift assist is allowed there). Only other low-level-only boxes share these shelves. With `nioshFail`, lift-assist shelves are only allowed on these levels. A low-level box with no free low level overflows. In this mode the per-class “Max weight checked” is only a fallback; NIOSH uses each box's recorded or estimated weight.
- **D cases** (`dCases`): D-class cases (names with a standalone capital D) stand on their narrow side, narrow side to the aisle and longest side into the depth (height = middle dimension), whatever order the dimensions were recorded in. With `intoTrays`, those that then fit a tray box (e.g. D-Tiny, Micro-D, DDX, Preedee (D) in a Slimjim) go into trays; with `twoRows`, the others (D-Box i–iv, Jamal-D) stand on their own shelves in front and back rows, like today's 1F / 1B shelves, and the front case counts as blocking the one behind it.
- **Measured hardware only** (`planning.measuredOnly`): leaves out small hardware on small-hardware shelves without entered trays (exported only at the assumed average size), so the plan covers matched cases and whole entered trays.
- **As stored now** (`planning.asStored`, Parameters checkbox; box-aware and class planning, not matched-case packing or the front-row trial): adds algorithm **0 · As stored now** (shown first and selected when the project opens). Every active barcode keeps its Hardware Map location: the layout cabinet named like its recorded cabinet and its recorded drawer code (each code such as `2F` or `2B` is its own shelf position, shown as `WS21/2F`). Heights come from the existing-cabinet levels built from the floor up, as on the Current room KPI page (biggest WS level number lowest, each opening fitting the tallest measured box on the level + 50 mm; built from every barcode in the project, all statuses); codes without a level number are timed at the level nearest elbow height. A shared box is one storage unit on its representative barcode's shelf. Times use the room's walks and carriage moves plus the new-room shelf-height rules with each box's own size class (vertical time, step, lift assist; whole small-hardware trays use the tray reach class, as in the new room), also in space-only projects. Space KPIs like the new room: available = width × depth × height above the lowest shelf of each cabinet (supplied sizes), used = width × depth × opening of every level holding hardware (front/back codes once), boxes = measured case volume (matched cases and entered trays). Barcodes whose cabinet is not in the layout overflow (`public/lib/as-stored.js`). Algorithms 1 and 2 still re-plan the same room.
- **Compare with the other projects** (Analysis, section 7) can compare with one chosen project or all, and lists space used / available, required space, boxes vs used, wasted vs boxes, step and lift-assist shares and cabinets per family next to the times.
- The **combined required space** KPI (Analysis tab, floor overview and Algorithms tab) is the case volume of all active hardware with matched, valid dimensions, including overflow; hardware without matched dimensions is excluded. Other KPIs (Analysis tab, cabinet panel, Algorithms tab and CSV): **space used vs available** (W × D × opening of used shelves ÷ cabinet volume above the plinth), **space required vs used** (housed box volume ÷ used shelf space; gaps count as used), and **wasted vs filled** ((used − box volume) ÷ box volume).
- Dimension-only proposal: weight, reach, loads and handling clearances are not validated.

##### Stacked cylinders in several rows

Enable **Parameters > stack identical cylindrical cases** (`planning.cylinderStack`) and/or **cylindrical cases may stand in several rows** (`planning.cylinderRows`) on a matched-case project. The bundled example is **New HWC room - matched cases, stacked cylinders in rows**, a copy of the matched-case project with both options on.

- Identical cylinders (same case type and dimensions) are stacked flat. Layers per stack = min(max cases, ⌊max height ÷ case height⌋, ⌊max weight ÷ heaviest case⌋, cabinet height limit), from `stacking.maxLayers` (3), `stacking.maxHeightMm` (300) and `stacking.maxKg` (15). These are **planning assumptions**, not verified safe limits.
- The most retrieved cases are spread over the stack tops, the next ones one layer down, and so on. A stack packs like one box; its lifting check uses the top case (highest hand) and the bottom case (lowest hand) with the heaviest single case weight.
- With rows on, cylinders and stacks get their own shelves and may stand behind each other (MaxRects without the front-row rule). Same-footprint positions are re-ordered so the busiest stacks are at the front.
- Not assessed: stack stability, case crush strength, rolling, shelf load, and the repeated lifting of blocking cases. Confirm with the packaging owner and site safety before a pilot.

##### 3 · Space-saving (families and case types together)

Enable **Parameters > also show “3 · Space-saving”** (`planning.spaceFirst`) on a matched-case project. **New HWC room – all matched hardware, all statuses** has it on. It adds a third plan next to Frequency and Family; those two are unchanged.

- **Same storage rules:** exact case sizes upright, opening = tallest box + 50 mm (at least the tray minimum), trays, cylinder stacks and rows, D cases, single front row (unless `allowBehind`), reach and NIOSH lifting, lowest-levels-only boxes and cabinet depths.
- **Goal:** the least wasted shelf space (highest **boxes vs used space**). Retrieval scores and retrieval time are ignored; only the choices the rules leave open change.
- **Order:** boxes by the opening they need, counting the tray minimum (tallest first), then the widest facing side (first-fit decreasing), then case type, then family, so identical cases and members of one family come one after another.
- **Shelf choice:** least extra headroom; then the same depth kind; then the narrowest gap left (best fit: a gap left now usually stays empty); then a shelf already holding the same case type, then the same family. A new shelf opens only when no shelf fits.
- **Shallow cabinets:** a single-row box that fits the shallowest cabinet depth (550 mm) starts a shelf that only takes such boxes. Lowest-levels-only shelves get the shallow cabinets tallest first, because they would waste the most depth (opening × unused depth) in an 800 mm cabinet.
- **Cabinets:** when stacking, a cabinet prefers shelves as deep as itself, then shelves of a family or case type it already holds. Cabinet stacks then take cabinets in cabinet order, sorted by family, each the shallowest free cabinet that is deep enough. Distance to the exit is not used.
- Inside a cylinder stack and between same-size positions on a multi-row shelf the busier case still goes on top / in front; that does not change the space.
- **Trade-off:** retrieval time is not optimized and is usually longer. With the 26 Nov 2026 snapshot: boxes vs used space 68.5 % (Family 67.5 %, Frequency 67.3 %), 1.35 m³ less waste than Family, 269 shelves instead of 272, all 4,555 storage units placed, family cohesion like the Family plan (1.85 cabinets per family), but about 101 s retrieval-weighted time instead of about 60 s.
- **What limits it:** most remaining waste follows from the rules, not from the order. Headroom is already at its lower bound (the 50 mm allowance, 10 mm rounding and the 250 mm tray minimum), and most depth waste comes from the single front row in 800 mm cabinets and from Large cases being allowed only on the first two levels (so only 32 low-level slots are in 550 mm cabinets). Greedy heuristic, not a proof of minimum waste.

#### Shared behavior and normal lifting-constrained mode

- **Physical storage units:** group case-insensitive barcode links into one package; unmatched barcodes are separate provisional units. Shelf contents, capacity demand and algorithm totals count units. Hardware list, Find item and CSV retain every barcode, with active members of a shared box using the same cabinet/shelf/slot. Unit retrieval score sums active member scores; family placement uses the first active scoped member's family/platform. CSV includes unit IDs, members, box dimensions, evidence, estimated flag, blocked reason and case snapshot.
- **New size classes:** exact three-group contiguous Jenks natural breaks minimize within-group squared deviations of **log bounding-envelope litres**, one sample per project-linked measured package. Geometric midpoints separate Tiny/Mid/Large; equal volumes never split. With fewer than three distinct linked sizes, use the measured catalog, then explicit 5 L / 25 L thresholds if that too is insufficient. Report the source, sample count and resulting thresholds in Algorithms.
- **Missing sizes:** require at least three independent measured packages from the same type/tester, otherwise type. Choose an actual median-volume representative box, retaining its dimensions together; do not infer cube dimensions from volume or divide a shared box's dimensions by its members. A missing shared box uses a conservative maximum sorted-base envelope of its member estimates. Last resort: recalculated physical-unit shelf density (shared packages counted once, tray locations respected, conflicting locations omitted), with type/tester voting and configured height. Such fallback cells are explicitly estimates.
- **Conservative packing:** sort each box's base edges; a class cell uses the largest short edge, long edge and height of its active unblocked units. Choose the better 90-degree grid orientation. If the combined cell cannot fit although its individual boxes can, allocate one whole shelf per unit. Manual capacities may only reduce this grid. Shelf opening is at least configured opening and max box height + 20 mm rounded up to 10 mm; grip height is at least configured grip and max box height. Recorded package weights can raise, never lower, configured class weight bounds. Fit-all respects the same opening minima; heavier Tiny classes do not bypass NIOSH above 175 cm.
- **Explicit overflow:** oversized boxes, partial/invalid package dimensions, shared boxes with out-of-scope members, and mixed active/excluded package statuses are blocked. Others overflow when the conservative cells and permitted shelves run out. Fit-all is a profile-search heuristic that minimizes overflow before lift-assist use and retrieval penalties, not a guarantee of zero overflow or optimal mixed-box packing. Its DP states are bounded by physically reachable class shelf counts so small per-shelf capacities do not cause demand-sized allocations.
- **Limitations:** no tipping or stacking, no optimal mixed-size packing, no tray outer-envelope or shelf-load validation. Unknown weights remain configured assumptions. The 20 mm opening margin is not a verified handling-clearance requirement. Estimated boxes must be measured and load/handling requirements checked before physical moves. Displayed class categories indicate size, not actual weight.
- **Hardware list** tab: lists all hardware in the project's source scope, including assigned, unassigned/overflow, and excluded records. Select an algorithm to see its planned cabinet, shelf and slot. Filter by planned cabinet or placement status, or search barcode, name, type, tester, family and old/planned cabinet. Results use 100-row pages. Click a barcode for placement reasoning or a planned cabinet for its floor-plan view. Filters remain when switching tabs; plan changes update the results. **Export CSV** continues to export the full project for the selected algorithm, not just filtered rows.
- **Edit project**: rename it, change the source cabinets, replace or download the layout, or delete the project.
- **Parameters**: the key parameters come first:
  - operator height;
  - walking speed (the time per metre is shown next to it);
  - picking time at the cabinet;
  - time per carriage move;
  - put-back time at the cabinet (blank = picking time) and time per blocking case moved;
  - staircase shelves: on/off, step height, extra seconds, allowed classes;
  - fit-all (algorithm 3): on/off, Large opening, extra seconds per lift-assist retrieval, NIOSH-range option.

  The advanced settings follow. Only values that differ from the defaults are stored with the project.

Old links of the form `/#project=<id>` still work and open that project's workspace.

Projects are saved on the server in `data/projects/<id>.json`, one file per project, so they can be backed up or copied. The first start creates the **New HWC room (WS1–WS80)** project from `public/layouts/hwc-new-room.json`.

### Source cabinets

The source cabinets are a comma-separated list, case-insensitive:

| Token | Meaning |
| --- | --- |
| `J` | one cabinet |
| `WS1-74` or `WS1-WS74` | a numbered range |
| `KGU*` | every cabinet starting with `KGU` |
| `*` | every cabinet |

The dialog shows how many cabinets and items match while you type.

### Round trip per retrieval

```
round trip = 2 × walking distance ÷ walking speed
           + carriage moves × time per carriage move
           + picking time
(+ in-cabinet reach penalty: seconds per cm the hand height is away from elbow height)
(+ staircase penalty, 45 s by default, if the item is on a staircase shelf)
```

Walking distance is measured along the room axes: exit → the mouth of the aisle the cabinet faces → along the aisle to the cabinet. Carriage moves only apply to mobile blocks: |parked aisle − aisle the cabinet faces|.

In a layout with **placed outlines** (see the layout format), the first leg is instead the shortest walk on a 100 mm grid from the start point around every wall, obstacle, placed cabinet and shelving block, keeping `walkClearanceMm` (150 mm by default) away from them. A placed cabinet is reached at the middle of the side it is opened from; a block cabinet at its aisle mouth, then along the aisle as before. The floor plan draws this route when a cabinet is selected.

### Staircase shelves (filling the whole cabinet)

The space above the operator's safe reach is filled with extra shelves that are used from a step (staircase). This is set in **Parameters → Staircase**: on/off, step height (default 50 cm), extra time per retrieval (default 45 s) and which classes may go there (default Tiny and Mid-size; Large is never stored on the staircase).

- **Floor shelves first.** The normal shelf layout and cabinet mix are chosen exactly as without a staircase. Each layout then gets a staircase top-up: the extra shelves that fit in the free space above it and that house the most extra value.
- A staircase shelf must pass the same lifting rules with the hand height measured from the step (V − step). It is only used when the shelf is out of reach from the floor.
- Items go on staircase shelves only when the floor shelves of their class are full, least-retrieved first. So the busiest items always stay floor-reachable, and with enough floor space the staircase shelves stay empty and the timings do not change.
- Staircase shelves are lower-case letters in the profile code (e.g. `LLTTt`), dashed in the cabinet elevation, marked 🪜 in the shelf list, and listed in the Capacity tab, the Algorithms metrics and the `staircase_access` column of the CSV export.

### Algorithm 3: Fit-all (no overflow)

Algorithms 1 and 2 only use shelves that pass the lifting rules, so in a full room some items overflow. Fit-all designs its own cabinet layout so that every active item gets a slot. Set it in **Parameters → 3 · Fit-all**: on/off, the Large shelf opening for this layout (default 580 mm; Large cases are 515–570 mm), the extra time per lift-assist retrieval (default 60 s), and an option to keep lift-assist shelves within the NIOSH range.

- **Tiers.** Each shelf is tagged *floor* (passes all lifting rules), *staircase* (passes from the step) or *lift assist* (fails the rules but the hand can still reach it: second person or lift aid). Lift-assist shelves are written with a `*` in the profile code (e.g. `LLmL*`).
- **Layout.** Every whole-cabinet stack is enumerated. A dynamic programme over the cabinets finds the mix with the fewest overflow items. An exchange search (swapping up to 3 cabinets' stacks) then minimises, in this order: lift-assist shelves in use, then the extra time per year Σ retrievals × (staircase or lift-assist penalty).
- **Placement.** Same as algorithm 1 (hottest items in the fastest cabinets, at elbow height). Floor slots are filled first, then staircase, then lift assist, so the least-retrieved items get the lift-assist shelves.
- **Where to see it.** The third button on the floor plan; the Capacity tab (fit-all layout table); Step 4 (method, equation (4.7), lift-assist shelf positions and a safety note for shelves where the hand is more than 175 cm above the stand); Find item; the `lift_assist` column of the CSV export.

## Layout file format (`hwc-layout/1`)

All lengths are in millimetres. Room coordinates: `x` grows west → east, `y` grows north → south, and (0, 0) is the room's north-west corner. Two examples are in [`public/layouts/`](public/layouts/), and both can be downloaded from the project dialog:

- `hwc-new-room.json`: the new HWC room from the drawing (2 mobile blocks, 80 cabinets);
- `example-static-room.json`: a static shelving room with rows running west–east (48 cabinets);
- `hwc-room-1-as-is.json`: Room 1 as the HWC cabinets stand now (see **Room 1** below).
- `hwc-combined-room.json`: the earlier Room 1 drawing, the current HWC room with its cabinets at their mapped positions, the walkway and the straight-cabinet room (78 placed cabinets + 2 mobile blocks, 122 cabinets; see **Room 1** below).

```jsonc
{
  "schema": "hwc-layout/1",
  "name": "New HWC room",                       // shown on the plan
  "room": { "widthMm": 9500, "depthMm": 10336 },
  "exit": { "xMm": 9500, "yMm": 5168, "widthMm": 1200, "label": "EXIT" },  // walking starts here
  "cabinet": { "widthMm": 1100, "depthMm": 800, "heightMm": 2450, "shelfThicknessMm": 2, "plinthMm": 100 },
  "naming": { "prefix": "WS", "start": 1 },     // cabinets are numbered WS1, WS2, … in file order
  "walls":  [{ "xMm": -160, "yMm": 0, "widthMm": 160, "depthMm": 10336 }],   // optional, drawn hatched
  "labels": [{ "text": "CENTRE AISLE", "xMm": 3350, "yMm": 5238, "sizeMm": 190 }], // optional
  "blocks": [ /* one or more storage blocks, see below */ ]
}
```

### Blocks

A block is a group of racks standing side by side, with aisles between them. Each rack holds one or two rows of cabinets, and the cabinets of a row stand next to each other.

| Field | Meaning |
| --- | --- |
| `id`, `name` | unique id and display name |
| `type` | `"mobile"`: carriages on rails with **one** moving aisle. `"static"`: every aisle is always open |
| `rowsRun` | `"y"`: rows run north–south and racks stand side by side west → east. `"x"`: rows run west–east and racks stand side by side north → south |
| `originMm` | `{ "x", "y" }`: the north-west corner of the block |
| `cabinetsPerRow` | number of cabinets in each row |
| `endPanelMm` | end panel at each end of a row (optional, default 0) |
| `accessEnd` | the end of the rows where operators enter the aisles. `"min"` = north/west end, `"max"` = south/east end |
| `racks` | list of racks, in order from west to east (`rowsRun: "y"`) or north to south (`rowsRun: "x"`) |
| `cabinetWidthMm` | optional per-block cabinet width (default `cabinet.widthMm`) |
| `naming` | optional `{ "prefix", "start" }` to number this block separately (e.g. `A1…`) |

**Mobile blocks** also have:

- `openAisleMm`: width of the open aisle;
- `closedGapMm`: gap between closed carriages;
- `parkedAisle`: the aisle that is normally open, numbered from 0 at the lowest x (or y).

**Static blocks** also have:

- `aislesMm`: one width, or one width per aisle between racks;
- optional `leadingAisleMm` / `trailingAisleMm` for an aisle in front of the first or behind the last rack.

### Racks

| Field | Meaning |
| --- | --- |
| `type` | `"double"`: two back-to-back rows. `"single"`: one row |
| `depthMm` | total rack depth (default: cabinet depth, ×2 for a double rack) |
| `faces` | single racks only: `"+"` if the row opens towards higher x/y, `"-"` towards lower x/y |
| `fixed` | mobile blocks only: `true` if the rack does not move (e.g. end rows fixed to the wall) |
| `name` | display name, e.g. `"Carriage 2"` |

Every row must face an aisle. A rack side with no aisle in front of it is reported as an error.

### Numbering and validation

Cabinets are numbered in this order:

1. blocks in file order;
2. racks in file order;
3. for double racks, the lower x/y side before the upper side;
4. inside a row, from the aisle-mouth end outward.

When a file is uploaded, the dialog checks it straight away and lists any errors, such as missing fields, rows without an aisle or duplicate cabinet names. Warnings, such as a block extending outside the room, do not block saving.

### Placed outlines

`placed` lists individually positioned rectangles, for rooms whose cabinets do not form regular blocks. A layout needs at least one block or one placed cabinet.

```jsonc
"exit": { "xMm": 14470, "yMm": 2265, "label": "WORK DESKS", "inside": true },  // inside: a start point on the floor
"walkClearanceMm": 150,
"placed": [
  { "id": "trace-030a", "category": "cabinet", "name": "WS1", "type": "Existing WS1–48",
    "xMm": 1214, "yMm": 3485, "sizeXMm": 1122, "sizeYMm": 725, "heightMm": 2400, "face": "auto", "notes": "" },
  { "id": "trace-001", "category": "obstacle", "name": "Pillar", "xMm": 9336, "yMm": 109, "sizeXMm": 509, "sizeYMm": 509 }
]
```

| Field | Meaning |
| --- | --- |
| `category` | `cabinet` (assignable: hardware is planned into it), `obstacle`, or `unknown` (treated as an obstacle) |
| `name` | cabinet name used in the plan, the CSV and Find item; required and unique for cabinets (use the Hardware Map name for an existing cabinet) |
| `xMm`, `yMm`, `sizeXMm`, `sizeYMm` | top-left corner and size along x / y |
| `heightMm` | cabinet height (recorded and shown; see the limitation below) |
| `face` | side the cabinet is opened from: `N`, `S`, `E`, `W`, or `auto` = the reachable long side with the shortest walk (then a short side) |

Placed cabinets are numbered after the block cabinets, in file order. Cabinets opened from the same side along about the same line (250 mm) form one face for family placement, ordered by walking distance. Validation reports a cabinet that cannot be reached from the start point, a start point inside an obstacle, and duplicate names as errors, and overlapping outlines as warnings.

**Limitation:** capacity and shelf profiles still use the one `cabinet` size of the layout for every cabinet. The footprint and height of each placed cabinet are kept for the layout and its walking routes but do not yet change how much a cabinet holds.

### Room layout editor

**Edit room layout ↗** in a project window (or **Room layout** on its home card) opens `layout-editor.html?id=<project>`, an editor for the placed outlines, in the same style as the current-room mapping:

- click an outline to edit its category, name (Hardware Map names are suggested), type, position, size, height and opening side; **Use the dimensions of** fills in a cabinet type (WS1–48, J/K/L/O, WS shelf, WS65–68, straight-room cabinet, new-room cabinet) in the outline's orientation; **Rotate 90°**, **Duplicate next to it**, **Delete**;
- drag to move (snap 1–100 mm), arrow keys nudge the selection (Shift: ×10), **Draw outline** adds one, **Set start point** (or drag the red dot) moves the start of every walk;
- Ctrl + click selects several; **Edit selected…** names them in order (`WS61-64`, rows or columns, numbers shown on the plan), sets the dimensions, height, opening side or type, moves or deletes them;
- the **Check** panel validates live and lists every cabinet with its size, opening side and walk; the selected cabinet's route is drawn; **Undo** (Ctrl+Z) keeps 100 steps.

**Save to project** stores the layout in the project file (asking first if the project changed elsewhere) and the open project window recalculates. Shelving blocks, walls and labels are shown read-only; edit them in the layout file (**Download layout**, then **Edit project → Replace with a layout file**).

### Room 1 – HWC as it is now

The project **Room 1 – HWC as it is now** (`room-1-combined-hwc`, scope `WS1-68, J, K, L, O`, first on the home page through its `order`) uses `hwc-room-1-as-is.json`, derived from `hwc-combined-room.json` (the current-room map at 15.10 mm per drawing pixel plus the straight-cabinet room from `HWC layout.pdf`). Its planning has **As stored now** on, so it opens on algorithm 0 with every active barcode in WS1–68 and J, K, L, O in its own cabinet:

- **Current room:** J, K, L, O (1150 × 700 × 2080 mm) stay at their mapped positions in the desk zone; WS65–68 (1210 × 750 × 2400 mm) stand on the other side of the partition wall directly behind them, centred on J–O and opening south into the current room. WS69–74 (not in the room yet), the old WS1–48 outlines, other departments' cabinets, desks and furniture are removed; walls, the partition between the desks and the room (opening at the top of the right-hand walkway) and the pillars stay. Walks start at the work desks.
- **WS49–64** stand in one row along the wall opposite the mobile cabinets (the HCR wall, y = 3,536 mm), from its west corner (x = 22,732 mm) eastwards, 500 mm deep and 1500 mm high (table size) but 847 mm wide as drawn: the table width of 1640 mm would need 26.2 m for 16 cabinets and the wall is 17.4 m (the space KPIs use the full 1640 × 500 × 1500 mm). They open onto the walkway, which leaves about 1 m in front of the mobile block.
- **Mobile cabinets WS1–48** in the straight-cabinet room: 24 single-sided carriages of two 1100 × 700 × 2400 mm cabinets each (table size; the drawn units are 722 × 2242 mm), facing each other in pairs, as **one mobile block** from x = 20,878 mm with one 1,426 mm open aisle. The drawing shows 22 units in two blocks, which hold only 44 cabinets and leave no room for more, so one block is the arrangement that fits 48. WS1 is at the walkway end, numbered west to east, walkway end first on each carriage. The aisle is parked between carriages 3 and 4 (WS5–WS8), the retrieval-weighted median aisle.
- All sizes are scaled from drawings and must be verified on site; the carriage count, block arrangement, parked aisle and WS numbering are assumptions to confirm. The KPIs with the hardware at its recorded cabinet are on the **Current room KPI** page (`current-kpi.html?project=room-1-combined-hwc`).

## Engine

The engine is the same as in the original planner; see the in-app tabs for the details of each step:

- `classify.js`: size classes from shelf density;
- `ergonomics.js`: NIOSH lifting check and shelf profiles;
- `capacity.js`: profile mix per cabinet (and the fit-all layout of algorithm 3);
- `assign.js`: frequency and family placement (algorithm 3 reuses the frequency placement);
- `matched-pack.js`: matched-case precise packing, tray boxes, cylinder stacks and blocking-case counts;
- `handling.js`: pilot indicators (cases stored, retrieval / return time, blocking cases moved) and the observation summary.

The room model is in `room.js` (shortest-path grid in `grid-route.js`, also used by the current-room KPI), `plan.js` runs one project, and the project files are handled by `server/projects.js`. A project file may have an `order` (0–9999): projects with an order come first on the home page.

### Equations in the workspace

Each step tab shows its equations typeset as math, numbered (1.1), (2.2) and so on, with a symbol legend. They use the same symbols throughout:

| Symbol | Meaning |
| --- | --- |
| ρ, τ | shelf density and size thresholds |
| λ | NIOSH lifting index |
| φ, ω | retrieval score and value |
| θ, μ | round-trip time and carriage moves |
| Φ, Δ | family heat and family spread |

The Algorithms tab has a full notation list. Equations are written in a small TeX-like syntax and converted to MathML in the browser (`public/ui/math.js`), so no external library or internet access is needed.

### Web files

| File | Purpose |
| --- | --- |
| `public/index.html`, `public/home.js` | home page: project cards, new / duplicate / delete |
| `public/project.html`, `public/app.js` | one project's workspace |
| `public/lib/spare-capacity.js` | Spare capacity tab: new boxes per detailed size class that still fit each matched-case plan |
| `public/layout-editor.html`, `public/layout-editor.js`, `public/lib/layout-edit.js` | room layout editor for placed outlines |
| `public/ui/shared.js` | API helper and the new / edit project dialog, shared by both pages |
| `public/ui/math.js` | equation rendering |
