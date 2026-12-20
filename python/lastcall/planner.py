"""What to do with stock that can no longer ship to stores.

Plain Python, no IRIS in here, so it can be read and tested on its own. Money comes from two places only:
  * unit cost, which is in the data (purchase order line value / quantity);
  * the channel settings, which are Sam's assumptions and can be changed on the screen.

The rules, in words:
  * Outside buyers and the food bank take nothing on a weekend or a holiday. A deadline on one moves back to the working day before.
  * The channel that pays best picks first. A lot makes one trip to a door, not several, and no trip for a handful of units.
    Every way to spread the lots of an item over the weeks is tried, and the one that sells most is taken.
  * What nobody pays for goes to the food bank, which is told one working day ahead and picks up before the date on the pack.
  * Food that is past its date, or too close to it for a normal pickup, is not written off in silence: ask the food bank first,
    and bin it if they say no. It is counted as binned until they have said yes.
  * Switched off at the start: a staff shop, and short-life baskets packed only from stock nobody pays for.
"""
from datetime import date, timedelta

PACKAGING = "Packaging"
HOLIDAYS = {(12, 25), (1, 1)}
ONE_DAY = timedelta(days=1)


def day(text):
    return date.fromisoformat(text[:10])


def week_of(d):
    """Monday of the week."""
    return d - timedelta(days=d.weekday())


def is_work_day(d):
    return d.weekday() < 5 and (d.month, d.day) not in HOLIDAYS


def work_day_before(d, count=0):
    """The working day on or before d, then count working days further back."""
    while not is_work_day(d):
        d -= ONE_DAY
    return d if count == 0 else work_day_before(d - ONE_DAY, count - 1)


def work_day_after(d, count=0):
    """The working day on or after d, then count working days further on."""
    while not is_work_day(d):
        d += ONE_DAY
    return d if count == 0 else work_day_after(d + ONE_DAY, count - 1)


def is_on(channel):
    return channel.get("active", True)


def pay_each(channel, unit_cost):
    """Dollars per unit that come back through a channel (negative for the bin)."""
    return round(unit_cost * channel["payPercent"] / 100.0, 4) - channel["costEach"]


def first_day(channel, today):
    """First day something can leave this way, when Sam calls today."""
    return work_day_after(today, channel.get("bookDays") or 0)


def last_day(channel, expires):
    """Last working day a unit can leave this way. None means there is no last day (the bin)."""
    return None if channel["minDaysLeft"] is None else work_day_before(day(expires) - timedelta(days=channel["minDaysLeft"]))


def is_open(channel, expires, today):
    return is_on(channel) and day(expires) >= today and last_day(channel, expires) >= first_day(channel, today)


def act_by(lines):
    """The day Sam has to do something: the call for a pickup comes before the pickup."""
    return min(line.get("bookBy") or line["by"] for line in lines)


def basket_money(channel, price):
    """Dollars that one short-life basket brings: its share of the list price, less wrap and packing."""
    return round(price * channel["payPercent"] / 100.0 - channel["costEach"], 2)


def _line(channel, units, by, unit_cost, week=None):
    line = {"channel": channel["uid"], "units": units, "by": by.isoformat(), "week": (week or week_of(by)).isoformat(),
            "cash": round(units * pay_each(channel, unit_cost), 2)}
    if channel.get("bookDays"):
        line["bookBy"] = work_day_before(by, channel["bookDays"]).isoformat()
    return line


def bin_line(channel, units, expires, today):
    """Out of the racks, but the food bank is asked first."""
    by = max(work_day_after(today), work_day_before(max(today, day(expires))))
    return dict(_line(channel, units, by, 0), askFirst=True, bookBy=work_day_after(today).isoformat())  # the call is due now


def settled_bin(line):
    """The food bank has answered, so nobody has to ask again."""
    return {k: v for k, v in line.items() if k not in ("askFirst", "bookBy")}


def _trips(channel, group, left, today, used):
    """Which lots of one item go to a channel, and in which week: {lot: (week, units, by)}.

    One trip per lot, at most weeklyLimit units a week, no trip under minUnits. Tries every spread; the most units win, and
    between equals the one that moves the oldest lots first.
    """
    least = max(1, channel.get("minUnits") or 1)
    weeks = [week_of(today) + timedelta(weeks=k) for k in range(4)]
    room = tuple(max(0, channel["weeklyLimit"] - used.get(w, 0)) for w in weeks)
    start, choices = first_day(channel, today), []
    for lot in group:
        ways = []
        if left[lot["lot"]] >= least and is_open(channel, lot["expires"], today):
            end = last_day(channel, lot["expires"])
            for k, week in enumerate(weeks):
                by = min(end, work_day_before(week + timedelta(days=6)))
                if by >= max(week, start):
                    ways.append((k, by))
        if ways:
            choices.append((lot["lot"], left[lot["lot"]], ways))
    known = {}

    def best(i, room):
        if i == len(choices):
            return 0, ()
        if (i, room) not in known:
            uid, units, ways = choices[i]
            found = None
            for k, by in ways:
                take = min(units, room[k])
                if take >= least:
                    more, rest = best(i + 1, room[:k] + (room[k] - take,) + room[k + 1:])
                    if found is None or take + more > found[0]:
                        found = (take + more, ((uid, weeks[k], take, by),) + rest)
            skipped = best(i + 1, room)
            known[i, room] = skipped if found is None or skipped[0] > found[0] else found
        return known[i, room]

    return {uid: (week, units, by) for uid, week, units, by in best(0, room)[1]}


