"""Glue between SCO and the planner. Every function returns JSON text for the REST API."""
import json
from datetime import timedelta

from . import nextinline, planner, store

STORE_DAYS = 21


def nice(d):
    return "%s %d" % (d.strftime("%a %b"), d.day)


def _too_old(lot, today):
    return (planner.day(lot["expires"]) - today).days < STORE_DAYS


def _taken(decisions, lots):
    cost = {l["item"]: l["unitCost"] for l in lots}
    return [dict(line, item=d["item"], unitCost=cost.get(d["item"], 0)) for d in decisions for line in json.loads(d["split"])]


def _sentence(lines, names):
    """'1,000 to the outlet store by Sun Dec 13 and 200 more by Wed Dec 16, 39 to the food bank by Sat Dec 19'"""
    words = {"outlet": "to the outlet store", "staff": "to the staff shop", "foodbank": "to the food bank", "bin": "in the bin",
             "basket": "into short-life baskets"}
    parts = {}
    for line in lines:
        units, by = format(line["units"], ","), nice(planner.day(line["by"]))
        if line["channel"] == "recheck":
            parts["recheck"] = ["keep %s until someone has checked the printed date" % units]
        elif line["channel"] in parts:
            parts[line["channel"]].append("%s more by %s" % (units, by))
        else:
            parts[line["channel"]] = ["%s %s by %s" % (units, words.get(line["channel"], "to " + names[line["channel"]].lower()), by)]
    text = ", ".join(" and ".join(p) for p in parts.values())
    return text[0].upper() + text[1:]


def _money(amount):
    return "$%.2f" % (amount + 1e-9)


def _why(lot, lines, channels, names, today, recipes):
    """One sentence Sam can check."""
    by = {c["uid"]: c for c in channels}
    basket = next((line for line in lines if line["channel"] == "basket"), None)
    got = {line["channel"] for line in lines}
    left = (planner.day(lot["expires"]) - today).days
    if "recheck" in got:
        return "Boxes and wrap do not go stale. Look at them before anyone throws them away."
    if left < 0:
        return "Expired %s. Nobody may sell or give it away." % nice(planner.day(lot["expires"]))
    if "bin" in got:
        return "Too late for the food bank, which needs %d days." % by["foodbank"]["minDaysLeft"]
    buyers = [c for c in channels if c["uid"] != "basket" and planner.pay_each(c, lot["unitCost"]) > 0]
    paid = [c for c in buyers if c["uid"] in got]
    if basket:
        parts = ", ".join(sorted(names[i].split(" (")[0].lower() for i in recipes[basket["product"]]["parts"]))
        extra = "%d short-life baskets can be packed from stock we would give away: %s, with %s. Your price for them: %g%% of the list price" % (
            basket["baskets"], names[basket["product"]], parts, by["basket"]["payPercent"])
    if not paid and not basket:
        closed = [c["name"].lower() for c in buyers if planner.last_day(c, lot["expires"]) < today]
        full = [c["name"].lower() for c in buyers if planner.last_day(c, lot["expires"]) >= today]
        parts = (["too late for the %s" % " and ".join(closed)] if closed else []) + (
            ["older lots already fill the %s" % " and ".join(full)] if full else [])
        text = "; ".join(parts) or "no channel pays for it"
        return text[0].upper() + text[1:] + "."
    text = " and ".join("%s pays %s each" % (c["name"], _money(planner.pay_each(c, lot["unitCost"]))) for c in paid)
    if not paid:
        return extra + "."
    if "foodbank" in got or basket:
        text += ", up to %s weekly limit" % ("its" if len(paid) == 1 else "their")
        text += ". " + (extra if basket else "The rest goes to the food bank")
    return text + "."


