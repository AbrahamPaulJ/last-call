# Last Call

**TL;DR** On Dec 11, 54% of CrunchCo's warehouse can no longer ship to a store. Most of it has not expired: 61,189 units, $317,034
at cost, are still good but have fewer than 21 days left. Last Call gives Sam one page with every one of those lots: where it
should go (outlet store, staff shop, short-life basket, food bank or bin), by which day, and how much money comes back. Sam
approves or changes it. InterSystems Supply Chain Orchestrator (SCO) records the decision and closes its issue, and Undo takes it
back. A second page shows why it keeps happening, and the third is the contest dashboard.

```bash
git clone https://github.com/AbrahamPaulJ/last-call.git
cd last-call
docker compose up -d --build --wait
```

Then open **http://localhost:52773/lastcall/** (with the slash at the end). No login, no API key, no manual step.

![The Last Call page](docs/img/last-call.png)

## Five minutes as Sam

1. **Read the top.** How much is too old for stores, what comes back, and what waiting until Monday costs.
2. **Press "Approve all" under "Act today".** These lots lose their best offer tomorrow. They move to the pull sheet on the right,
   and SCO closes one issue per lot.
3. **Press "See it in SCO"** on one of them. You see the inventory record, the closed issue with Sam's name, the decision and the
   options SCO stored with the issue.
4. **Press "Undo".** The same SCO issue opens again and the lot gets its old status back.
5. **Press "Show 13 lots" under "Next week", then "Change"** on the 6,164 butter cookies, and give the outlet more than its weekly limit. The money follows as you type.
6. **Press "See Monday morning".** What was approved but not ticked off is now overdue, and the list has moved on.
7. **Open "Next in line".** Lots that cross the 21-day line this week, the store orders that could still take them, and
   $449,985 of goods on order that nothing needs before February.
8. **Open "Warehouse".** Late suppliers, late orders, revenue, humidity, and the next lot to pick.

"Start over" at the bottom of the page puts everything back.

## What is data and what is an assumption

| From the CrunchCo files | Assumptions, all on the screen under "Your prices" |
|---|---|
| Lots, units, expiry days, orders, deliveries | Outlet store: pays 30% of our cost, needs 7 days left, takes 1,000 units of an item a week |
| Unit cost: purchase order line value / quantity. Every item has exactly one price in all 2,974 lines. | Staff shop: pays 50% of our cost, needs 1 day left, takes 100 units of an item a week |
| Basket list price: store order line value / quantity | Short-life basket: sells at half the list price, $4 for wrap and packing, needs 7 days left, 100 of a kind a week |
| Recipes: SCO's bill of materials | Food bank: free, needs 2 days left. No tax benefit counted. Bin: $0.10 a unit |

The files have no outlet, staff shop or food bank in them, so **the money on the first page is a plan, not a result**. Put in your own
prices and it plans again. Boxes and wrap carry expiry dates too (4,056 units). Cardboard does not go stale, so the app says "check the date"
and never counts them as money back.

## The four tasks

| Task | What you get | SCO and IRIS features | Code |
|---|---|---|---|
| 1. Supplier performance | 59.6% of deliveries came by the day the supplier promised. By the date on our own order it is 82.8%. Both are shown per supplier. | Analytics cube on `SC.Data.SupplyShipment`, two Business KPIs | [Suppliers.cls](src/LastCall/Cube/Suppliers.cls), [Setup.cls](src/LastCall/Setup.cls) |
| 2. Next-expiring lot | `GET /lastcall/api/next-lot/PART007`, with the skipped lots and why | IRIS REST on `SC.Data.ProductInventory` | [NextLot.cls](src/LastCall/NextLot.cls), [openapi.json](web/openapi.json) |
| 3. Humidity alerts | One SCO issue per damp spell, not one per hour | Business service (HTTP), BPL process, DTL, custom SCO objects, cube, Business KPI that raises the issue | [Weather](src/LastCall/Weather) |
| 4. Dashboard | The Warehouse page, and an IRIS BI dashboard with the same numbers | Five cubes, seven Business KPIs, IRIS BI dashboard | [Dashboard.cls](src/LastCall/Dashboard.cls), [Warehouse.cls](src/LastCall/Warehouse.cls) |

