"""The reports Sam takes away, the four ways through today and the count of SCO issues: each must agree with the plan."""
import csv
import io
import time
import unittest
import urllib.error
import urllib.request

from common import URL, call, get


def report(name):
    with urllib.request.urlopen(URL + "/reports/" + name, timeout=60) as reply:
        kind, save = reply.headers["Content-Type"], reply.headers["Content-Disposition"]
        return kind, save, list(csv.DictReader(io.StringIO(reply.read().decode("utf-8"))))


class Reports(unittest.TestCase):
    def setUp(self):
        self.assertEqual(call("POST", "/reset", {})[0], 200)
        self.plan = get("/plan")

    @classmethod
    def tearDownClass(cls):
        call("POST", "/reset", {})

    def test_plan_report_adds_up_to_the_plan(self):
        kind, save, rows = report("plan.csv")
        self.assertTrue(kind.startswith("text/csv"))
        self.assertIn("last-call-plan-2026-12-11.csv", save)
        self.assertEqual(len(rows), sum(len(l["lines"]) for l in self.plan["lots"]))
        self.assertEqual({r["State"] for r in rows}, {"open"})
        self.assertAlmostEqual(sum(float(r["Money"]) for r in rows), self.plan["totals"]["waiting"]["cash"], 1)
        self.assertEqual(sum(int(r["Units"]) for r in rows), sum(l["units"] for l in self.plan["lots"]))
        self.assertEqual({r["Lot"] for r in rows}, {l["lotNumber"] for l in self.plan["lots"]})

    def test_pull_sheet_holds_what_was_approved(self):
        self.assertEqual(report("pull-sheet.csv")[2], [])
        lots = [l for l in self.plan["lots"] if l["actBy"] == self.plan["today"]]
        self.assertEqual(call("POST", "/decisions", {"lots": [l["lot"] for l in lots]})[0], 200)
        rows = report("pull-sheet.csv")[2]
        self.assertEqual(len(rows), sum(len(l["lines"]) for l in lots))
        self.assertAlmostEqual(sum(float(r["Money"]) for r in rows), get("/plan")["totals"]["decidedCash"], 1)
        self.assertEqual(rows, sorted(rows, key=lambda r: (r["Door"], r["Leave by"], r["Item"], r["Lot"])))
        states = {r["State"] for r in report("plan.csv")[2]}
        self.assertEqual(states, {"open", "approved"})

    def test_purchase_orders_suppliers_and_kpis(self):
        line, house = get("/next-in-line"), get("/warehouse")
        orders = report("purchase-orders.csv")[2]
        self.assertEqual(len(orders), len(line["buying"]))
        self.assertAlmostEqual(sum(float(r["At cost"]) for r in orders), sum(b["holdCost"] for b in line["buying"]), 1)
        suppliers = report("suppliers.csv")[2]
        self.assertEqual([r["Supplier"] for r in suppliers], sorted(r["label"] for r in house["onTimeBySupplier"]))
        self.assertEqual(sum(int(r["Deliveries"]) for r in suppliers), house["onTime"]["whole"])
        self.assertEqual(sum(int(r["By the promised day"]) for r in suppliers), house["onTime"]["part"])
        self.assertEqual(sum(int(r["Trucks overdue now"]) for r in suppliers), sum(o["shipments"] for o in house["overdue"]))
        self.assertEqual({r["Answer"] for r in suppliers}, {"not asked"})
        kpis = report("kpis.csv")[2]
        self.assertEqual({r["KPI"] for r in kpis}, {k["name"] for k in house["kpis"]})
        self.assertEqual(len(kpis), 7)
        old = next(r for r in kpis if r["KPI"] == "LastCallStockTooOld")
        self.assertEqual((int(old["Counted"]), int(old["Out of"]), old["Cube"]), (house["tooOld"]["part"], house["tooOld"]["whole"], "LastCallLots"))

    def test_suppliers_report_follows_the_holds(self):
        self.assertEqual(call("POST", "/holds", {})[0], 200)
        asked = {h["name"]: h for h in get("/next-in-line")["holds"]}
        rows = {r["Supplier"]: r for r in report("suppliers.csv")[2]}
        for name, h in asked.items():
            self.assertEqual((rows[name]["Answer"], float(rows[name]["Asked to hold back"])), ("waiting", h["askedValue"]))
        self.assertEqual(call("POST", "/holds/undo", {})[0], 200)

    def test_tables_for_a_bi_tool_agree_with_the_kpis(self):
        """shipments, lots and store orders come from the SQL views in LastCall_BI. They must count what the cubes count."""
        house = get("/warehouse")
        ships = report("shipments.csv")[2]
        came = [r for r in ships if r["ArrivedDay"]]
        self.assertEqual(len(came), house["onTime"]["whole"])
        self.assertEqual(sum(r["AgainstPromise"] == "OnTime" for r in ships), house["onTime"]["part"])
        self.assertEqual(sum(r["AgainstOrder"] == "OnTime" for r in ships), house["asRequested"]["part"])
        overdue = [r for r in ships if r["Overdue"] == "Overdue"]
        self.assertEqual(len(overdue), sum(o["shipments"] for o in house["overdue"]))
        self.assertEqual({r["Shipment"] for r in overdue}, {r["shipment"] for r in house["overdueLines"]})
        self.assertTrue(all(int(r["DaysLate"]) > 0 and not r["ArrivedDay"] for r in overdue))
        for r in came:  # days late against the promised day, never negative, 0 exactly when in time
            self.assertEqual(int(r["DaysLate"]) == 0, r["AgainstPromise"] == "OnTime", r)
            self.assertRegex(r["PromisedDay"], r"^20\d\d-\d\d-\d\d$")
        self.assertEqual({r["Supplier"] for r in ships}, {r["label"] for r in house["onTimeBySupplier"]})
        lots = report("lots.csv")[2]
        old = sum(int(float(r["Units"])) for r in lots if r["Age"] in ("Expired", "TooOld"))
        self.assertEqual((old, sum(int(float(r["Units"])) for r in lots)), (house["tooOld"]["part"], house["tooOld"]["whole"]))
        self.assertEqual(sum(r["Decision"] == "NeedsDecision" for r in lots), house["toDecide"]["value"])
        self.assertEqual({r["LotNumber"] for r in lots if r["Decision"] == "NeedsDecision"}, {l["lotNumber"] for l in self.plan["lots"]})
        orders = report("store-orders.csv")[2]
        self.assertEqual(sum(r["State"] == "Late" for r in orders), house["lateOrders"]["value"])
        self.assertEqual({r["State"] for r in orders}, {"Late", "Open", "Shipped"})
        self.assertAlmostEqual(sum(float(r["OrderValue"]) for r in orders), sum(r["value"] for r in house["ordersByState"]), 1)

    def test_unknown_report(self):
        for name in ("nope.csv", "plan", "plan.csv.exe"):
            status, answer = call("GET", "/reports/" + name)
            self.assertEqual(status, 404, name)
            self.assertIn("error", answer)


