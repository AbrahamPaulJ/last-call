"""Approve, change, undo and move the day through the real API, and look at what SCO holds after each step.
These tests start the app over, so decisions made by hand are lost."""
import unittest

from common import call, get, rows


class Decisions(unittest.TestCase):
    def setUp(self):
        self.assertEqual(call("POST", "/reset", {})[0], 200)
        self.plan = get("/plan")

    @classmethod
    def tearDownClass(cls):
        call("POST", "/reset", {})

    def to_decide(self):
        return get("/warehouse")["toDecide"]["value"]

    def test_approve_closes_the_issue_and_undo_opens_the_same_one(self):
        lot = next(l for l in self.plan["lots"] if l["units"] == 6164)
        before = get("/lots/%s/sco" % lot["lot"])
        self.assertEqual([i["status"] for i in before["issues"]], ["open"])
        waiting = self.to_decide()

        status, done = call("POST", "/decisions", {"lots": [lot["lot"]]})
        self.assertEqual(status, 200, done)
        after = get("/lots/%s/sco" % lot["lot"])
        self.assertEqual((after["issues"][0]["status"], after["issues"][0]["resolutionUser"]), ("closed", "sam"))
        self.assertEqual(after["issues"][0]["resolutionNote"], lot["summary"])
        self.assertTrue(after["inventory"][0]["status"].startswith("Last Call"))
        self.assertEqual(self.to_decide(), waiting - 1)

        self.assertEqual(call("POST", "/decisions/undo", {"decisions": [done[0]["decision"]]})[0], 200)
        back = get("/lots/%s/sco" % lot["lot"])
        self.assertEqual([i["uid"] for i in back["issues"]], [before["issues"][0]["uid"]])
        self.assertEqual((back["issues"][0]["status"], back["issues"][0]["resolutionNote"]), ("open", ""))
        self.assertEqual(back["inventory"][0]["status"], before["inventory"][0]["status"])
        self.assertEqual(back["decisions"][0]["status"], "undone")
        self.assertEqual(self.to_decide(), waiting)
        self.assertEqual(get("/plan")["totals"]["waiting"], self.plan["totals"]["waiting"])

    def test_approving_everything_keeps_the_promised_money(self):
        status, done = call("POST", "/decisions", {"lots": [l["lot"] for l in self.plan["lots"]]})
        self.assertEqual((status, len(done)), (200, len(self.plan["lots"])))
        now = get("/plan")
        self.assertEqual(now["lots"], [])
        planned = {l["lot"]: l for l in self.plan["lots"]}
        for d in now["decided"]:
            self.assertEqual((d["actBy"], d["split"], d["decidedOn"], d["late"]), (planned[d["lot"]]["actBy"], planned[d["lot"]]["lines"], "2026-12-11", False))
        self.assertAlmostEqual(now["totals"]["decidedCash"], self.plan["totals"]["waiting"]["cash"], 1)
        self.assertEqual(self.to_decide(), 0)

    def test_approving_group_by_group_gives_the_same_money(self):
        while True:
            lots = get("/plan")["lots"]
            if not lots:
                break
            self.assertEqual(call("POST", "/decisions", {"lots": [l["lot"] for l in lots if l["actBy"] == lots[0]["actBy"]]})[0], 200)
        self.assertAlmostEqual(get("/plan")["totals"]["decidedCash"], self.plan["totals"]["waiting"]["cash"], 1)

    def test_own_split(self):
        lot = next(l for l in self.plan["lots"] if l["units"] == 6164)
        status, done = call("POST", "/decisions", {"lot": lot["lot"], "split": {"outlet": 3000, "foodbank": 3164}})
        self.assertEqual((status, done[0]["cash"]), (200, 2550.0))  # 3,000 x 20% of $4.25
        self.assertEqual(call("POST", "/decisions", {"lots": [lot["lot"]]})[0], 400)  # already decided

    def test_bad_splits_write_nothing(self):
        lot = next(l for l in self.plan["lots"] if l["daysLeft"] == 3)
        for split in ({"outlet": lot["units"]}, {"foodbank": 1}, {"foodbank": -5, "bin": lot["units"] + 5}, {"moon": lot["units"]}, {"foodbank": 0.5, "bin": lot["units"] - 0.5}):
            status, answer = call("POST", "/decisions", {"lot": lot["lot"], "split": split})
            self.assertEqual(status, 400, split)
            self.assertIn("error", answer)
        self.assertEqual(get("/plan")["decided"], [])

    def test_a_batch_is_all_or_nothing(self):
        lots = [l["lot"] for l in self.plan["lots"][:3]]
        self.assertEqual(call("POST", "/decisions", {"lots": lots + ["no-such-lot"]})[0], 400)
        status, done = call("POST", "/decisions", {"lots": lots})
        self.assertEqual(status, 200)
        self.assertEqual(call("POST", "/decisions/undo", {"decisions": [d["decision"] for d in done] + ["nope"]})[0], 404)
        self.assertEqual(len(get("/plan")["decided"]), 3)

    def test_prices_change_the_plan(self):
        outlet = dict(next(c for c in self.plan["channels"] if c["uid"] == "outlet"), payPercent=60)
        self.assertEqual(call("PUT", "/channels", {"channels": [outlet]})[0], 200)
        self.assertGreater(get("/plan")["totals"]["waiting"]["cash"], self.plan["totals"]["waiting"]["cash"])
        self.assertEqual(call("PUT", "/channels", {"channels": [dict(outlet, payPercent=-1)]})[0], 400)

    def test_switches(self):
        for uid in ("staff", "basket"):
            self.assertFalse([l for l in self.plan["lots"] for x in l["lines"] if x["channel"] == uid])
            on = dict(next(c for c in self.plan["channels"] if c["uid"] == uid), active=1)
            self.assertEqual(call("PUT", "/channels", {"channels": [on]})[0], 200)
        plan = get("/plan")
        lines = [(l, x) for l in plan["lots"] for x in l["lines"]]
        self.assertTrue([x for _, x in lines if x["channel"] == "staff"])
        self.assertAlmostEqual(plan["totals"]["waiting"]["cash"], sum(x["cash"] for _, x in lines), 1)
        baskets = {}
        for lot, x in lines:
            if x["channel"] == "basket":
                entry = baskets.setdefault((x["product"], x["week"]), [x["baskets"], 0, {}])
                entry[1] += x["cash"]
                entry[2][lot["item"]] = entry[2].get(lot["item"], 0) + x["units"]
        price = {r["ProductId"]: float(r["Value"]) / float(r["Quantity"]) for r in rows("salesOrderLines")}
        self.assertTrue(baskets)
        for (product, _), (count, money, parts) in baskets.items():
            self.assertAlmostEqual(money, count * (price[product] / 2 - 4), 0)
            recipe = {r["ItemId"]: int(r["Quantity"]) for r in rows("BOM") if r["ProductId"] == product and r["ItemId"] != "PART016"}
            self.assertEqual(parts, {item: n * count for item, n in recipe.items()})

    def test_the_food_bank_said_yes(self):
        lot = next(l for l in self.plan["lots"] if l["askFirst"] and l["daysLeft"] < 0)
        self.assertLess(lot["cash"], 0)  # nothing is saved until they have said so
        self.assertEqual(call("POST", "/decisions", {"lot": lot["lot"], "split": {"outlet": lot["units"]}})[0], 400)
        status, done = call("POST", "/decisions", {"lot": lot["lot"], "split": {"foodbank": lot["units"]}})
        self.assertEqual(status, 200, done)
        self.assertEqual(done[0]["cash"], 0)

    def test_messages_hold_every_approved_lot(self):
        self.assertEqual(self.plan["messages"], [])
        lots = [l for l in self.plan["lots"] if l["actBy"] == "2026-12-11" and l["category"] != "Packaging"]
        self.assertEqual(call("POST", "/decisions", {"lots": [l["lot"] for l in lots]})[0], 200)
        texts = {(m["channel"], m.get("askFirst", False)): m for m in get("/plan")["messages"]}
        want = {}
        for l in lots:
            for x in l["lines"]:
                key = ("foodbank", True) if x["channel"] == "bin" else (x["channel"], False)
                want[key] = want.get(key, 0) + x["units"]
        self.assertEqual({k: m["units"] for k, m in texts.items()}, want)
        offer = texts["outlet", False]
        self.assertIn("1500 Sweetwater Rd, Harrisburg, PA 17111", offer["text"])
        self.assertEqual(offer["text"].count("\n- "), offer["lots"])

    def test_monday(self):
        today = [l for l in self.plan["lots"] if l["actBy"] == "2026-12-11" and l["category"] != "Packaging" and not l["askFirst"]]
        leaves = [l["lot"] for l in today if min(x["by"] for x in l["lines"]) == "2026-12-11"]  # the others are only booked today
        done = call("POST", "/decisions", {"lots": [l["lot"] for l in today]})[1]
        call("POST", "/decisions/gone", {"decision": next(d["decision"] for d in done if d["lot"] == leaves[0]), "gone": True})
        self.assertEqual(call("PUT", "/today", {"today": "2026-12-14"})[0], 200)
        monday = get("/plan")
        self.assertEqual(sum(d["late"] for d in monday["decided"]), len(leaves) - 1)  # what is not ticked off is overdue
        self.assertEqual(self.to_decide(), len(monday["lots"]))
        self.assertEqual(call("PUT", "/today", {"today": "2026-12-01"})[0], 400)
        self.assertEqual(call("PUT", "/today", {"today": "soon"})[0], 400)


if __name__ == "__main__":
    unittest.main()