The IRIS BI dashboard is at
[Last Call/Warehouse](http://localhost:52773/csp/sc/_DeepSee.UserPortal.DashboardViewer.zen?DASHBOARD=Last%20Call/Warehouse.dashboard).
Log in with `SuperUser` / `SYS`, the image's own demo login.

**Rules, so you can compare our numbers with others**

- A lot ships to a store when it has **21 days or more** left. Exactly 21 still ships (the organisers said either is fine). Counting those
  3,380 units as too old would give 64,569 instead of 61,189.
- "Today" is Friday Dec 11 2026, the day of the snapshot. The arrows at the top move it.
- An order is late when it has not fully shipped and the ship day we committed to has passed: 93 orders.
- Damp means 85% humidity or more, 12 hours in a row. Readings are outdoors. We have no sensor inside and do not pretend to.

## Last Call on top of SCO

```
SCO inventory > cube LastCallLots > Business KPI LastCallLotsToDecide > SCO opens one issue per lot
                                                                             |
    Embedded Python planner < BPL issue analysis: names the lot, stores the options as action scenarios
             |
        Sam approves > SC.Data.LotDecision + lot status + issue closed (one transaction) > Undo reverses all three
```

- **The planner** is [about 170 lines of plain Python](python/lastcall/planner.py) that run inside IRIS. The channel that pays best picks first. Each week it takes the lots
  that run out of time first, up to its limit. What nobody pays for can become a short-life basket if SCO's bill of materials has a recipe
  that can be packed from give-away stock alone, for example the Nutcracker Nut Sampler: almonds, cashews and mixed nuts. The oldest lot in a basket sets its last day. The rest goes to the food bank while there is time. Every lot has its reason in one or two
  sentences.
- **Issues** are SCO's own: opened by the KPI, closed through SCO, and closed by SCO itself when a lot no longer matches.
- **Decisions are never deleted.** Undo marks them "undone".
- **Next in line** adds all open store orders to the whole demand plan up to Jan 31, which overstates the need on purpose. Stock counts
  only for days on which it can still ship. What is left over can be held back.

## Install

| | |
|---|---|
| Needs | Docker with Compose v2, about 4 GB of free memory and 8 GB of disk |
| First start | 2 minutes on our machine once the SCO image is there. The image itself is a 1.6 GB download. |
| Tested on | @@PLATFORM@@ |
| Not tested on | macOS and Docker Desktop. The SCO image is x86-64. |
| Other port | `LASTCALL_PORT=8080 docker compose up -d --build --wait` |
| Live weather | `WEATHER_URL=https://api.open-meteo.com/v1/forecast docker compose up -d` |
| Stop and remove | `docker compose down` |

The build downloads the CrunchCo files from the contest repository at commit `90f15b9`, checks their checksum, loads them into SCO and builds the
cubes. The weather container replays real Open-Meteo readings for Harrisburg, recorded on Dec 19, so the app needs no internet once it is built.

The page opens without a login because it is a demo. `LASTCALL_LOGIN=1 docker compose up -d --build --wait` makes it ask for an IRIS user.

## Tests

```bash
docker compose exec sco python3 -m unittest discover -s /opt/lastcall/tests
```

@@TESTS@@ They start the app over, so your clicks are lost.

- [test_numbers.py](tests/test_numbers.py) works out the numbers on the screen again from the raw CSV files, with separate code.
- [test_decisions.py](tests/test_decisions.py) approves, changes, undoes and moves the day through the API, and reads back what SCO holds.
- [test_api.py](tests/test_api.py) checks the shape of every answer and that wrong requests change nothing.
- [test_planner.py](tests/test_planner.py) compares the planner with every possible plan on 120 small random cases.

## Limits

- One warehouse, one stock count. Nothing is known about sales after Dec 11, also when you look at Monday.
- Approving does not lower the stock in SCO. A lot is marked and reserved for its way out; taking it off the books is left to the real stock count.
- The weekly limits are per item. A truck size or a driver is not planned.

## Bonuses

| Bonus Title | Proof | Added |
|---|---|---|
| Build Your Own Dataset | New SCO tables the app runs on: [HumidityReading](src/SC/Data/HumidityReading.cls) (filled from [recorded weather](weather/recorded.json)), [DampSpell](src/SC/Data/DampSpell.cls), [DisposalChannel](src/SC/Data/DisposalChannel.cls), [LotDecision](src/SC/Data/LotDecision.cls) | + |
| Business Intelligence Visualization | | |
| Embedded Python | [planner.py](python/lastcall/planner.py), [service.py](python/lastcall/service.py), [load_data.py](python/lastcall/load_data.py), called from [Planner.cls](src/LastCall/Planner.cls) | + |
| Docker Container Usage | [docker-compose.yml](docker-compose.yml), [Dockerfile](Dockerfile), commands above | + |
| IPM Package Deployment | | |
| Online Demo | | |
| Implement an InterSystems Community Idea | | |
| Find a Bug in Supply Chain Orchestrator | | |
| Complete the Survey | | |
| First Article on Developer Community | | |
| Second Article on Developer Community | | |
| Video | | |

## Who made this, and how

Abraham Paul Jaison, Adelaide. I picked the problem and decided what the app should do. Claude Code (Anthropic) wrote most of the code and
drafted this text. The app itself uses no AI model: every recommendation follows the rules above and can be checked by hand.

MIT licence. Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0). Dataset by InterSystems, from
[sc-developer-contest-setup](https://github.com/isc-chlangle/sc-developer-contest-setup).