def price(lot, split, channels, today, taken, recommended=()):
    """Turn Sam's own split {channel: units} into lines with a last day and money. Raises ValueError with a plain message."""
    by = {c["uid"]: c for c in channels}
    lines, total = [], 0
    for uid, units in split.items():
        if uid not in by:
            raise ValueError("Unknown channel: %s" % uid)
        if int(units) != units or units < 0:
            raise ValueError("Units must be whole numbers, zero or more.")
        units = int(units)
        total += units
        if not units:
            continue
        channel, expires = by[uid], planner.day(lot["expires"])
        if uid == "basket":  # only what the other parts allow
            offer = [line for line in recommended if line["channel"] == "basket"]
            if units > sum(line["units"] for line in offer):
                raise ValueError("Short-life baskets can use at most %s units of this lot." % format(sum(line["units"] for line in offer), ","))
            for line in offer:
                use = min(units, line["units"])
                if use:
                    lines.append(dict(line, units=use, cash=round(line["cash"] * use / line["units"], 2)))
                    units -= use
            continue
        if uid in ("bin", "recheck"):
            lines.append(planner._line(channel, units, max(today, expires), lot["unitCost"] if uid != "bin" else 0))
            continue
        end = planner.last_day(channel, lot["expires"])
        if end < today or expires < today:
            raise ValueError("%s needs %d days left. This lot has %d." % (
                channel["name"], channel["minDaysLeft"], (expires - today).days))
        week = planner.week_of(today)
        while units:
            room = units
            last_week = week + timedelta(weeks=1) > end
            if channel["weeklyLimit"] is not None and not last_week:
                room = min(units, max(0, channel["weeklyLimit"] - sum(
                    t["units"] for t in taken if (t["channel"], t["item"], t["week"]) == (uid, lot["item"], week.isoformat()))))
            if room:
                sunday = end if channel["weeklyLimit"] is None else min(end, week + timedelta(days=6))
                lines.append(planner._line(channel, room, sunday, lot["unitCost"], week))
                units -= room
            week += timedelta(weeks=1)
    if total != lot["units"]:
        raise ValueError("The split adds up to %s units, the lot has %s." % (format(total, ","), format(lot["units"], ",")))
    return sorted(lines, key=lambda l: (l["by"], l["channel"]))


def _describe(lot, lines, channels, names, today, recipes):
    """Everything the page shows for one lot."""
    end = {c["uid"]: planner.last_day(c, lot["expires"]) for c in channels}
    expires = planner.day(lot["expires"])
    options = []
    for c in channels:
        packaging = lot["category"] == planner.PACKAGING
        if c["uid"] == "basket":
            offer = [line for line in lines if line["channel"] == "basket"]
            if offer:
                units = sum(line["units"] for line in offer)
                options.append({"channel": "basket", "open": True, "lastDay": offer[0]["by"], "most": units, "product": names[offer[0]["product"]],
                                "each": round(sum(line["cash"] for line in offer) / units, 4)})
            continue
        ok = (c["uid"] == "bin") or (c["uid"] == "recheck" and packaging) or (
            c["uid"] not in ("bin", "recheck") and end[c["uid"]] >= today and expires >= today)
        if c["uid"] != "recheck" or packaging:
            options.append({"channel": c["uid"], "open": ok, "lastDay": end[c["uid"]].isoformat() if end[c["uid"]] else None,
                            "each": planner.pay_each(c, lot["unitCost"])})
    return {"lot": lot["lot"], "lotNumber": lot["lotNumber"], "item": lot["item"], "name": lot["name"], "category": lot["category"],
            "units": lot["units"], "cost": round(lot["units"] * lot["unitCost"], 2), "unitCost": lot["unitCost"],
            "expires": expires.isoformat(), "daysLeft": (expires - today).days, "lines": lines, "actBy": lines[0]["by"],
            "cash": round(sum(l["cash"] for l in lines), 2), "summary": _sentence(lines, names),
            "why": _why(lot, lines, channels, names, today, recipes), "options": options}


def _state():
    today = planner.day(store.today())
    channels, decisions = store.channels(), store.decisions()
    return today, channels, dict(store.products(), **{c["uid"]: c["name"] for c in channels}), decisions, store.lots()


