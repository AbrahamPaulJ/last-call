# Last Call

**Try it now: https://last-call.longtail-apps.workers.dev/** No login. In a few seconds you get a warehouse of your own for an hour, with the real SCO behind it, so press everything.

**TL;DR** On Dec 11, 54% of CrunchCo's warehouse can no longer ship to a store. Most of it is not past its date: 61,189 units, $317,034
at cost, with fewer than 21 days left. Last Call tells Sam what to do with every one of those lots, by which working day, and what
waiting costs: **about $10,700 is gone by Monday**, if a local grocer pays 20% of cost and takes it the same day. Both are
[our assumptions](#what-is-data-and-what-is-an-assumption); if the grocer needs a day's notice it is $1,526. Sam
approves or changes it, and InterSystems Supply Chain Orchestrator (SCO) records the decision and closes its issue. Then **the grocer and the food
bank answer on a page of their own**: all, some or none. What they leave comes back to Sam with the next best plan, and money counts as agreed only
after a yes. A second page stops the next wave: $449,985 is on order that nothing needs before February, and each supplier is asked, on their own
page, to hold it back. The third page is the contest dashboard.

On your own machine:

```bash
git clone https://github.com/AbrahamPaulJ/last-call.git
cd last-call
docker compose up -d --build --wait
```

Then open **http://localhost:52773/lastcall/** (with the slash at the end). No login, no API key, no manual step.

![The Last Call page](docs/img/last-call.png)

Sam approves, the grocer answers on a phone, and what the grocer left comes back with a new plan:

![The page of the grocer beside the page of Sam, seconds after the grocer has answered](docs/img/answer.png)

## Five minutes as Sam

1. **Read the left side.** The big number comes from CrunchCo's files: what the stock cost that stores can no longer take. The yellow one is our estimate of
   what is lost if nothing happens before Monday. Each bar below is a working day:
   its length is the money the plan still gets if Sam waits until that day, and the yellow end goes that night.
2. **Look at the right side.** Today's load, door by door. One block is 100 units.
3. **Press "Approve all 37".** The blocks fill, the money turns blue, and SCO closes one issue per lot.
4. **Now be the grocer.** Press "Open their page" and put it beside Sam's page. Take everything, but type 0 for a few lines, and send it. Sam's page
   hears it within a few seconds: what they took is agreed, what they left came back, and the same SCO issues are open again. Press "Approve the new plan".
5. **Press a lot's name** for the reason, the split and "See it in SCO": the inventory record, the issue, the decision and the options SCO stored.
   "Change the split" counts the money while you type. "Undo" takes one decision back, "Undo all 37" in the pull sheet takes all of them.
6. **Press "Go to Mon Dec 14"** and see what Friday cost.
7. **Open "Next in line"** and press "Ask the suppliers to hold it back". Six suppliers get a page each, and SCO keeps one issue open per supplier until they
   answer. Say yes as one of them: their purchase orders in SCO get smaller. Undo puts them back. The page also shows the lots that cross the 21-day line
   this week, 36,547 units to sell ahead by early January, $449,985 of goods on order that nothing needs, and the trucks to call about.
8. **Open "Warehouse".** Late suppliers, late orders, revenue, humidity, and the next lot to pick.

"Start over" at the top right puts everything back.

## What is data and what is an assumption

| From the CrunchCo files | Our assumptions, all under "Your prices" on the page |
|---|---|
| Lots, units, expiry days, orders, deliveries | A **local discount grocer** pays 20% of our cost, needs 7 days left, and takes 100 to 1,000 units of an item a week |
| Unit cost: purchase order line value / quantity. Every item has exactly one price in all 2,974 lines. | **Our own truck** drops the load off the same day |
| Recipes: SCO's bill of materials | The **food bank** comes free of charge on a working day before the date on the pack, and wants a call one working day ahead |
| Store prices: store order line value / quantity | The bin costs $0.10 a unit |

The files have no grocer and no food bank in them, so **the money on the first page is an estimate, not a result**. How much it moves:

| | Whole plan | Gone by Monday |
|---|---|---|
| As assumed, 20% of cost | $25,296 | $10,702 |
| The grocer pays 10% | $12,062 | $5,532 |
| The grocer pays 30% | $38,530 | $15,873 |
| The grocer needs one day's notice | $14,955 | $1,526 |

We found no solid public figure for what a closeout buyer pays, so we show the range. Two more ways out are switched off at the start, because
they are harder to defend in the busiest week: a staff shop, and short-life gift baskets packed only from stock nobody pays for.

**Food past its date** is not written off. 11,717 units are past the date or too close to it for a normal pickup. The app says "ask the food bank
first, bin it if they say no", and counts it as binned until they say yes. Check whether the label is a best-by or a use-by date: the files do not say.

**Boxes and wrap** carry expiry dates too (4,056 units). Cardboard does not go stale, so the app says "check the date" and counts no money for them.

## The four tasks

| Task | What you get | SCO and IRIS features | Code |
|---|---|---|---|
| 1. Supplier performance | 59.6% of deliveries came by the day the supplier promised. By the date on our own order it is 82.8%. Both are shown per supplier. This counts deliveries that have arrived; 22 more are overdue and still on the road. | Analytics cube on `SC.Data.SupplyShipment`, two Business KPIs | [Suppliers.cls](src/LastCall/Cube/Suppliers.cls), [Setup.cls](src/LastCall/Setup.cls) |
| 2. Next-expiring lot | `GET /lastcall/api/next-lot/PART007`, with the skipped lots and why | IRIS REST on `SC.Data.ProductInventory` | [NextLot.cls](src/LastCall/NextLot.cls), [openapi.json](web/openapi.json) |
| 3. Humidity alerts | One SCO issue per damp spell, not one per hour | Business service (HTTP), BPL process, DTL, custom SCO objects, cube, Business KPI that raises the issue | [Weather](src/LastCall/Weather) |
| 4. Dashboard | The Warehouse page, and an IRIS BI dashboard with the same numbers | Five cubes, seven Business KPIs, IRIS BI dashboard | [Dashboard.cls](src/LastCall/Dashboard.cls), [Warehouse.cls](src/LastCall/Warehouse.cls) |

The IRIS BI dashboard is at
[Last Call/Warehouse](http://localhost:52773/csp/sc/_DeepSee.UserPortal.DashboardViewer.zen?DASHBOARD=Last%20Call/Warehouse.dashboard).
Log in with `SuperUser` / `SYS`, the image's own demo login.

**Rules, so you can compare our numbers with others**

- A lot ships to a store when it has **21 days or more** left. Exactly 21 still ships (the organisers said either is fine). Counting those
  3,380 units as too old would give 64,569 instead of 61,189.
- "Today" is Friday Dec 11 2026, the day of the snapshot. The button at the top goes on by one working day.
- An order is late when it has not fully shipped and the ship day we committed to has passed: 93 orders.
- Trucks to stores run every day: 1,091 of CrunchCo's 4,204 past store shipments left on a Saturday or Sunday. The grocer and the food bank
  are planned for working days only.
- Damp means 85% humidity or more, 12 hours in a row. Readings are outdoors. We have no sensor inside and do not pretend to.

## Last Call on top of SCO

```
SCO inventory > cube LastCallLots > Business KPI LastCallLotsToDecide > SCO opens one issue per lot
                                                                             |
    Embedded Python planner < BPL issue analysis: names the lot, stores the options as action scenarios
             |
        Sam approves > SC.Data.LotDecision + lot status + issue closed (one transaction) > Undo reverses all three
             |
   the buyer answers on their page > SC.Data.DoorAnswer > took it: agreed
                                                        > left it: the same issue opens again > planner: next best door
```

- **The planner** is [plain Python](python/lastcall/planner.py) that runs inside IRIS. The grocer and the food bank take nothing on a weekend or a holiday. A lot makes one
  trip to a door, and none for fewer than 100 units. For every item it tries every way to spread the lots over the weeks and takes the one that sells
  most. What nobody pays for goes to the food bank while there is time. Every lot has its reason in one or two sentences.
- **The answers.** Everybody outside gets a link with a key nobody can guess, and sees only their own lines: no costs, no other buyers. A buyer who takes
  less than offered is not offered more of that item. An answer counts once, and not after its day has passed. "Start over" makes old links worthless.
- **Purchase orders.** Suppliers are asked about the latest deliveries first. We open one SCO issue per supplier, and it closes
  with their last answer. A yes lowers the line and the order value in SCO and
  [OrderHold](src/SC/Data/OrderHold.cls) keeps the old numbers for Undo. A test works out the need again from the raw files: what is left on order covers it.
- **Issues** for lots and damp air are SCO's own: opened by the KPI, closed through SCO, and closed by SCO itself when a lot no longer matches.
- **Undo never deletes a decision**, it marks it "undone". Only "Start over" and a new install clear them.
- **Next in line** adds all open store orders to the whole demand plan up to Jan 31, which overstates the need on purpose. Stock counts
  only for days on which it can still ship. What is left over can be held back, or sold ahead while it is fresh.

## Install

| | |
|---|---|
| Needs | Docker with Compose v2, 4 GB of free memory to be safe (the containers are capped at 2.6 GB) and 8 GB of disk (the finished image is 6.2 GB) |
| First start | 2 minutes on our machine once the SCO image is there. The image itself is a 1.6 GB download. |
| Tested on | Docker 29 in WSL2 (Ubuntu) on Windows 11, opened in Chromium. 16 GB of memory in all. |
| Not tested on | macOS, Docker Desktop and ARM. The SCO image exists for x86-64 and arm64; we ran only x86-64. |
| Other port | `LASTCALL_PORT=8080 docker compose up -d --build --wait` |
| Weather straight from Open-Meteo, for the week of the app's day | `WEATHER_URL=https://api.open-meteo.com/v1/forecast docker compose up -d` |
| Stop and remove | `docker compose down` |

The build downloads the CrunchCo files from the contest repository at commit `90f15b9`, checks their checksum, loads them into SCO and builds the
cubes. The weather container replays hourly Open-Meteo values for Harrisburg, taken on Dec 19. So on Dec 11 the "forecast" is the weather that came. The app needs no
internet once it is built.

The page opens without a login because it is a demo. It runs with its own IRIS role instead of `%All`: it can read and write SCO's database and use its cubes, but not manage the server or its users.
Do not put it on an open network like this. The [online demo](https://last-call.longtail-apps.workers.dev/) is the same image with a gate in front: every visitor gets a
separate container, only the pages under `/lastcall/` go through, and SCO's own pages, such as the IRIS BI dashboard, stay closed there.

### Or with IPM, into an SCO you already run

The SCO image comes without IPM, and IPM can not be installed in the `SC` namespace directly
([sco-bug-reports#33](https://github.com/intersystems-community/sco-bug-reports/issues/33)). Install it in `%SYS` and map it. In an IRIS terminal:

```
set $namespace = "%SYS"
set r = ##class(%Net.HttpRequest).%New(), r.Server = "pm.community.intersystems.com", r.SSLConfiguration = "ISC.FeatureTracker.SSL.Config"
do r.Get("/packages/zpm/latest/installer"), $system.OBJ.LoadStream(r.HttpResponse.Data, "c")
zpm "enable -map -globally"
set $namespace = "SC"
zpm "load /path/to/last-call"
do ##class(LastCall.Setup).InstallFromPackage()
```

The last line prints every step and takes about a minute. It worked when `zpm "list"` shows `last-call 1.1.0` and `http://<host>:<port>/lastcall/api/health` gives the number of lots and issues. Stock
quantities already in SCO stay as they are; empty cost, value and lot number fields are filled. The setup restarts SCO's production and lets it analyse
one issue a second instead of one every 30 seconds. Only an empty SCO gets the CrunchCo files. The weather comes from Open-Meteo, for the week of the
app's day. That day is fixed to the contest snapshot, Dec 11 2026 to Jan 1 2027.

## Tests

```bash
docker compose exec sco python3 -m unittest discover -s /opt/lastcall/tests
```

66 tests, a bit over a minute. They start the app over, so your clicks are lost.

- [test_numbers.py](tests/test_numbers.py) works out the numbers on the screen again from the raw CSV files, with separate code: the money for every day of waiting included.
- [test_decisions.py](tests/test_decisions.py) approves, changes, undoes and moves the day through the API, and reads back what SCO holds.
- [test_handshake.py](tests/test_handshake.py) plays a grocer and a food bank who say yes, take half, refuse everything, answer twice, answer too late or use a wrong link. After every answer all units must still add up.
- [test_holds.py](tests/test_holds.py) plays the suppliers, and checks with separate code that nothing we need is held back.
- [test_api.py](tests/test_api.py) checks the shape of every answer and that wrong requests change nothing.
- [test_readme.py](tests/test_readme.py) reads the money, stock and order figures on this page back from the running app.
- [test_planner.py](tests/test_planner.py) compares the planner with every possible plan on 120 small random cases (grocer and food bank, no minimum load).

## Limits

- One warehouse, one stock count. Nothing is known about sales after Dec 11, also when you look at Monday.
- Approving does not lower the stock in SCO. A lot is marked with its way out, and the next-lot API no longer offers it. Taking it off the books is left to the real stock count.
- The weekly limits are per item. Truck size and driver are not planned. On Friday the plan needs the grocer to take 11,480 units the same day.
- "Approved" means Sam has decided, "agreed" means the buyer said yes on their page. The app sends no mail: Sam sends the links.
- The buyers' prices are ours until they answer. They can say how many, not for how much.
- We count no cancellation fee for orders that suppliers hold back. The files do not mention one.

## Bonuses

| Bonus Title | Proof | Added |
|---|---|---|
| Build Your Own Dataset | New SCO tables the app runs on: [HumidityReading](src/SC/Data/HumidityReading.cls) (filled from [recorded weather](weather/recorded.json)), [DampSpell](src/SC/Data/DampSpell.cls), [DisposalChannel](src/SC/Data/DisposalChannel.cls), [LotDecision](src/SC/Data/LotDecision.cls), [DoorAnswer](src/SC/Data/DoorAnswer.cls), [OrderHold](src/SC/Data/OrderHold.cls) | + |
| Business Intelligence Visualization | | |
| Embedded Python | [planner.py](python/lastcall/planner.py), [service.py](python/lastcall/service.py), [load_data.py](python/lastcall/load_data.py), called from [Planner.cls](src/LastCall/Planner.cls) | + |
| Docker Container Usage | [docker-compose.yml](docker-compose.yml), [Dockerfile](Dockerfile), commands above | + |
| IPM Package Deployment | [module.xml](module.xml), [install with IPM](#or-with-ipm-into-an-sco-you-already-run), tested on a plain SCO container | + |
| Online Demo | https://last-call.longtail-apps.workers.dev/ no credentials needed, one private SCO container per visitor | + |
| Implement an InterSystems Community Idea | | |
| Find a Bug in Supply Chain Orchestrator | [sco-bug-reports #115](https://github.com/intersystems-community/sco-bug-reports/issues/115): `AddBusinessItem` adds the same production item twice and reports success | + |
| Complete the Survey | Submitted on Dec 21, 2026 | + |
| First Article on Developer Community | | |
| Second Article on Developer Community | | |
| Video | | |

## Who made this, and how

Abraham Jaison, Adelaide. I picked the problem and decided what the app should do. Claude Code (Anthropic) wrote most of the code and
drafted this text. The app itself uses no AI model: every recommendation follows the rules above and can be checked by hand.

MIT licence. Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0). Dataset by InterSystems, from
[sc-developer-contest-setup](https://github.com/isc-chlangle/sc-developer-contest-setup). Font: Barlow Condensed, SIL Open Font License
([licence](web/condensed-LICENSE.txt)), used where Bahnschrift is not installed.
