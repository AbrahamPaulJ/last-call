"""What to do with stock that can no longer ship to stores.

Plain Python, no IRIS in here, so it can be read and tested on its own. Money comes from two places only:
  * unit cost, which is in the data (purchase order line value / quantity);
  * the channel settings, which are Sam's assumptions and can be changed on the screen.

The rule, in words: the channel that pays best picks first. Each week it takes the lots that run out of time first, up to its
weekly limit for that item. What nobody pays for is first offered to short-life baskets: a gift basket from SCO's bill of
materials that can be packed entirely from stock we would otherwise give away. The rest goes to the food bank while there is
still time, and what is too late for that goes to the bin.
"""
from datetime import date, timedelta

PACKAGING = "Packaging"


def day(text):
    return date.fromisoformat(text[:10])


def week_of(d):
    """Monday of the week."""
    return d - timedelta(days=d.weekday())


def pay_each(channel, unit_cost):
    """Dollars per unit that come back through a channel (negative for the bin)."""
    return round(unit_cost * channel["payPercent"] / 100.0, 4) - channel["costEach"]


def last_day(channel, expires):
    """Last day a unit can leave through this channel. None means there is no last day (the bin)."""
    return None if channel["minDaysLeft"] is None else day(expires) - timedelta(days=channel["minDaysLeft"])


def basket_money(channel, price):
    """Dollars that one short-life basket brings: its share of the list price, less wrap and packing."""
    return round(price * channel["payPercent"] / 100.0 - channel["costEach"], 2)


def _line(channel, units, by, unit_cost, week=None):
    return {"channel": channel["uid"], "units": units, "by": by.isoformat(), "week": (week or week_of(by)).isoformat(),
            "cash": round(units * pay_each(channel, unit_cost), 2)}


def _baskets(channel, recipes, items, left, today, taken):
    """Short-life baskets from what no channel pays for. Yields (lot, line).

    recipes  {product: {"price": list price, "parts": {item: units}}}, packaging left out
    taken    basket lines of lots that are already decided: their units count as parts on hand
    """
    cost = {item: group[0]["unitCost"] for item, group in items.items()}
    for t in taken:
        cost.setdefault(t["item"], t["unitCost"])
    ranked = sorted(recipes.items(), key=lambda r: (-basket_money(channel, r[1]["price"]), r[0]))
    for k in range(0, 4):
        week = week_of(today) + timedelta(weeks=k)
        for product, recipe in ranked:
            money = basket_money(channel, recipe["price"])
            if money <= 0:
                continue
            promised, pack_by = {}, week + timedelta(days=6)
            for t in taken:
                if t["product"] == product and t["week"] == week.isoformat():
                    promised[t["item"]] = promised.get(t["item"], 0) + t["units"]
                    pack_by = min(pack_by, day(t["by"]))
            if pack_by < today:  # the decided parts should have been packed already
                continue
            usable = {item: [l for l in items.get(item, []) if left[l["lot"]] and last_day(channel, l["expires"]) >= max(week, today)]
                      for item in recipe["parts"]}
            count = min([channel["weeklyLimit"]] + [(promised.get(item, 0) + sum(left[l["lot"]] for l in usable[item])) // n
                                                    for item, n in recipe["parts"].items()])
            if count <= 0:
                continue
            used = []
            for item, n in recipe["parts"].items():
                want = n * count - promised.get(item, 0)
                for l in usable[item]:  # soonest expiry first
                    units = min(want, left[l["lot"]])
                    if units > 0:
                        used.append((l, units))
                        left[l["lot"]] -= units
                        want -= units
            whole = sum(n * cost[item] for item, n in recipe["parts"].items())
            by = min([pack_by] + [last_day(channel, l["expires"]) for l, _ in used])  # the oldest lot sets the day
            for l, units in used:  # each part earns its share of the basket, by cost
                yield l["lot"], {"channel": channel["uid"], "units": units, "by": by.isoformat(), "week": week.isoformat(),
                                 "cash": round(units * cost[l["item"]] / whole * money, 2), "product": product, "baskets": count}


def plan(lots, channels, today, taken=(), recipes=None):
    """Recommend a split for every lot.

    lots      [{lot, item, category, units, expires, unitCost}]; expired lots are allowed
    channels  [{uid, payPercent, costEach, minDaysLeft, weeklyLimit}]; weeklyLimit None means no limit
    taken     lines already promised: [{channel, item, week, units}]; they use up the weekly limits
    recipes   {product: {price, parts}} for short-life baskets; leave out for none
    returns   {lot: [line, ...]} where a line is {channel, units, by, week, cash}
    """
    today = day(today) if isinstance(today, str) else today
    by_uid = {c["uid"]: c for c in channels}
    limited = [c for c in channels if c["uid"] not in ("bin", "recheck", "foodbank", "basket")]
    used = {}
    for t in taken:
        key = (t["channel"], t["item"], t["week"])
        used[key] = used.get(key, 0) + t["units"]

    result = {lot["lot"]: [] for lot in lots}
    left = {lot["lot"]: int(lot["units"]) for lot in lots}
    items = {}
    for lot in sorted(lots, key=lambda l: (l["expires"], l["lot"])):
        if lot["category"] == PACKAGING:  # boxes and wrap do not go stale: check the printed date before throwing anything away
            by = max(today, day(lot["expires"]))
            result[lot["lot"]].append(_line(by_uid["recheck"], left[lot["lot"]], by, 0))
            left[lot["lot"]] = 0
        elif day(lot["expires"]) >= today:
            items.setdefault(lot["item"], []).append(lot)

    for item, group in items.items():
        cost = group[0]["unitCost"]
        for channel in sorted(limited, key=lambda c: -pay_each(c, cost)):
            if pay_each(channel, cost) <= 0:
                continue
            for k in range(0, 4):
                week = week_of(today) + timedelta(weeks=k)
                room = channel["weeklyLimit"] - used.get((channel["uid"], item, week.isoformat()), 0)
                for lot in group:  # soonest expiry first
                    end = last_day(channel, lot["expires"])
                    if room <= 0 or not left[lot["lot"]] or end < max(week, today):
                        continue
                    units = min(room, left[lot["lot"]])
                    result[lot["lot"]].append(_line(channel, units, min(end, week + timedelta(days=6)), cost, week))
                    room -= units
                    left[lot["lot"]] -= units

    if recipes and "basket" in by_uid:
        for uid, line in _baskets(by_uid["basket"], recipes, items, left, today, [t for t in taken if t["channel"] == "basket"]):
            result[uid].append(line)

    for lot in lots:
        rest = left[lot["lot"]]
        if not rest:
            continue
        end = last_day(by_uid["foodbank"], lot["expires"])
        if end >= today:
            result[lot["lot"]].append(_line(by_uid["foodbank"], rest, end, lot["unitCost"]))
        else:
            result[lot["lot"]].append(_line(by_uid["bin"], rest, max(today, day(lot["expires"])), 0))
    for lines in result.values():
        lines[:] = sorted(lines, key=lambda l: (l["by"], l["channel"]))
    return result


def cash(result):
    return round(sum(line["cash"] for lines in result.values() for line in lines), 2)


def units_by_channel(result):
    total = {}
    for lines in result.values():
        for line in lines:
            total[line["channel"]] = total.get(line["channel"], 0) + line["units"]
    return total
