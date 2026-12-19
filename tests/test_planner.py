"""The planner alone: rules, and the best possible money on small cases found by trying everything."""
import itertools
import random
import unittest
from datetime import date, timedelta

import common  # noqa: F401  (sets the import path)
from lastcall import nextinline, planner

FRIDAY = date(2026, 12, 11)


def channel(uid, pay=0, cost=0, days=None, limit=None):
    return {"uid": uid, "name": uid, "payPercent": pay, "costEach": cost, "minDaysLeft": days, "weeklyLimit": limit}


def channels(outlet=(30, 7, 1000), staff=(50, 1, 100), food=2, bin_cost=0.1):
    return [channel("outlet", outlet[0], 0, outlet[1], outlet[2]), channel("staff", staff[0], 0, staff[1], staff[2]),
            channel("foodbank", 0, 0, food), channel("bin", 0, bin_cost), channel("recheck")]


def lot(uid, units, days_left, cost=10.0, item="A", category="Cookies"):
    return {"lot": uid, "item": item, "category": category, "units": units, "unitCost": cost,
            "expires": (FRIDAY + timedelta(days=days_left)).isoformat()}


def best_possible(lots, chans, today):
    """Try every way to send every unit. Slots are (channel, week); a unit may also go to the food bank or the bin."""
    by = {c["uid"]: c for c in chans}
    choices = []
    for l in lots:
        ways = [("bin", None, planner.pay_each(by["bin"], 0))]
        if planner.last_day(by["foodbank"], l["expires"]) >= today:
            ways.append(("foodbank", None, 0.0))
        for uid in ("outlet", "staff"):
            for k in range(4):
                week = planner.week_of(today) + timedelta(weeks=k)
                if planner.last_day(by[uid], l["expires"]) >= max(week, today):
                    ways.append((uid, k, planner.pay_each(by[uid], l["unitCost"])))
        choices += [ways] * l["units"]
    best = None
    for pick in itertools.product(*choices):
        used = {}
        for uid, week, _ in pick:
            if week is not None:
                used[uid, week] = used.get((uid, week), 0) + 1
        if all(n <= by[uid]["weeklyLimit"] for (uid, _), n in used.items()):
            money = sum(p[2] for p in pick)
            best = money if best is None or money > best else best
    return best


class Rules(unittest.TestCase):
    def test_all_units_are_placed_exactly_once(self):
        lots = [lot("a", 2500, 8), lot("b", 900, 3), lot("c", 400, 1), lot("d", 70, -2), lot("e", 60, 4, item="W", category="Packaging")]
        result = planner.plan(lots, channels(), FRIDAY)
        for l in lots:
            self.assertEqual(sum(x["units"] for x in result[l["lot"]]), l["units"], l["lot"])

    def test_expired_food_only_goes_to_the_bin(self):
        self.assertEqual([x["channel"] for x in planner.plan([lot("a", 5, -1)], channels(), FRIDAY)["a"]], ["bin"])

    def test_boxes_are_checked_not_binned(self):
        line = planner.plan([lot("a", 5, -9, category="Packaging")], channels(), FRIDAY)["a"][0]
        self.assertEqual((line["channel"], line["cash"]), ("recheck", 0))

    def test_nothing_leaves_after_its_last_day(self):
        random.seed(3)
        lots = [lot(str(i), random.randint(1, 900), random.randint(0, 20), item=random.choice("ABC")) for i in range(40)]
        chans = {c["uid"]: c for c in channels()}
        for uid, lines in planner.plan(lots, list(chans.values()), FRIDAY).items():
            expires = next(l["expires"] for l in lots if l["lot"] == uid)
            for x in lines:
                self.assertGreaterEqual(x["by"], FRIDAY.isoformat())
                end = planner.last_day(chans[x["channel"]], expires)
                if end:
                    self.assertLessEqual(x["by"], end.isoformat())

    def test_weekly_limits_hold_and_promises_count(self):
        week = planner.week_of(FRIDAY).isoformat()
        taken = [{"channel": "outlet", "item": "A", "week": week, "units": 700}]
        result = planner.plan([lot("a", 2000, 8)], channels(), FRIDAY, taken)
        self.assertEqual(sum(x["units"] for x in result["a"] if x["channel"] == "outlet" and x["week"] == week), 300)

    def test_best_money_on_small_cases(self):
        random.seed(11)
        for case in range(120):
            chans = channels(outlet=(random.choice([20, 30, 60]), random.choice([3, 7, 9]), random.randint(0, 2)),
                             staff=(random.choice([10, 50]), random.choice([0, 1, 4]), random.randint(0, 1)))
            lots = [lot(str(i), random.randint(1, 2), random.randint(0, 16)) for i in range(random.randint(1, 3))]
            self.assertAlmostEqual(planner.cash(planner.plan(lots, chans, FRIDAY)), best_possible(lots, chans, FRIDAY), 2, (case, lots, chans))


