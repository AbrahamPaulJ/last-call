"""The grocer and the food bank answer on their own page: yes, less, no, twice, too late, with a wrong link. After every answer the units
of a lot must still add up, money counts as agreed only after a yes, and SCO holds the same story."""
import json
import unittest

from common import call, get


class Handshake(unittest.TestCase):
    def setUp(self):
        self.assertEqual(call("POST", "/reset", {})[0], 200)
        self.plan = get("/plan")
        self.size = {l["lot"]: l["units"] for l in self.plan["lots"]}

    @classmethod
    def tearDownClass(cls):
        call("POST", "/reset", {})

    def approve(self, lots=None):
        status, done = call("POST", "/decisions", {"lots": lots or [l["lot"] for l in get("/plan")["lots"]]})
        self.assertEqual(status, 200, done)
        return done

    def door(self, channel):
        key = next(d["key"] for d in get("/plan")["doors"] if d["channel"] == channel)
        return key, [l for l in get("/doors/" + key)["lines"] if not l["agreed"]]

    def say(self, channel, units):
        """Answer every open line of a door. units(line) -> what they take."""
        key, lines = self.door(channel)
        status, said = call("POST", "/doors/" + key, {"answers": [{"decision": l["decision"], "line": l["line"], "asked": l["units"], "units": units(l)} for l in lines]})
        self.assertEqual(status, 200, said)
        self.adds_up()
        return said

    def adds_up(self):
        """No unit appears or disappears, whatever anybody says."""
        plan, now = get("/plan"), {}
        for l in plan["lots"]:
            self.assertEqual(sum(x["units"] for x in l["lines"]), l["units"])
            now[l["lot"]] = now.get(l["lot"], 0) + l["units"]
        for d in plan["decided"]:
            self.assertEqual(sum(x["units"] for x in d["split"]), int(float(d["units"])))
            self.assertAlmostEqual(sum(x["cash"] for x in d["split"]), float(d["cash"]), 1)
            now[d["lot"]] = now.get(d["lot"], 0) + int(float(d["units"]))
        self.assertEqual(now, self.size)
        self.assertEqual(get("/warehouse")["toDecide"]["value"], len(plan["lots"]))  # SCO's KPI counts the same lots
        agreed = sum(x["cash"] for d in plan["decided"] for x in d["split"] if x.get("agreed"))
        self.assertAlmostEqual(plan["totals"]["agreedCash"], agreed, 1)
        return plan

    def test_everybody_says_yes(self):
        self.approve()
        self.assertEqual(get("/plan")["totals"]["agreedCash"], 0)  # approved is not agreed
        self.say("outlet", lambda l: l["units"])
        self.say("foodbank", lambda l: l["units"])
        plan = get("/plan")
        self.assertEqual((plan["lots"], plan["messages"]), ([], []))
        self.assertFalse([x for d in plan["decided"] for x in d["split"] if x["channel"] == "bin"])  # the food bank took what we would have binned
        self.assertEqual(sum(d["waiting"]["lines"] for d in plan["doors"]), 0)
        self.assertGreater(plan["totals"]["agreedCash"], self.plan["totals"]["waiting"]["cash"])

    def test_the_grocer_refuses_everything(self):
        self.approve()
        said = self.say("outlet", lambda l: 0)
        self.assertEqual((said["accepted"], said["returned"]), (0, said["asked"]))
        plan = get("/plan")
        self.assertEqual(sum(l["units"] for l in plan["lots"]), said["asked"])
        self.assertTrue(all(l["back"] for l in plan["lots"]))
        self.assertFalse([x for l in plan["lots"] for x in l["lines"] if x["channel"] == "outlet"])  # nobody asks them again
        self.assertIn("wants no more", plan["lots"][0]["why"])
        self.approve()
        self.say("foodbank", lambda l: 0)  # and the food bank refuses as well
        self.approve()
        plan = self.adds_up()
        self.assertEqual({x["channel"] for d in plan["decided"] for x in d["split"]}, {"bin", "recheck"})
        self.assertFalse([x for d in plan["decided"] for x in d["split"] if x.get("askFirst")])
        self.assertEqual(plan["totals"]["agreedCash"], 0)

    def test_half(self):
        self.approve()
        said = self.say("outlet", lambda l: l["units"] // 2)
        plan = get("/plan")
        self.assertEqual(sum(l["units"] for l in plan["lots"]), said["asked"] - said["accepted"])
        lot = plan["lots"][0]
        held = get("/lots/%s/sco" % lot["lot"])
        self.assertEqual((held["issues"][0]["status"], len(held["issues"])), ("open", 1))  # the same issue, open again
        self.assertEqual(held["answers"][0]["status"], "counts")
        self.approve()
        after = get("/lots/%s/sco" % lot["lot"])
        self.assertEqual((after["issues"][0]["uid"], after["issues"][0]["status"]), (held["issues"][0]["uid"], "closed"))
        self.adds_up()

    def test_undo_after_an_answer(self):
        self.approve()
        self.say("outlet", lambda l: l["units"] // 3)
        self.approve()
        ids = [d["id"] for d in get("/plan")["decided"]]
        self.assertEqual(call("POST", "/decisions/undo", {"decisions": ids})[0], 200)
        plan = self.adds_up()
        self.assertEqual(plan["decided"], [])
        self.assertEqual([c["closed"] for c in plan["channels"] if c["closed"]], [])  # the answers are withdrawn with the decisions
        self.assertEqual(plan["totals"]["waiting"], self.plan["totals"]["waiting"])
        for lot in list(self.size)[:5]:
            self.assertFalse((get("/lots/%s/sco" % lot)["inventory"][0]["status"] or "").startswith("Last Call"))

    def test_answering_twice_changes_nothing(self):
        self.approve()
        key, lines = self.door("outlet")
        body = {"answers": [{"decision": lines[0]["decision"], "line": lines[0]["line"], "asked": lines[0]["units"], "units": lines[0]["units"]}]}
        self.assertEqual(call("POST", "/doors/" + key, body)[0], 200)
        before = get("/plan")
        self.assertEqual(call("POST", "/doors/" + key, body)[0], 400)
        self.assertEqual(get("/plan")["decided"], before["decided"])

    def test_wrong_answers_write_nothing(self):
        self.approve()
        before = get("/plan")["decided"]
        key, lines = self.door("outlet")
        bank = self.door("foodbank")[1][0]
        good = {"decision": lines[0]["decision"], "line": lines[0]["line"], "asked": lines[0]["units"], "units": 1}
        for wrong in ({"units": -1}, {"units": lines[0]["units"] + 1}, {"units": 1.5}, {"units": "1"}, {"units": True}, {"units": None}, {"asked": 1}, {"line": 99}, {"line": -1},
                      {"line": "0"}, {"decision": "nope"}, {"decision": bank["decision"], "line": bank["line"], "asked": bank["units"]}):
            status, answer = call("POST", "/doors/" + key, {"answers": [dict(lines[1], asked=lines[1]["units"]), dict(good, **wrong)]})
            self.assertEqual(status, 400, wrong)
            self.assertIn("error", answer)
        for body in ({}, {"answers": []}, {"answers": "x"}, {"answers": [1]}, {"answers": [good, good]}):
            self.assertEqual(call("POST", "/doors/" + key, body)[0], 400, body)
        self.assertEqual(call("POST", "/doors/wrong-key", {"answers": [good]})[0], 404)
        self.assertEqual(call("GET", "/doors/wrong-key")[0], 404)
        self.assertEqual(get("/plan")["decided"], before)

    def test_too_late(self):
        self.approve()
        today = [l for l in self.door("outlet")[1] if l["by"] == "2026-12-11"]
        self.assertTrue(today)
        self.assertEqual(call("PUT", "/today", {"today": "2026-12-14"})[0], 200)
        key, lines = self.door("outlet")
        self.assertEqual({l["late"] for l in lines if l["by"] == "2026-12-11"}, {True})
        status, answer = call("POST", "/doors/" + key, {"answers": [{"decision": today[0]["decision"], "line": today[0]["line"], "asked": today[0]["units"], "units": 1}]})
        self.assertEqual(status, 400)
        self.assertIn("has passed", answer["error"])

    def test_their_page_tells_them_nothing_about_us(self):
        self.approve()
        key, _ = self.door("foodbank")
        page = get("/doors/" + key)
        self.assertEqual(set(page), {"today", "channel", "name", "place", "lines"})
        self.assertEqual({field for l in page["lines"] for field in l}, {"decision", "line", "lotNumber", "name", "units", "by", "expires", "askFirst", "agreed", "gone", "late", "each"})
        self.assertEqual({l["each"] for l in page["lines"]}, {None})  # prices are for the grocer only
        self.assertNotIn("grocer", json.dumps(page).lower())

    def test_a_new_start_makes_old_links_worthless(self):
        self.approve()
        key, _ = self.door("outlet")
        call("POST", "/reset", {})
        self.assertEqual(call("GET", "/doors/" + key)[0], 404)


if __name__ == "__main__":
    unittest.main()
