"""Every number on the screen, worked out again from the raw CSV files with separate code, and compared with what SCO says."""
import itertools
import json
import os
import unittest
from collections import Counter, defaultdict
from datetime import date

from common import DATA, HERE, call, get, rows

TODAY = date(2026, 12, 11)


def day(text):
    return date.fromisoformat(text[:10])


def left(row):
    return (day(row["ExpirationDate"]) - TODAY).days


class Numbers(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        call("POST", "/reset", {})
        cls.lots = [r for r in rows("productInventory") if float(r["Quantity"]) > 0]
        lines = rows("purchaseOrderLines")
        cls.cost = {r["ProductId"]: float(r["Value"]) / float(r["Quantity"]) for r in lines}
        cls.names = {r["ID"]: r["Name"] for r in rows("products")}
        cls.plan, cls.warehouse = get("/plan"), get("/warehouse")

    def test_one_unit_cost_per_item(self):
        seen = defaultdict(set)
        for r in rows("purchaseOrderLines"):
            seen[r["ProductId"]].add(round(float(r["Value"]) / float(r["Quantity"]), 4))
        self.assertEqual({len(v) for v in seen.values()}, {1})

    def test_headline(self):
        good = [r for r in self.lots if 0 <= left(r) < 21]
        totals = self.plan["totals"]
        self.assertEqual(totals["goodButTooOld"]["units"], sum(float(r["Quantity"]) for r in good))
        self.assertEqual(totals["goodButTooOld"]["units"], 61189)
        self.assertAlmostEqual(totals["goodButTooOld"]["cost"], sum(float(r["Quantity"]) * self.cost[r["ProductId"]] for r in good), 2)
        self.assertEqual(totals["expired"]["units"], sum(float(r["Quantity"]) for r in self.lots if left(r) < 0))
        self.assertEqual(totals["exactlyOnLimit"], sum(float(r["Quantity"]) for r in self.lots if left(r) == 21))

    def test_list_holds_exactly_the_old_lots(self):
        self.assertEqual({l["lot"] for l in self.plan["lots"]}, {r["id"] for r in self.lots if left(r) < 21})

    def test_money_adds_up(self):
        pay = {"outlet": 0.2, "foodbank": 0, "recheck": 0}
        for lot in self.plan["lots"]:
            for line in lot["lines"]:
                each = -0.1 if line["channel"] == "bin" else pay[line["channel"]] * self.cost[lot["item"]]
                self.assertAlmostEqual(line["cash"], line["units"] * each, 1)
        self.assertAlmostEqual(self.plan["totals"]["waiting"]["cash"], sum(l["cash"] for l in self.plan["lots"]), 1)

    def grocer(self, today):
        """What the grocer can take of Friday's list, at cost, found by trying every week for every lot.
        1,000 units of an item a week, 100 at least, 7 days left, working days only."""
        ahead = [date.fromordinal(today.toordinal() + i) for i in range(30)]
        open_days = [d for d in ahead if d.strftime("%a") not in ("Sat", "Sun") and d != date(2026, 12, 25)]
        money = 0
        for item in {r["ProductId"] for r in self.lots} - {"PART016"}:
            lots = sorted((day(r["ExpirationDate"]), int(float(r["Quantity"]))) for r in self.lots if r["ProductId"] == item and 7 <= left(r) < 21)
            weeks = [[None] + sorted({d.isocalendar()[1] for d in open_days if (expires - d).days >= 7}) for expires, _ in lots]
            best = 0
            for pick in itertools.product(*weeks):
                room, sold = Counter(), 0
                for week, (_, units) in zip(pick, lots):
                    take = min(units, 1000 - room[week]) if week else 0
                    if take >= 100:
                        room[week] += take
                        sold += take
                best = max(best, sold)
            money += best * self.cost[item]
        return money

    def test_range_and_waiting(self):
        food = [(day(r["ExpirationDate"]), float(r["Quantity"])) for r in self.lots if left(r) < 21 and r["ProductId"] != "PART016"]
        # A pickup comes before the date and one working day after the call: Monday after a call on Friday, Tuesday after a call on Monday.
        ask_friday, ask_monday = (sum(q for e, q in food if e <= d) for d in (date(2026, 12, 14), date(2026, 12, 15)))
        totals = self.plan["totals"]
        self.assertEqual(totals["askFirst"]["units"], ask_friday)
        self.assertEqual(totals["wait"]["units"], ask_monday - ask_friday)
        friday, monday = self.grocer(TODAY), self.grocer(date(2026, 12, 14))
        for r in totals["range"]:
            self.assertAlmostEqual(r["cash"], friday * r["payPercent"] / 100 - ask_friday / 10, 0)
        self.assertAlmostEqual(totals["wait"]["cash"], (friday - monday) * 0.2 + (ask_monday - ask_friday) / 10, 0)

    def test_waiting_at_other_prices_and_with_a_days_notice(self):
        totals, late = self.plan["totals"], self.plan["totals"]["wait"]["units"] / 10
        friday, monday = self.grocer(TODAY), self.grocer(date(2026, 12, 14))
        for r in totals["wait"]["range"]:
            self.assertAlmostEqual(r["cash"], (friday - monday) * r["payPercent"] / 100 + late, 0)
        slow_friday, slow_monday = self.grocer(date(2026, 12, 14)), self.grocer(date(2026, 12, 15))  # the truck leaves one working day later
        self.assertAlmostEqual(totals["notice"]["cash"], slow_friday * 0.2 - totals["askFirst"]["units"] / 10, 0)
        self.assertAlmostEqual(totals["notice"]["wait"], (slow_friday - slow_monday) * 0.2 + late, 0)

    def test_drain(self):
        """Money per day of waiting, worked out again for every day: grocer sales that are still possible, less the bin."""
        food = [(day(r["ExpirationDate"]), float(r["Quantity"])) for r in self.lots if left(r) < 21 and r["ProductId"] != "PART016"]
        drain = self.plan["drain"]
        self.assertEqual([d["day"] for d in drain[:8]], ["2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"])
        self.assertNotIn("2026-12-25", [d["day"] for d in drain])
        for now, after in zip(drain, drain[1:]):
            too_late = sum(q for e, q in food if e <= day(after["day"]))  # the pickup would come on the next working day
            self.assertAlmostEqual(now["cash"], self.grocer(day(now["day"])) * 0.2 - too_late / 10, 0, now)
            self.assertGreaterEqual(now["cash"], after["cash"])

    def test_stock_kpi(self):
        kpi = self.warehouse["tooOld"]
        self.assertEqual((kpi["part"], kpi["whole"]), (sum(float(r["Quantity"]) for r in self.lots if left(r) < 21), sum(float(r["Quantity"]) for r in self.lots)))

    def test_supplier_on_time(self):
        names, orders = {r["ID"]: r["Name"] for r in rows("suppliers")}, {r["ID"]: r for r in rows("purchaseOrders")}
        order_of = {r["ShipmentId"]: r["OrderId"] for r in rows("supplyShipmentLines")}
        all_, promised, asked, overdue = Counter(), Counter(), Counter(), Counter()
        for r in rows("supplyShipments"):
            who = names[r["SupplierId"]]
            if r["DeliveryDate"]:
                all_[who] += 1
                promised[who] += day(r["DeliveryDate"]) <= day(r["CommittedDeliveryDate"])
                asked[who] += day(r["DeliveryDate"]) <= day(orders[order_of[r["ID"]]]["RequestedDeliveryDate"])
            elif day(r["CommittedDeliveryDate"]) < TODAY:
                overdue[who] += 1
        self.assertEqual({r["label"]: (r["part"], r["whole"]) for r in self.warehouse["onTimeBySupplier"]}, {w: (promised[w], all_[w]) for w in all_})
        self.assertEqual({r["label"]: r["part"] for r in self.warehouse["asRequestedBySupplier"]}, dict(asked))
        self.assertEqual({r["name"]: r["shipments"] for r in self.warehouse["overdue"]}, dict(overdue))

    def test_late_orders_and_revenue(self):
        late = [r for r in rows("salesOrders") if r["Status"] in ("Open", "PartialShip") and day(r["CommittedShipDate"]) < TODAY]
        self.assertEqual(self.warehouse["lateOrders"]["value"], len(late))
        revenue = Counter()
        for r in rows("salesOrderLines"):
            revenue[self.names[r["ProductId"]]] += float(r["Value"])
        for r in self.warehouse["revenueByBasket"]:
            self.assertAlmostEqual(r["value"], revenue[r["label"]], 2)
        self.assertEqual(len(self.warehouse["revenueByBasket"]), len(revenue))

    def test_next_lot_for_every_item(self):
        for item in sorted({r["ProductId"] for r in rows("productInventory")}):
            can = sorted((r["ExpirationDate"], r["id"]) for r in self.lots if r["ProductId"] == item and left(r) >= 21)
            answer = get("/next-lot/" + item)
            self.assertEqual(answer["lot"]["lot"] if answer["lot"] else None, can[0][1] if can else None, item)
            self.assertEqual({s["lot"] for s in answer["skipped"]}, {r["id"] for r in self.lots if r["ProductId"] == item and left(r) < 21})

    def test_next_lot_edges(self):
        self.assertEqual(get("/next-lot/PART007")["lot"]["daysLeft"], 21)  # exactly three weeks still ships
        self.assertNotEqual(get("/next-lot/PART007?days=22")["lot"]["daysLeft"], 21)
        picks = get("/next-lot/PART007?qty=3500")["pick"]
        self.assertEqual([p["take"] for p in picks], [2900, 600])
        self.assertEqual(get("/next-lot/PART001?qty=500")["shortBy"], 430)
        self.assertEqual(call("GET", "/next-lot/PART999")[0], 404)
        self.assertEqual(call("GET", "/next-lot/PART007?days=x")[0], 400)

    def test_next_in_line(self):
        report = get("/next-in-line")
        self.assertEqual({l["lot"] for l in report["lots"]}, {r["id"] for r in self.lots if 21 <= left(r) < 28})
        shipped, sent = Counter(), {r["ID"]: r["Status"] for r in rows("supplyShipments")}
        road = Counter()
        for r in rows("supplyShipmentLines"):
            shipped[r["OrderLineId"]] += float(r["Quantity"])
            if sent[r["ShipmentId"]] == "Shipped":
                road[r["ProductId"]] += float(r["Quantity"])
        status, waiting = {r["ID"]: r["Status"] for r in rows("purchaseOrders")}, Counter()
        for r in rows("purchaseOrderLines"):
            if status[r["OrderId"]] in ("Open", "PartialShip"):
                waiting[r["ProductId"]] += max(0, float(r["Quantity"]) - shipped[r["ID"]])
        for b in report["buying"]:
            self.assertEqual((b["onOrder"], b["inTransit"]), (waiting[b["item"]], road[b["item"]]), b["name"])
            self.assertLessEqual(b["canHold"], b["onOrder"])

    def stock_against_need(self):
        """Another way than the app: one window at a time, from one lot's last day for stores to the next.
        Returns {item: (units that get too old unused by Jan 31, need that stock can not cover)}."""
        end, need, parts, shipped = date(2027, 1, 31), defaultdict(Counter), defaultdict(list), Counter()
        for r in rows("BOM"):
            parts[r["ProductId"]].append((r["ItemId"], float(r["Quantity"])))
        for r in rows("salesShipmentLines"):
            shipped[r["OrderLineId"]] += float(r["Quantity"])
        orders = {r["ID"]: r for r in rows("salesOrders") if r["Status"] in ("Open", "PartialShip")}
        for r in rows("salesOrderLines"):
            if r["OrderId"] in orders:
                when = min(end, max(TODAY, day(orders[r["OrderId"]]["RequestShipDate"])))
                for item, n in parts[r["ProductId"]]:
                    need[item][when] += n * max(0, float(r["Quantity"]) - shipped[r["ID"]])
        for r in rows("demandPlan"):
            days = int(float(r["PeriodLength"]))
            for i in range(days):
                when = date.fromordinal(day(r["StartDate"]).toordinal() + i)
                if TODAY <= when <= end:
                    for item, n in parts[r["Product"]]:
                        need[item][when] += n * float(r["Quantity"]) / days
        result = {}
        for item in {r["ProductId"] for r in self.lots}:
            stock = sorted([day(r["ExpirationDate"]).toordinal() - 21, float(r["Quantity"])] for r in self.lots if r["ProductId"] == item and left(r) >= 21)
            start, unused, uncovered = TODAY.toordinal(), 0, 0
            for k, (last, _) in enumerate(stock):
                want = sum(v for d, v in need[item].items() if start <= d.toordinal() <= last)
                for slot in stock[k:]:
                    take = min(want, slot[1])
                    slot[1] -= take
                    want -= take
                start, uncovered = last + 1, uncovered + want
                unused += stock[k][1] if last < end.toordinal() else 0
            result[item] = unused, uncovered + sum(v for d, v in need[item].items() if d.toordinal() >= start)
        return result

    def test_sell_ahead(self):
        total = sum(unused for item, (unused, _) in self.stock_against_need().items() if item != "PART016")
        ahead = get("/next-in-line")["sellAhead"]
        self.assertLess(abs(ahead["units"] - total), len(ahead["lots"]) + 1)  # the app drops parts of a unit
        self.assertAlmostEqual(ahead["cost"], sum(l["units"] * self.cost[l["item"]] for l in ahead["lots"]), 1)

    def test_what_could_be_held_back(self):
        need = self.stock_against_need()
        for b in get("/next-in-line")["buying"]:
            want = max(0, b["onOrder"] - max(0, need[b["item"]][1] - b["inTransit"]))  # both are checked against the files above
            self.assertLessEqual(abs(b["canHold"] - want), 1, b["name"])
            self.assertAlmostEqual(b["holdCost"], b["canHold"] * self.cost[b["item"]], 1)

    def test_store_trucks_run_every_day(self):
        """The page says a quarter of the shipments to stores left on a weekend."""
        days = [day(r["ShipDate"]).weekday() for r in rows("salesShipments") if r["ShipDate"]]
        self.assertEqual((sum(d > 4 for d in days), len(days)), (1091, 4204))

    def test_trucks_with_missing_parts(self):
        names = {r["ID"]: r["Name"] for r in rows("suppliers")}
        ships, road = {r["ID"]: r for r in rows("supplyShipments") if not r["DeliveryDate"]}, Counter()
        for r in rows("supplyShipmentLines"):
            if r["ShipmentId"] in ships:
                ship = ships[r["ShipmentId"]]
                road[r["ProductId"], names[ship["SupplierId"]], ship["CommittedDeliveryDate"][:10], r["ShipmentId"]] += float(r["Quantity"])
        short = get("/next-in-line")["short"]
        self.assertTrue(short)
        for basket in short:
            items = {t["item"] for t in basket["trucks"]}
            self.assertLessEqual({self.names[i] for i in items}, set(basket["missing"]))
            self.assertEqual(len(basket["trucks"]), sum(k[0] in items for k in road))
            for t in basket["trucks"]:
                self.assertEqual(t["units"], road[t["item"], t["supplier"], t["promised"], t["shipment"]])
                self.assertEqual(t["late"], t["promised"] < "2026-12-11")

    def test_damp_spell(self):
        with open(os.path.join(HERE, "..", "weather", "recorded.json"), encoding="utf-8") as f:
            hours = json.load(f)["hourly"]
        spells, run = [], []
        for when, value in list(zip(hours["time"], hours["relative_humidity_2m"])) + [("9999", 0)]:
            if value >= 85:
                run.append(when)
                continue
            if len(run) >= 12 and "2026-12-10" <= run[0][:10] <= "2026-12-17":
                spells.append((run[0].replace("T", " ") + ":00", len(run)))
            run = []
        self.assertEqual([(s["startsAt"], s["hours"]) for s in self.warehouse["spells"]], spells)
        self.assertEqual(self.warehouse["spells"][0]["issueStatus"], "open")


if __name__ == "__main__":
    print("raw files:", DATA)
    unittest.main()