def plan():
    """The Last Call screen: open lots with a recommended split, decided lots, and the totals."""
    today, channels, names, decisions, lots = _state()
    decided = {d["lot"] for d in decisions}
    old = [l for l in lots if _too_old(l, today)]
    waiting = [l for l in old if l["lot"] not in decided]
    taken, recipes = _taken(decisions, lots), store.recipes()
    result = planner.plan(waiting, channels, today, taken, recipes)
    shown = sorted((_describe(l, result[l["lot"]], channels, names, today, recipes) for l in waiting),
                   key=lambda r: (r["actBy"], r["daysLeft"] >= 0, -r["cash"], r["name"], r["lot"]))

    tomorrow = today + timedelta(days=3 if today.weekday() == 4 else 1)  # on a Friday the question is "can it wait until Monday?"
    later = planner.plan(waiting, channels, tomorrow, taken, recipes)
    binned = lambda r: planner.units_by_channel(r).get("bin", 0)
    bin_cost = next(c["costEach"] for c in channels if c["uid"] == "bin")
    food = [l for l in waiting if l["category"] != planner.PACKAGING]
    by_lot = {l["lot"]: l for l in lots}
    good = [l for l in old if (planner.day(l["expires"]) - today).days >= 0]
    return json.dumps({
        "today": today.isoformat(), "storeDays": STORE_DAYS, "lots": shown, "channels": channels,
        "decided": [dict(d, split=json.loads(d["split"]), lotNumber=by_lot[d["lot"]]["lotNumber"], name=by_lot[d["lot"]]["name"],
                         expires=by_lot[d["lot"]]["expires"][:10], late=d["status"] == "approved" and d["actBy"] < today.isoformat())
                    for d in decisions if d["lot"] in by_lot],
        "totals": {
            "stockUnits": sum(l["units"] for l in lots),
            "goodButTooOld": {"units": sum(l["units"] for l in good), "lots": len(good),
                              "cost": round(sum(l["units"] * l["unitCost"] for l in good), 2)},
            "expired": {"units": sum(l["units"] for l in old) - sum(l["units"] for l in good), "lots": len(old) - len(good),
                        "cost": round(sum(l["units"] * l["unitCost"] for l in old) - sum(l["units"] * l["unitCost"] for l in good), 2)},
            "exactlyOnLimit": sum(l["units"] for l in lots if (planner.day(l["expires"]) - today).days == STORE_DAYS),
            "waiting": {"lots": len(waiting), "cash": planner.cash(result), "units": planner.units_by_channel(result)},
            "doNothing": -round(sum(l["units"] for l in food) * bin_cost, 2),
            "decidedCash": round(sum(float(d["cash"] or 0) for d in decisions), 2),
            "wait": {"until": tomorrow.isoformat(), "cash": round(planner.cash(result) - planner.cash(later), 2),
                     "units": binned(later) - binned(result)}}})


def decide(request):
    """Check a request and return what must be written: [{lot, item, split, summary, units, cash, actBy, asRecommended}].

    request {"lots": ["uid", ...]} takes the recommendation; {"lot": "uid", "split": {"outlet": 500, ...}} is Sam's own split.
    """
    body = json.loads(request)
    today, channels, names, decisions, lots = _state()
    decided = {d["lot"] for d in decisions}
    waiting = {l["lot"]: l for l in lots if _too_old(l, today) and l["lot"] not in decided}
    taken = _taken(decisions, lots)
    recommended = planner.plan(list(waiting.values()), channels, today, taken, store.recipes())
    out = []
    for uid in body.get("lots") or [body.get("lot")]:
        if uid in decided:
            raise ValueError("This lot already has a decision. Undo it first.")
        if uid not in waiting:
            raise ValueError("This lot is not waiting for a decision.")
        lot, lines, same = waiting[uid], recommended[uid], True
        if body.get("split"):
            lines = price(lot, body["split"], channels, today, taken, recommended[uid])
            count = lambda ls: {c: sum(l["units"] for l in ls if l["channel"] == c) for c in {l["channel"] for l in ls}}
            same = count(lines) == count(recommended[uid])
        out.append({"lot": uid, "item": lot["item"], "split": json.dumps(lines, separators=(",", ":")),
                    "summary": _sentence(lines, names), "units": lot["units"], "cash": round(sum(l["cash"] for l in lines), 2),
                    "actBy": lines[0]["by"], "asRecommended": int(same), "main": max(lines, key=lambda l: l["units"])["channel"]})
    return json.dumps(out)