class Choices(unittest.TestCase):
    def setUp(self):
        self.assertEqual(call("POST", "/reset", {})[0], 200)
        self.plan = get("/plan")

    @classmethod
    def tearDownClass(cls):
        call("POST", "/reset", {})

    def test_four_ways_and_their_money(self):
        t, ways = self.plan["totals"], {c["key"]: c for c in self.plan["choices"]}
        self.assertEqual([c["key"] for c in self.plan["choices"]], ["plan", "wait", "give", "bin"])
        self.assertEqual(ways["plan"]["cash"], t["waiting"]["cash"])
        self.assertAlmostEqual(ways["wait"]["cash"], t["waiting"]["cash"] - t["wait"]["cash"], 2)
        self.assertEqual(ways["wait"]["until"], t["wait"]["until"])
        self.assertEqual(ways["bin"]["cash"], t["doNothing"])
        self.assertEqual((ways["give"]["sold"], ways["bin"]["sold"], ways["bin"]["given"]), (0, 0, 0))
        # nobody pays in "give", so the plan can not be worse than it, and waiting can not be better than acting today
        self.assertGreaterEqual(ways["plan"]["cash"], ways["wait"]["cash"])
        self.assertGreaterEqual(ways["wait"]["cash"], ways["give"]["cash"])
        self.assertGreaterEqual(ways["give"]["cash"], ways["bin"]["cash"])
        food = sum(l["units"] for l in self.plan["lots"] if l["category"] != "Packaging")
        for c in self.plan["choices"]:  # every way deals with every unit of food
            self.assertEqual(c["sold"] + c["given"] + c["binned"], food, c["key"])
        by_door = {}
        for l in self.plan["lots"]:
            for x in l["lines"]:
                by_door[x["channel"]] = by_door.get(x["channel"], 0) + x["units"]
        self.assertEqual((ways["plan"]["sold"], ways["plan"]["given"], ways["plan"]["binned"]),
                         (by_door.get("outlet", 0) + by_door.get("staff", 0) + by_door.get("basket", 0), by_door.get("foodbank", 0), by_door.get("bin", 0)))

    def test_the_choices_shrink_with_what_is_decided(self):
        due = [l for l in self.plan["lots"] if l["actBy"] == self.plan["today"]]
        self.assertEqual(call("POST", "/decisions", {"lots": [l["lot"] for l in due]})[0], 200)
        now = get("/plan")
        self.assertEqual(now["choices"][0]["cash"], now["totals"]["waiting"]["cash"])
        self.assertLess(now["choices"][3]["binned"], self.plan["choices"][3]["binned"])

    def test_sco_issue_count_moves_with_every_decision(self):
        for _ in range(120):  # Start over raises the damp spell's issue again in the background: wait for it, or the count moves under us
            spells = get("/warehouse")["spells"]
            if spells and all(x["issue"] for x in spells):
                break
            time.sleep(0.5)
        before = get("/plan")["sco"]
        self.assertEqual(before, {"open": len(self.plan["lots"]) + len(spells), "closed": 0})
        lots = [l["lot"] for l in self.plan["lots"][:5]]
        status, done = call("POST", "/decisions", {"lots": lots})
        self.assertEqual(status, 200)
        self.assertEqual(get("/plan")["sco"], {"open": before["open"] - 5, "closed": before["closed"] + 5})
        self.assertEqual(call("POST", "/decisions/undo", {"decisions": [d["decision"] for d in done]})[0], 200)
        self.assertEqual(get("/plan")["sco"], before)
        self.assertEqual(call("POST", "/holds", {})[0], 200)  # one issue per supplier asked
        self.assertEqual(get("/plan")["sco"]["open"], before["open"] + len(get("/next-in-line")["holds"]))
        self.assertEqual(call("POST", "/holds/undo", {})[0], 200)


if __name__ == "__main__":
    unittest.main()
