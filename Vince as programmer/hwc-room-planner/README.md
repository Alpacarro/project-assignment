# HWC Room Planner

Planning website for the **new Hardware Control room**. It covers 80 cabinets, WS1–WS80, laid out as in the room drawing. It reads live data from the two existing sites and decides which hardware goes where.

| Source | Endpoint used | What it provides |
| --- | --- | --- |
| WS Hardware Map (`:5173`) | `GET /api/inventory` | hardware, type, tester, old cabinet / level / slot |
| Hardware Retrieval Lookup (`:4000`) | `GET /api/hardware/export/data` | status + retrieval counts (month / year / 3 yr / 5 yr / all) |

Scope: old cabinets **WS1–WS74 and J, K, L, O**. OBSOLETE and SCRAP are excluded by default; you can change this in Settings.

## Run

```powershell
npm start            # http://127.0.0.1:5180
npm test             # engine unit tests (node:test, no dependencies)
```

The first load reads both sources. The retrieval export takes about 1 minute. The joined snapshot is cached in `data/dataset.json`, and **Refresh data** re-reads both sites. Override the source URLs with `HW_MAP_URL`, `RETRIEVAL_URL` and `PORT`.

### VS Code shortcut

Use **Terminal > Run Task** in this folder, `../hw-retrieval-lookup` or `../hwc-project-planner`:

- **Start HWC Room Planner**: http://127.0.0.1:5180/
- **Start HWC Project Planner**: http://127.0.0.1:5181/. This is the multi-project version of this planner: each project has its own layout file, source cabinets and parameters.
- **Start all websites**: also starts the Hardware Retrieval Lookup (:4000) and the WS Hardware Map (:5173, API :4170), which the planners read from, plus the FT Hardware Retrieval Lookup (:4100) and the HWC Project Planner (:5181).

Leave the task terminals running while you use the sites. Stop them with **Terminal > Terminate Task**.

## How the plan is built

1. **Size classes** (`public/lib/classify.js`). Count the items on every old shelf level (e.g. `WS3/5`, `WS21/2F`).
   - **Large** = fewer than 20 items per shelf.
   - The remaining shelves form two clusters. A 2-class Jenks natural break on log(count) splits them into **Mid** and **Tiny** (currently Mid = 20–57, Tiny ≥ 58).
   - Items without a usable level (cabinet O uses drawer code `O`) inherit the majority class of their type + tester.
2. **Lifting limits** (`public/lib/ergonomics.js`). Each shelf is checked with the Revised NIOSH Lifting Equation (the method in the OSHA Technical Manual) at the heaviest weight of its class: Large 14 kg, Mid 7 kg, Tiny 2 kg.
   - The check uses body landmarks for a 165 cm operator.
   - Hard zones also apply: Large from knee to shoulder, Mid up to eye level, Tiny within overhead reach.
   - A depth-first search over shelf stacks in the 2450 mm cabinet (2 mm shelves) gives the safe **shelf profiles**, such as `LLTT` and `LMMT`.
3. **Capacity** (`public/lib/capacity.js`). Chooses how many cabinets get each profile, maximising Σ(1 + retrieval score) of the housed items. Whatever does not fit is reported as overflow.
4. **Placement** (`public/lib/assign.js`):
   - **Frequency based**: cabinets are visited by round-trip time from the exit (walking + mobile-carriage moves). Each takes the profile and items that capture the most retrievals, and the hottest items go on the shelf nearest elbow height.
   - **Family based**: families are identified by device code (CL65, MS62…) and grouped by tester platform. They are streamed along a contiguous path of cabinet faces, and a family-synchronous fill keeps each family's Large, Mid and Tiny parts in the same cabinet or face.

Every assumption (weights, shelf openings, grip heights, NIOSH parameters, walking speed, carriage time, capacities) can be edited in **Settings**. The plan recomputes in the browser. The *Find item* tab and each cabinet panel show the reasoning behind every assignment.

## Room model

Geometry follows the drawing: 9500 × 10336 mm, a north and a south block, and a 1300 mm centre aisle with the exit at its east end. Each block has, from west to east:

- a fixed row;
- four mobile carriages (two back-to-back rows each, 1610 mm);
- one 1020 mm moving aisle;
- a fixed row.

Each row holds 4 cabinets of 1100 mm. Numbering: WS1–WS40 north, WS41–WS80 south. Rows go from the west wall to the east, and positions from the centre aisle out to the wall. The moving aisle is assumed parked as drawn, between carriage 4 and the east fixed row.