class ShortLifeBaskets(unittest.TestCase):
    recipe = {"NUTS": {"price": 50.0, "parts": {"A": 1, "B": 2}}}

    def chans(self, limit=100):
        return channels(outlet=(30, 7, 0), staff=(50, 1, 0)) + [dict(channel("basket", 50, 4, 7, limit))]

    def units(self, result, uid):
        return sum(x["units"] for x in result[uid] if x["channel"] == "basket")

    def test_only_whole_baskets_from_give_away_stock(self):
        lots = [lot("a", 30, 10, cost=6), lot("b", 41, 9, cost=3, item="B"), lot("late", 500, 5, cost=3, item="B")]
        result = planner.plan(lots, self.chans(), FRIDAY, recipes=self.recipe)
        self.assertEqual((self.units(result, "a"), self.units(result, "b"), self.units(result, "late")), (20, 40, 0))
        self.assertAlmostEqual(planner.cash(result), 20 * (25 - 4), 1)
        line = next(x for x in result["a"] if x["channel"] == "basket")
        self.assertEqual((line["by"], line["baskets"]), ("2026-12-13", 20))  # 9 days left, 7 needed

    def test_paying_channels_come_first(self):
        lots = [lot("a", 30, 10), lot("b", 60, 10, item="B")]
        rich = channels(outlet=(30, 7, 1000), staff=(50, 1, 0)) + [channel("basket", 50, 4, 7, 100)]
        self.assertEqual(self.units(planner.plan(lots, rich, FRIDAY, recipes=self.recipe), "a"), 0)

    def test_deciding_lot_by_lot_gives_the_same_baskets(self):
        lots = [lot("a", 30, 10, cost=6), lot("b1", 25, 9, cost=3, item="B"), lot("b2", 80, 12, cost=3, item="B")]
        chans, taken, total = self.chans(limit=18), [], 0
        whole = planner.plan(lots, chans, FRIDAY, recipes=self.recipe)
        for l in list(lots):
            lines = planner.plan([x for x in lots if x["lot"] not in {t["lot"] for t in taken}], chans, FRIDAY, taken, self.recipe)[l["lot"]]
            self.assertEqual(lines, whole[l["lot"]])
            total += sum(x["cash"] for x in lines)
            taken += [dict(x, lot=l["lot"], item=l["item"], unitCost=l["unitCost"]) for x in lines]
        self.assertAlmostEqual(total, planner.cash(whole), 1)


class NextInLine(unittest.TestCase):
    def test_oldest_lot_first_and_whole_orders_only(self):
        lots = [{"lot": "new", "item": "A", "units": 10, "expires": "2027-02-01"}, {"lot": "old", "item": "A", "units": 3, "expires": "2027-01-01"},
                {"lot": "b", "item": "B", "units": 4, "expires": "2027-01-20"}, {"lot": "gone", "item": "B", "units": 99, "expires": "2026-12-31"}]
        orders = [{"order": str(i), "store": "S", "shipBy": "2026-12-1%d" % i, "product": "P", "baskets": 2} for i in (4, 2, 3)]
        used, short = nextinline.pack_now(lots, orders, {"P": {"A": 2, "B": 1}}, FRIDAY)
        self.assertEqual([(u["order"], u["units"]) for u in used["old"]], [("2", 3)])
        self.assertEqual(sum(u["units"] for u in used["new"]), 5)
        self.assertNotIn("gone", used)  # 20 days left is too few
        self.assertEqual(short, {"P": {"baskets": 2, "missing": {"B": 2}}})

    def test_stock_does_not_count_for_days_when_it_is_too_old(self):
        lots = [{"lot": "x", "item": "A", "units": 100, "expires": "2027-01-04"}]  # ships until Dec 14
        need = {"A": {date(2026, 12, 14): 30, date(2026, 12, 15): 50}}
        self.assertEqual(nextinline.can_hold(lots, {}, {"A": 60}, need, FRIDAY), {"A": 10})
        self.assertEqual(nextinline.can_hold(lots, {"A": 45}, {"A": 60}, need, FRIDAY), {"A": 55})


if __name__ == "__main__":
    unittest.main()
