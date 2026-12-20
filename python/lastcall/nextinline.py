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


def _use(slots, need):
    """Take each day's need from stock that can still ship that day, oldest first. slots [[last ship day, units, ...]] are changed.
    Returns the units that stock could not cover."""
    uncovered = 0.0
    for when in sorted(need):
        want = need[when]
        for slot in slots:
            if slot[0] >= when and slot[1] > 0 and want > 0:
                take = min(want, slot[1])
                slot[1] -= take
                want -= take
        uncovered += want
    return uncovered


def can_hold(lots, in_transit, on_order, need, today, store_days=21):
    """Units on purchase orders that have not shipped yet and are not needed, per item.

    Stock only counts for days on which it can still ship to a store. What is on the road counts in full.
    """
    result = {}
    for item, ordered in on_order.items():
        slots = sorted([day(l["expires"]) - timedelta(days=store_days), l["units"]] for l in lots if l["item"] == item)
        uncovered = _use(slots, need.get(item, {}))
        result[item] = int(max(0, ordered - max(0, uncovered - in_transit.get(item, 0))))
    return result


def lines_to_hold(hold, lines, holds):
    """Which purchase order lines to ask about: the latest delivery first, and never more of an item than `hold` allows.

    hold   {item: units nothing needs}, as can_hold() returns it
    lines  [{lineId, item, units, due, ...}]: units still to come
    holds  what suppliers were asked before. Open questions count, and nobody is asked twice about the same line
    """
    left, known = dict(hold), {h["lineId"] for h in holds}
    for h in holds:
        if h["status"] == "asked":
            left[h["item"]] = left.get(h["item"], 0) - h["asked"]
    out = []
    for line in sorted(lines, key=lambda l: (l["due"], l["lineId"]), reverse=True):
        units = min(line["units"], left.get(line["item"], 0))
        if units > 0 and line["lineId"] not in known:
            left[line["item"]] -= units
            out.append(dict(line, units=units))
    return out


def sell_ahead(lots, need, today, until, store_days=21):
    """{lot: units} that still ship to stores today, get too old for them by `until`, and that nothing uses before that.

    Goods on the road are not counted, and the need is overstated, so the real surplus is larger.
    """
    result = {}
    for item in {l["item"] for l in lots}:
        slots = sorted([day(l["expires"]) - timedelta(days=store_days), l["units"], l["lot"]] for l in lots
                       if l["item"] == item and l.get("category") != "Packaging" and (day(l["expires"]) - today).days >= store_days)
        _use(slots, need.get(item, {}))
        for last, units, lot in slots:
            if last < until and int(units) > 0:
                result[lot] = int(units)
    return result
