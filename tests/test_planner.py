"""The planner alone: rules, and the best possible money on small cases found by trying everything."""
import itertools
import random
import unittest
from datetime import date, timedelta

import common  # noqa: F401  (sets the import path)
from lastcall import nextinline, planner

FRIDAY = date(2026, 12, 11)


def channel(uid, pay=0, cost=0, days=None, limit=None, book=0, least=0):
    return {"uid": uid, "name": uid, "payPercent": pay, "costEach": cost, "minDaysLeft": days, "weeklyLimit": limit,
            "active": True, "bookDays": book, "minUnits": least}


def channels(outlet=(20, 7, 1000), least=0, staff=None, bin_cost=0.1):
    return [channel("outlet", outlet[0], 0, outlet[1], outlet[2], least=least), dict(channel("staff", *(staff or (50, 0, 1, 100))), active=bool(staff)),
            channel("foodbank", 0, 0, 1, book=1), channel("bin", 0, bin_cost), channel("recheck")]


def lot(uid, units, days_left, cost=10.0, item="A", category="Cookies"):
    return {"lot": uid, "item": item, "category": category, "units": units, "unitCost": cost,
            "expires": (FRIDAY + timedelta(days=days_left)).isoformat()}


def working_days(start, days=40):
    """Written out again here, not with the planner's own calendar."""
    closed = {date(2026, 12, 25), date(2027, 1, 1)}
    every = [start + timedelta(days=i) for i in range(days)]
    return [d for d in every if d.strftime("%a") not in ("Sat", "Sun") and d not in closed]


def best_possible(lots, pay, needs, limit, today, bin_cost=0.1):
    """Try every way: each lot makes at most one trip to the grocer, in any week, with any number of units."""
    open_days, choices = working_days(today), []
    for l in lots:
        expires = date.fromisoformat(l["expires"])
        pickup = any(d < expires for d in open_days[1:])  # the food bank comes the next working day at the earliest
        rest = 0 if pickup else -bin_cost
        ways = [(None, 0, rest * l["units"])]
        for week in {d.isocalendar()[:2] for d in open_days if (expires - d).days >= needs}:
            ways += [(week, u, u * l["unitCost"] * pay / 100 + rest * (l["units"] - u)) for u in range(1, l["units"] + 1)]
        choices.append(ways)
    best = None
    for pick in itertools.product(*choices):
        used = {}
        for week, units, _ in pick:
            used[week] = used.get(week, 0) + units
        if all(n <= limit for week, n in used.items() if week):
            money = sum(p[2] for p in pick)
            best = money if best is None or money > best else best
    return best


