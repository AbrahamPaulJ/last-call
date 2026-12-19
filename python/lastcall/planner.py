"""What to do with stock that can no longer ship to stores.

Plain Python, no IRIS in here, so it can be read and tested on its own. Money comes from two places only:
  * unit cost, which is in the data (purchase order line value / quantity);
  * the channel settings, which are Sam's assumptions and can be changed on the screen.

The rule, in words: the channel that pays best picks first. Each week it takes the lots that run out of time first, up to its
weekly limit for that item. What nobody pays for goes to the food bank while there is still time, and the rest to the bin.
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


def _line(channel, units, by, unit_cost, week=None):
    return {"channel": channel["uid"], "units": units, "by": by.isoformat(), "week": (week or week_of(by)).isoformat(),
            "cash": round(units * pay_each(channel, unit_cost), 2)}


def plan(lots, channels, today, taken=()):
    """Recommend a split for every lot.

    lots      [{lot, item, category, units, expires, unitCost}]; expired lots are allowed
    channels  [{uid, payPercent, costEach, minDaysLeft, weeklyLimit}]; weeklyLimit None means no limit
    taken     lines already promised: [{channel, item, week, units}]; they use up the weekly limits
    returns   {lot: [line, ...]} where a line is {channel, units, by, week, cash}
    """
    today = day(today) if isinstance(today, str) else today
    by_uid = {c["uid"]: c for c in channels}
    limited = [c for c in channels if c["uid"] not in ("bin", "recheck", "foodbank")]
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
        merged = {}
        for line in lines:  # one line per channel and lot; keep the weeks apart inside it
            merged.setdefault(line["channel"], []).append(line)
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