def options(uid):
    """The choices for one lot, for SCO's issue analysis: the recommendation, then everything one way."""
    today, channels, names, decisions, lots = _state()
    lot = next((l for l in lots if l["lot"] == uid), None)
    if not lot or not _too_old(lot, today):
        return json.dumps({"options": []})
    mine = [d for d in decisions if d["lot"] != uid]
    waiting = [l for l in lots if _too_old(l, today) and l["lot"] not in {d["lot"] for d in mine}]
    recipes = store.recipes()
    lines = planner.plan(waiting, channels, today, _taken(mine, lots), recipes)[uid]
    view = _describe(lot, lines, channels, names, today, recipes)
    out = [{"name": "Recommended split", "text": view["summary"], "cash": view["cash"], "days": max(0, (planner.day(view["actBy"]) - today).days),
            "recommended": 1}]
    for uid2 in ("foodbank", "bin"):
        if next(o for o in view["options"] if o["channel"] == uid2)["open"] and {l["channel"] for l in lines} != {uid2}:
            alone = price(lot, {uid2: lot["units"]}, channels, today, [])
            out.append({"name": "All to the " + names[uid2].lower(), "text": _sentence(alone, names),
                        "cash": round(sum(l["cash"] for l in alone), 2), "days": max(0, (planner.day(alone[0]["by"]) - today).days),
                        "recommended": 0})
    left = view["daysLeft"]
    title = "%s, lot %s: %s units %s" % (lot["name"], lot["lotNumber"], format(lot["units"], ","),
                                        "expired " + nice(planner.day(lot["expires"])) if left < 0 else
                                        "too old for stores, expires " + nice(planner.day(lot["expires"])))
    return json.dumps({"title": title[:128], "why": view["why"], "cost": view["cost"], "daysLeft": left, "options": out,
                       "severity": 1 if left < 0 else 5 if left <= 7 else 3})


def next_in_line():
    today, _, _, _, lots = _state()
    names, bom, orders, until = store.products(), store.bom(), store.open_order_lines(), planner.day("2027-01-31")
    used, short = nextinline.pack_now(lots, orders, bom, today, STORE_DAYS)
    need = nextinline.daily_need(orders, store.forecast(), bom, today, until)
    transit, ordered = store.in_transit(), store.on_order()
    hold = nextinline.can_hold(lots, transit, ordered, need, today, STORE_DAYS)
    out = []
    for lot in sorted(lots, key=lambda l: l["expires"]):
        left = (planner.day(lot["expires"]) - today).days
        if STORE_DAYS <= left < STORE_DAYS + 7:
            mine = used.get(lot["lot"], [])
            units = sum(u["units"] for u in mine)
            blocked = sorted({names[i] for p, s in short.items() if lot["item"] in bom[p] for i in s["missing"] if i != lot["item"]})
            out.append({"lot": lot["lot"], "lotNumber": lot["lotNumber"], "item": lot["item"], "name": lot["name"], "units": lot["units"],
                        "cost": round(lot["units"] * lot["unitCost"], 2), "expires": lot["expires"][:10], "daysLeft": left,
                        "lastShipDay": (planner.day(lot["expires"]) - timedelta(days=STORE_DAYS)).isoformat(),
                        "taken": units, "leftOver": lot["units"] - units, "blockedBy": blocked,
                        "orders": [dict(u, productName=names[u["product"]]) for u in mine]})
    cost = {l["item"]: l["unitCost"] for l in lots}
    buying = [{"item": i, "name": names[i], "stock": sum(l["units"] for l in lots if l["item"] == i and not _too_old(l, today)),
               "inTransit": transit.get(i, 0), "onOrder": ordered[i], "need": round(sum(need.get(i, {}).values())), "canHold": hold[i],
               "holdCost": round(hold[i] * cost.get(i, 0), 2)} for i in ordered]
    return json.dumps({"today": today.isoformat(), "until": until.isoformat(), "lots": out,
                       "short": [{"product": names[p], "baskets": s["baskets"], "missing": {names[i]: n for i, n in s["missing"].items()}}
                                 for p, s in short.items()],
                       "buying": sorted(buying, key=lambda b: -b["holdCost"])})
