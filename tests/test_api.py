"""The shape of the API that the page is built on, and what it says to wrong requests. Wrong requests must change nothing."""
import os
import unittest
import urllib.error
import urllib.request

from common import HERE, URL, call, get

NUMBER = (int, float)
LINE = {"channel": str, "units": int, "by": str, "week": str, "cash": NUMBER}
PLAN = {"today": str, "storeDays": int, "lots": list, "channels": list, "decided": list, "totals": dict, "messages": list, "doors": list, "news": int, "drain": list, "choices": list, "sco": dict}
LOT = {"lot": str, "lotNumber": str, "item": str, "name": str, "category": str, "units": int, "cost": NUMBER, "unitCost": NUMBER, "expires": str,
       "daysLeft": int, "lines": list, "actBy": str, "cash": NUMBER, "summary": str, "why": str, "options": list, "askFirst": bool, "placed": int, "back": bool}
CHANNEL = {"uid": str, "name": str, "payPercent": NUMBER, "costEach": NUMBER, "minDaysLeft": (int, type(None)),
           "weeklyLimit": (int, type(None)), "note": str, "active": bool, "bookDays": int, "minUnits": int, "closed": list}
TOTALS = {"stockUnits": int, "goodButTooOld": dict, "expired": dict, "exactlyOnLimit": int, "waiting": dict, "doNothing": NUMBER,
          "decidedCash": NUMBER, "agreedCash": NUMBER, "wait": dict, "askFirst": dict, "range": list, "notice": dict}
NEXT = {"today": str, "until": str, "lots": list, "short": list, "buying": list, "sellAhead": dict, "holds": list, "news": int}
NEXT_LOT = {"lot": str, "lotNumber": str, "item": str, "name": str, "units": int, "cost": NUMBER, "expires": str, "daysLeft": int,
            "lastShipDay": str, "taken": int, "leftOver": int, "blockedBy": list, "orders": list}
BUYING = {"item": str, "name": str, "stock": int, "inTransit": int, "onOrder": int, "need": int, "canHold": int, "holdCost": NUMBER}
WAREHOUSE = {"today": str, "tooOld": dict, "toDecide": dict, "tooOldByItem": list, "lateOrders": dict, "lateByStore": list, "revenue": dict,
             "revenueByBasket": list, "onTime": dict, "onTimeBySupplier": list, "asRequested": dict, "asRequestedBySupplier": list,
             "overdue": list, "damp": dict, "spells": list, "humidity": list, "cookieLots": dict, "items": list, "kpis": list, "sources": dict,
             "stockByAge": list, "expiryByDay": list, "ordersByState": list, "overdueLines": list}


class Shape(unittest.TestCase):
    def has(self, thing, fields, where):
        for name, kind in fields.items():
            self.assertIn(name, thing, where)
            self.assertIsInstance(thing[name], kind, "%s.%s" % (where, name))

    def test_plan(self):
        plan = get("/plan")
        self.has(plan, PLAN, "plan")
        self.has(plan["totals"], TOTALS, "totals")
        known = {c["uid"] for c in plan["channels"]}
        self.assertEqual(known, {"outlet", "staff", "basket", "foodbank", "bin", "recheck"})
        for channel in plan["channels"]:
            self.has(channel, CHANNEL, "channel")
        for lot in plan["lots"]:
            self.has(lot, LOT, "lot")
            for line in lot["lines"]:
                self.has(line, LINE, "line")
                self.assertIn(line["channel"], known)
                self.assertEqual(line["channel"] == "basket", "product" in line and "baskets" in line)
            for option in lot["options"]:
                self.has(option, {"channel": str, "open": bool, "lastDay": (str, type(None)), "each": NUMBER}, "option")

    def test_next_in_line(self):
        answer = get("/next-in-line")
        self.has(answer, NEXT, "next-in-line")
        for lot in answer["lots"]:
            self.has(lot, NEXT_LOT, "lot")
        for item in answer["buying"]:
            self.has(item, BUYING, "buying")

    def test_warehouse(self):
        answer = get("/warehouse")
        self.has(answer, WAREHOUSE, "warehouse")
        for kpi in answer["kpis"]:  # SCO's own definition, with the value the page shows
            self.has(kpi, {"name": str, "label": str, "description": str, "deepseeKpiSpec": dict, "field": str, "value": NUMBER}, kpi.get("name"))
            self.assertEqual(kpi["value"], answer[kpi["field"]]["value"])
        for field in ("stockByAge", "expiryByDay", "ordersByState"):
            self.assertIn("mdx", answer["sources"][field])
            self.assertIn(answer["sources"][field]["cube"], answer["sources"][field]["mdx"])
        old = sum(r["units"] for r in answer["stockByAge"] if r["label"] in ("Expired", "TooOld"))
        self.assertEqual((old, sum(r["units"] for r in answer["stockByAge"])), (answer["tooOld"]["part"], answer["tooOld"]["whole"]))
        self.assertEqual(sum(r["units"] for r in answer["expiryByDay"]), answer["tooOld"]["whole"])
        self.assertEqual(next(r["orders"] for r in answer["ordersByState"] if r["label"] == "Late"), answer["lateOrders"]["value"])
        self.assertEqual(len({r["shipment"] for r in answer["overdueLines"]}), sum(o["shipments"] for o in answer["overdue"]))
        for name in ("onTimeBySupplier", "asRequestedBySupplier"):
            for supplier in answer[name]:
                self.has(supplier, {"label": str, "value": NUMBER, "part": NUMBER, "whole": NUMBER}, name)


