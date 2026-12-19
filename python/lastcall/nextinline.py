"""The other half of the job: stop more stock from getting too old. Plain Python, no IRIS.

Two questions:
  1. Lots that cross the store limit this week: which open store orders could still take them, if we pack those orders now?
  2. How much of the same item is still on order, and how much of that is not needed?
"""
from datetime import date, timedelta

from .planner import day


def pack_now(lots, orders, bom, today, store_days=21):
    """Pack open store orders from the oldest shippable stock first, in order of ship day, and see which lots they use.

    lots    [{lot, item, units, expires}]
    orders  [{order, store, shipBy, product, baskets}]: baskets not shipped yet, one entry per order line
    bom     {product: {item: units per basket}}
    returns (used, short): used {lot: [{order, store, shipBy, product, baskets, units}]},
            short {product: {"baskets": n, "missing": {item: units}}} for lines that cannot be packed today
    """
    pool = {}
    for lot in sorted(lots, key=lambda l: (l["expires"], l["lot"])):
        if lot["units"] > 0 and (day(lot["expires"]) - today).days >= store_days:
            pool.setdefault(lot["item"], []).append([lot["lot"], lot["units"]])
    used, short = {}, {}
    for line in sorted(orders, key=lambda o: (o["shipBy"], o["order"], o["product"])):
        need = {item: n * line["baskets"] for item, n in bom[line["product"]].items()}
        missing = {item: units - sum(u for _, u in pool.get(item, [])) for item, units in need.items()}
        missing = {item: units for item, units in missing.items() if units > 0}
        if missing:
            entry = short.setdefault(line["product"], {"baskets": 0, "missing": {}})
            entry["baskets"] += line["baskets"]
            for item in missing:
                entry["missing"][item] = entry["missing"].get(item, 0) + need[item]
            continue
        for item, units in need.items():
            for slot in pool[item]:
                take = min(units, slot[1])
                if take:
                    used.setdefault(slot[0], []).append(dict(line, units=take))
                    slot[1] -= take
                    units -= take
    return used, short


def daily_need(orders, forecast, bom, today, until):
    """Item -> {day: units}. Open orders and the demand plan are added together, which overstates the need on purpose."""
    need = {}

    def add(product, when, baskets):
        for item, n in bom.get(product, {}).items():
            days = need.setdefault(item, {})
            days[when] = days.get(when, 0) + n * baskets

    for line in orders:
        add(line["product"], min(max(day(line["shipBy"]), today), until), line["baskets"])
    for plan in forecast:
        start = day(plan["start"])
        for i in range(int(plan["days"])):
            when = start + timedelta(days=i)
            if today <= when <= until:
                add(plan["product"], when, plan["baskets"] / plan["days"])
    return need


def can_hold(lots, in_transit, on_order, need, today, store_days=21):
    """Units on purchase orders that have not shipped yet and are not needed, per item.

    Stock only counts for days on which it can still ship to a store. What is on the road counts in full.
    """
    result = {}
    for item, ordered in on_order.items():
        slots = sorted([day(l["expires"]) - timedelta(days=store_days), l["units"]] for l in lots if l["item"] == item)
        uncovered = 0.0
        for when in sorted(need.get(item, {})):
            want = need[item][when]
            for slot in slots:
                if slot[0] >= when and slot[1] > 0 and want > 0:
                    take = min(want, slot[1])
                    slot[1] -= take
                    want -= take
            uncovered += want
        result[item] = int(max(0, ordered - max(0, uncovered - in_transit.get(item, 0))))
    return result
