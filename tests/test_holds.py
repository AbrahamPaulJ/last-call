"""Ask the suppliers to hold back what nothing needs. The purchase orders in SCO change only after a yes, never below what is needed, and
Undo puts every line back. The need is worked out again here from the raw CSV files, with separate code."""
import unittest
from collections import defaultdict
from datetime import date, timedelta

from common import call, get, rows

TODAY, UNTIL = date(2026, 12, 11), date(2027, 1, 31)
day = lambda text: date.fromisoformat(text[:10])


class Holds(unittest.TestCase):
    def setUp(self):
        self.assertEqual(call("POST", "/reset", {})[0], 200)
        self.before = get("/next-in-line")

    @classmethod
    def tearDownClass(cls):
        call("POST", "/reset", {})

    def ask(self):
        status, asked = call("POST", "/holds", {})
        self.assertEqual(status, 200, asked)
        return asked

    def say(self, supplier, units):
        lines = [l for l in get("/doors/" + supplier["key"])["lines"] if not l["agreed"] and not l["gone"]]
        status, said = call("POST", "/doors/" + supplier["key"], {"answers": [{"decision": l["decision"], "asked": l["units"], "units": units(l)} for l in lines]})
        self.assertEqual(status, 200, said)
        return said

    def test_asking_changes_no_order(self):
        asked, now = self.ask(), get("/next-in-line")
        self.assertEqual(now["buying"], self.before["buying"])
        self.assertEqual(asked["units"], sum(b["canHold"] for b in self.before["buying"]))
        self.assertAlmostEqual(sum(h["askedValue"] for h in now["holds"]), sum(b["holdCost"] for b in self.before["buying"]), 0)
        self.assertEqual(call("POST", "/holds", {})[0], 400)  # nobody is asked twice

    def test_everybody_says_yes(self):
        self.ask()
        for supplier in get("/next-in-line")["holds"]:
            self.say(supplier, lambda l: l["units"])
        now = get("/next-in-line")
        self.assertEqual([b["canHold"] for b in now["buying"] if b["canHold"]], [])
        self.assertEqual(sum(h["waiting"] for h in now["holds"]), 0)
        left = {b["item"]: b["onOrder"] for b in now["buying"]}
        for item, need in self.needed_from_orders().items():
            self.assertGreaterEqual(left.get(item, 0) + 1, min(need, next((b["onOrder"] for b in self.before["buying"] if b["item"] == item), 0)), item)
        self.assertEqual(call("POST", "/holds/undo", {})[0], 200)
        self.assertEqual(get("/next-in-line")["buying"], self.before["buying"])

    def needed_from_orders(self):
        """Per item: units that good stock and goods on the road do not cover, so they have to come from what is on order."""
        bom, need = defaultdict(dict), defaultdict(lambda: defaultdict(float))
        for r in rows("BOM"):
            bom[r["ProductId"]][r["ItemId"]] = float(r["Quantity"])
        shipped = defaultdict(float)
        for r in rows("salesShipmentLines"):
            shipped[r["OrderLineId"]] += float(r["Quantity"])
        orders = {r["ID"]: r for r in rows("salesOrders") if r["Status"] in ("Open", "PartialShip")}
        for r in rows("salesOrderLines"):
            if r["OrderId"] in orders:
                owed, when = float(r["Quantity"]) - shipped[r["ID"]], day(orders[r["OrderId"]]["RequestedShipDate"])
                for item, n in bom[r["ProductId"]].items():
                    if owed > 0:
                        need[item][min(max(when, TODAY), UNTIL)] += owed * n
        for r in rows("demandPlan"):
            length = int(float(r["PeriodLength"]))
            for i in range(length):
                when = day(r["StartDate"]) + timedelta(days=i)
                if TODAY <= when <= UNTIL:
                    for item, n in bom[r["Product"]].items():
                        need[item][when] += float(r["Quantity"]) / length * n
        road, arrived = defaultdict(float), {r["ID"]: r["DeliveryDate"] for r in rows("supplyShipments")}
        for r in rows("supplyShipmentLines"):
            if not arrived[r["ShipmentId"]]:
                road[r["ProductId"]] += float(r["Quantity"])
        stock = defaultdict(list)
        for r in rows("productInventory"):
            stock[r["ProductId"]].append([day(r["ExpirationDate"]) - timedelta(days=21), float(r["Quantity"])])
        out = {}
        for item, days in need.items():
            short = 0.0
            for when in sorted(days):
                want = days[when]
                for lot in sorted(stock[item]):
                    if lot[0] >= when and want > 0:
                        take = min(want, lot[1])
                        want -= take
                        stock[item].remove(lot)
                        stock[item].append([lot[0], lot[1] - take])
                short += want
            out[item] = max(0.0, short - road[item])
        return out

    def test_some_say_less_and_some_say_no(self):
        self.ask()
        makers = get("/next-in-line")["holds"]
        half = self.say(makers[0], lambda l: l["units"] // 2)
        none = self.say(makers[1], lambda l: 0)
        self.assertEqual(none["accepted"], 0)
        now = get("/next-in-line")
        total = lambda line: sum(b["onOrder"] for b in line["buying"])
        self.assertEqual(total(self.before) - total(now), half["accepted"])  # only what they agreed to has left the orders
        by = {h["supplier"]: h for h in now["holds"]}
        self.assertEqual((by[makers[1]["supplier"]]["held"], by[makers[1]["supplier"]]["waiting"]), (0, 0))
        self.assertEqual(by[makers[2]["supplier"]]["waiting"], makers[2]["lines"])
        self.assertEqual(call("POST", "/holds/undo", {})[0], 200)
        after = get("/next-in-line")
        self.assertEqual((after["buying"], after["holds"]), (self.before["buying"], []))

    def test_wrong_answers_write_nothing(self):
        self.ask()
        makers = get("/next-in-line")["holds"]
        mine, other = (get("/doors/" + m["key"])["lines"][0] for m in makers[:2])
        good = {"decision": mine["decision"], "asked": mine["units"], "units": 1}
        for wrong in ({"units": -1}, {"units": mine["units"] + 1}, {"units": "1"}, {"units": None}, {"asked": mine["units"] + 1}, {"decision": other["decision"], "asked": other["units"]}):
            self.assertEqual(call("POST", "/doors/" + makers[0]["key"], {"answers": [dict(good, **wrong)]})[0], 400, wrong)
        self.assertEqual(call("POST", "/doors/" + makers[0]["key"], {"answers": [good, good]})[0], 400)
        self.assertEqual(get("/next-in-line")["buying"], self.before["buying"])
        self.assertEqual(call("POST", "/doors/" + makers[0]["key"], {"answers": [good]})[0], 200)
        self.assertEqual(call("POST", "/doors/" + makers[0]["key"], {"answers": [good]})[0], 400)  # the same answer twice


if __name__ == "__main__":
    unittest.main()