class WrongRequests(unittest.TestCase):
    def test_reading(self):
        for path, expected in (("/lots/no-such-lot/sco", 404), ("/next-lot/NOPE", 404), ("/next-lot/PART007?qty=0", 400),
                               ("/no-such-thing", 404), ("/../../python/lastcall/store.py", 404)):
            status, answer = call("GET", path)
            self.assertEqual(status, expected, (path, answer))
            self.assertIn("error", answer, path)

    def test_the_page_and_its_files(self):
        base = URL[:-len("/api")]
        for path, kind in (("/index.html", "text/html"), ("/app.js", "text/javascript"), ("/style.css", "text/css"), ("/condensed.woff", "font/woff"), ("/openapi.json", "application/json")):
            with urllib.request.urlopen(base + path, timeout=30) as reply:
                self.assertTrue(reply.headers["Content-Type"].startswith(kind), path)
                with open(os.path.join(HERE, "..", "web", path[1:]), "rb") as f:
                    self.assertEqual(reply.read(), f.read(), path)  # byte for byte
        with urllib.request.urlopen(base + "/", timeout=30) as reply:
            self.assertIn(b"app.js", reply.read())

    def test_writing_wrong_things_changes_nothing(self):
        before = get("/plan")
        lot = before["lots"][0]["lot"]
        for method, path, body, expected in (
                ("POST", "/decisions", {}, 400),
                ("POST", "/decisions", {"lots": ["no-such-lot"]}, 400),
                ("POST", "/decisions", {"lot": lot, "split": {"moon": 5}}, 400),
                ("POST", "/decisions/undo", {}, 400),
                ("POST", "/decisions/undo", {"decisions": "all"}, 400),
                ("POST", "/decisions/undo", {"decisions": ["no-such-decision"]}, 404),
                ("POST", "/decisions/gone", {"decision": "no-such-decision", "gone": True}, 404),
                ("PUT", "/today", {}, 400),
                ("PUT", "/today", {"today": "yesterday"}, 400),
                ("PUT", "/today", {"today": "2026-12-10"}, 400),
                ("PUT", "/channels", {}, 400),
                ("PUT", "/channels", {"channels": ["outlet"]}, 400),
                ("PUT", "/channels", {"channels": [{"uid": "moon"}]}, 400),
                ("PUT", "/channels", {"channels": [{"uid": "outlet", "payPercent": -5, "costEach": 0, "minDaysLeft": 7, "weeklyLimit": 1000}]}, 400)):
            status, answer = call(method, path, body)
            self.assertEqual(status, expected, (method, path, body, answer))
            self.assertIn("error", answer)
        self.assertEqual(get("/plan"), before)

    def test_broken_json(self):
        request = urllib.request.Request(URL + "/decisions", method="POST", data=b"{not json", headers={"Content-Type": "application/json"})
        with self.assertRaises(urllib.error.HTTPError) as caught:
            urllib.request.urlopen(request, timeout=30)
        self.assertEqual(caught.exception.code, 400)


if __name__ == "__main__":
    unittest.main()