def _baskets(channel, recipes, items, left, today, taken):
    """Short-life baskets from what no channel pays for. Yields (lot, line).

    recipes  {product: {"price": list price, "parts": {item: units}}}, packaging left out
    taken    basket lines of lots that are already decided: their units count as parts on hand
    """
    cost = {item: group[0]["unitCost"] for item, group in items.items()}
    for t in taken:
        cost.setdefault(t["item"], t["unitCost"])
    done = set()  # one trip per lot
    ranked = sorted(recipes.items(), key=lambda r: (-basket_money(channel, r[1]["price"]), r[0]))
    for k in range(0, 4):
        week = week_of(today) + timedelta(weeks=k)
        for product, recipe in ranked:
            money = basket_money(channel, recipe["price"])
            if money <= 0:
                continue
            promised, pack_by = {}, work_day_before(week + timedelta(days=6))
            for t in taken:
                if t["product"] == product and t["week"] == week.isoformat():
                    promised[t["item"]] = promised.get(t["item"], 0) + t["units"]
                    pack_by = min(pack_by, day(t["by"]))
            if pack_by < today:  # the decided parts should have been packed already
                continue
            usable = {item: [l for l in items.get(item, []) if left[l["lot"]] and last_day(channel, l["expires"]) >= max(week, today)]
                      for item in recipe["parts"]}
            usable = {item: [l for l in group if l["lot"] not in done] for item, group in usable.items()}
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
                        done.add(l["lot"])
            whole = sum(n * cost[item] for item, n in recipe["parts"].items())
            by = min([pack_by] + [last_day(channel, l["expires"]) for l, _ in used])  # the oldest lot sets the day
            for l, units in used:  # each part earns its share of the basket, by cost
                yield l["lot"], {"channel": channel["uid"], "units": units, "by": by.isoformat(), "week": week.isoformat(),
                                 "cash": round(units * cost[l["item"]] / whole * money, 2), "product": product, "baskets": count}


def plan(lots, channels, today, taken=(), recipes=None):
    """Recommend a split for every lot.

    lots      [{lot, item, category, units, expires, unitCost}]; expired lots are allowed
    channels  [{uid, payPercent, costEach, minDaysLeft, weeklyLimit, active, bookDays, minUnits}]
              weeklyLimit None: no limit. bookDays: working days between the call and the pickup.
              closed: items they were offered and took less of, so they are not offered more
    taken     lines already promised: [{channel, item, week, units}]; they use up the weekly limits
    recipes   {product: {price, parts}} for short-life baskets; leave out for none
    returns   {lot: [line, ...]} where a line is {channel, units, by, week, cash}, plus bookBy for a pickup
              and askFirst for what the food bank is asked about before it goes to the bin
    """
    today = day(today) if isinstance(today, str) else today
    by_uid = {c["uid"]: c for c in channels}
    limited = [c for c in channels if is_on(c) and c["uid"] not in ("bin", "recheck", "foodbank", "basket")]
    used = {}
    for t in taken:
        key = (t["channel"], t["item"], t["week"])
        used[key] = used.get(key, 0) + t["units"]

    result = {lot["lot"]: [] for lot in lots}
    left = {lot["lot"]: int(lot["units"]) for lot in lots}
    items = {}
    for lot in sorted(lots, key=lambda l: (l["expires"], l["lot"])):
        if lot["category"] == PACKAGING:  # boxes and wrap do not go stale: check the printed date before throwing anything away
            by = max(work_day_after(today), work_day_before(max(today, day(lot["expires"]))))
            result[lot["lot"]].append(_line(by_uid["recheck"], left[lot["lot"]], by, 0))
            left[lot["lot"]] = 0
        elif day(lot["expires"]) >= today:
            items.setdefault(lot["item"], []).append(lot)

    for item, group in items.items():
        cost = group[0]["unitCost"]
        for channel in sorted(limited, key=lambda c: -pay_each(c, cost)):
            if pay_each(channel, cost) <= 0 or item in channel.get("closed", ()):
                continue
            promised = {day(w): units for (uid, i, w), units in used.items() if (uid, i) == (channel["uid"], item)}
            for uid, (week, units, by) in _trips(channel, group, left, today, promised).items():
                result[uid].append(_line(channel, units, by, cost, week))
                left[uid] -= units

    if recipes and "basket" in by_uid and is_on(by_uid["basket"]):
        for uid, line in _baskets(by_uid["basket"], recipes, items, left, today, [t for t in taken if t["channel"] == "basket"]):
            result[uid].append(line)

    for lot in lots:
        rest = left[lot["lot"]]
        if not rest:
            continue
        if is_open(by_uid["foodbank"], lot["expires"], today):
            if lot["item"] in by_uid["foodbank"].get("closed", ()):  # they were asked and took less
                result[lot["lot"]].append(settled_bin(bin_line(by_uid["bin"], rest, lot["expires"], today)))
                continue
            result[lot["lot"]].append(_line(by_uid["foodbank"], rest, last_day(by_uid["foodbank"], lot["expires"]), lot["unitCost"]))
        else:
            result[lot["lot"]].append(bin_line(by_uid["bin"], rest, lot["expires"], today))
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