class Rules(unittest.TestCase):
    def test_all_units_are_placed_exactly_once(self):
        lots = [lot("a", 2500, 8), lot("b", 900, 3), lot("c", 400, 1), lot("d", 70, -2), lot("e", 60, 4, item="W", category="Packaging")]
        result = planner.plan(lots, channels(), FRIDAY)
        for l in lots:
            self.assertEqual(sum(x["units"] for x in result[l["lot"]]), l["units"], l["lot"])

    def test_food_bank_comes_on_a_working_day_before_the_date_and_is_booked_the_day_before(self):
        def pickup(days):
            line = planner.plan([lot("a", 500, days)], channels(outlet=(20, 20, 0)), FRIDAY)["a"][0]
            return line["channel"], line["by"], line["bookBy"]
        self.assertEqual(pickup(6), ("foodbank", "2026-12-16", "2026-12-15"))  # expires Thu Dec 17
        self.assertEqual(pickup(4), ("foodbank", "2026-12-14", "2026-12-11"))  # expires Tue Dec 15: call today
        self.assertEqual(pickup(10), ("foodbank", "2026-12-18", "2026-12-17"))  # expires Mon Dec 21: not on the Sunday
        self.assertEqual(pickup(15), ("foodbank", "2026-12-24", "2026-12-23"))  # expires Sat Dec 26: not on Christmas Day

    def test_food_past_its_date_or_too_close_is_asked_about_and_counted_as_binned(self):
        for days in (-30, -1, 0, 1, 3):  # what expires on Monday cannot be picked up before its date
            line = planner.plan([lot("a", 50, days)], channels(), FRIDAY)["a"][0]
            self.assertEqual((line["channel"], line["askFirst"], line["cash"], line["bookBy"]), ("bin", True, -5.0, "2026-12-11"), days)

    def test_boxes_are_checked_not_binned(self):
        line = planner.plan([lot("a", 5, -9, category="Packaging")], channels(), FRIDAY)["a"][0]
        self.assertEqual((line["channel"], line["cash"]), ("recheck", 0))

    def test_only_working_days_and_never_after_the_last_day(self):
        random.seed(3)
        needs = {"outlet": 7, "staff": 1, "foodbank": 1}
        for today in (FRIDAY, date(2026, 12, 12), date(2026, 12, 23), date(2026, 12, 24)):
            expires = {str(i): today + timedelta(days=random.randint(0, 20)) for i in range(40)}
            lots = [dict(lot(i, random.randint(1, 900), 0, item=random.choice("ABC")), expires=e.isoformat()) for i, e in expires.items()]
            open_days = set(working_days(today))
            for uid, lines in planner.plan(lots, channels(staff=(50, 0, 1, 100), least=100), today).items():
                for x in lines:
                    self.assertIn(date.fromisoformat(x["by"]), open_days)
                    self.assertIn(date.fromisoformat(x.get("bookBy", x["by"])), open_days)
                    if x["channel"] in needs:
                        self.assertGreaterEqual((expires[uid] - date.fromisoformat(x["by"])).days, needs[x["channel"]])

    def test_one_trip_per_door_and_none_for_a_handful(self):
        random.seed(5)
        lots = [lot(str(i), random.randint(1, 1500), random.randint(0, 20), item=random.choice("ABCD")) for i in range(30)]
        for lines in planner.plan(lots, channels(least=100, staff=(50, 0, 1, 100)), FRIDAY).values():
            self.assertEqual(len({x["channel"] for x in lines}), len(lines))
            self.assertFalse([x for x in lines if x["channel"] == "outlet" and x["units"] < 100])
        line, = planner.plan([lot("a", 99, 10)], channels(least=100), FRIDAY)["a"]
        self.assertEqual((line["channel"], line["units"]), ("foodbank", 99))

    def test_weekly_limits_hold_and_promises_count(self):
        week = planner.week_of(FRIDAY).isoformat()
        taken = [{"channel": "outlet", "item": "A", "week": week, "units": 700}]
        result = planner.plan([lot("a", 2000, 8)], channels(), FRIDAY, taken)
        self.assertEqual(sum(x["units"] for x in result["a"] if x["channel"] == "outlet"), 300)

    def test_best_money_on_small_cases(self):
        random.seed(11)
        for case in range(120):
            pay, needs, limit = random.choice([10, 20, 30]), random.choice([3, 7, 9]), random.randint(0, 4)
            lots = [lot(str(i), random.randint(1, 4), random.randint(0, 16)) for i in range(random.randint(1, 3))]
            got = planner.cash(planner.plan(lots, channels(outlet=(pay, needs, limit)), FRIDAY))
            self.assertAlmostEqual(got, best_possible(lots, pay, needs, limit, FRIDAY), 2, (case, lots, pay, needs, limit))


class ShortLifeBaskets(unittest.TestCase):
    recipe = {"NUTS": {"price": 50.0, "parts": {"A": 1, "B": 2}}}

    def chans(self, limit=100):
        return channels(outlet=(30, 7, 0)) + [channel("basket", 50, 4, 7, limit)]

    def units(self, result, uid):
        return sum(x["units"] for x in result[uid] if x["channel"] == "basket")

    def test_only_whole_baskets_from_give_away_stock(self):
        lots = [lot("a", 30, 10, cost=6), lot("b", 41, 9, cost=3, item="B"), lot("late", 500, 5, cost=3, item="B")]
        result = planner.plan(lots, self.chans(), FRIDAY, recipes=self.recipe)
        self.assertEqual((self.units(result, "a"), self.units(result, "b"), self.units(result, "late")), (20, 40, 0))
        self.assertAlmostEqual(planner.cash(result), 20 * (25 - 4), 1)
        line = next(x for x in result["a"] if x["channel"] == "basket")
        self.assertEqual((line["by"], line["baskets"]), ("2026-12-11", 20))  # the 9-day lot must leave by Sunday, so by Friday

    def test_paying_channels_come_first(self):
        lots = [lot("a", 30, 10), lot("b", 60, 10, item="B")]
        rich = channels(outlet=(30, 7, 1000)) + [channel("basket", 50, 4, 7, 100)]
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


    def test_off_means_off(self):
        lots = [lot("a", 30, 10, cost=6), lot("b", 60, 10, cost=3, item="B")]
        chans = self.chans()
        chans[-1]["active"] = False
        self.assertEqual(self.units(planner.plan(lots, chans, FRIDAY, recipes=self.recipe), "a"), 0)


class NextInLine(unittest.TestCase):
    def test_sell_ahead_is_what_nothing_uses_in_time(self):
        lots = [{"lot": "x", "item": "A", "units": 100, "expires": "2027-01-04"}, {"lot": "y", "item": "A", "units": 50, "expires": "2027-01-10"},
                {"lot": "old", "item": "A", "units": 9, "expires": "2026-12-20"}, {"lot": "far", "item": "A", "units": 70, "expires": "2027-06-01"}]
        need = {"A": {date(2026, 12, 14): 30, date(2026, 12, 16): 20}}  # x ships until Dec 14, y until Dec 20
        self.assertEqual(nextinline.sell_ahead(lots, need, FRIDAY, date(2027, 1, 31)), {"x": 70, "y": 30})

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
