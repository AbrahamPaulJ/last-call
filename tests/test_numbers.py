"""Every number on the screen, worked out again from the raw CSV files with separate code, and compared with what SCO says."""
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
        pay = {"outlet": 0.3, "staff": 0.5, "foodbank": 0, "recheck": 0}
        baskets = {}
        for lot in self.plan["lots"]:
            for line in lot["lines"]:
                if line["channel"] == "basket":
                    entry = baskets.setdefault((line["product"], line["week"]), [line["baskets"], 0, {}])
                    entry[1] += line["cash"]
                    entry[2][lot["item"]] = entry[2].get(lot["item"], 0) + line["units"]
                    continue
                each = -0.1 if line["channel"] == "bin" else pay[line["channel"]] * self.cost[lot["item"]]
                self.assertAlmostEqual(line["cash"], line["units"] * each, 1)
        self.assertTrue(baskets)
        price = {r["ProductId"]: float(r["Value"]) / float(r["Quantity"]) for r in rows("salesOrderLines")}
        for (product, _), (count, money, parts) in baskets.items():
            self.assertAlmostEqual(money, count * (price[product] / 2 - 4), 0)
            recipe = {r["ItemId"]: int(r["Quantity"]) for r in rows("BOM") if r["ProductId"] == product and r["ItemId"] != "PART016"}
            self.assertEqual(parts, {item: n * count for item, n in recipe.items()})
        self.assertAlmostEqual(self.plan["totals"]["waiting"]["cash"], sum(l["cash"] for l in self.plan["lots"]), 1)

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
