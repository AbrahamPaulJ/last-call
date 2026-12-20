"""Glue between SCO and the planner. Every function returns JSON text for the REST API."""
import json
from datetime import timedelta

from . import nextinline, planner, store

STORE_DAYS = 21
HORIZON = planner.day("2027-01-31")  # how far ahead we count what is needed


def nice(d):
    return "%s %d" % (d.strftime("%a %b"), d.day)


def _too_old(lot, today):
    return (planner.day(lot["expires"]) - today).days < STORE_DAYS


def _taken(decisions, lots):
    cost = {l["item"]: l["unitCost"] for l in lots}
    return [dict(line, item=d["item"], unitCost=cost.get(d["item"], 0)) for d in decisions for line in json.loads(d["split"])]


def _open(lots, decisions, today):
    """The lots that still wait for Sam. When a buyer took only a part, the rest of the lot waits as a smaller lot."""
    placed = {}
    for d in decisions:
        placed[d["lot"]] = placed.get(d["lot"], 0) + int(float(d["units"]))
    return [dict(l, units=l["units"] - placed.get(l["lot"], 0), placed=placed.get(l["lot"], 0))
            for l in lots if _too_old(l, today) and l["units"] > placed.get(l["lot"], 0)]


def _sentence(lines, names):
    """'1,000 to the discount grocer by Fri Dec 11, 39 to the food bank by Fri Dec 18, book the pickup by Thu Dec 17'"""
    words = {"outlet": "to the discount grocer", "staff": "to the staff shop", "foodbank": "to the food bank", "bin": "in the bin",
             "basket": "into short-life baskets"}
    parts = []
    for line in lines:
        units, by = format(line["units"], ","), nice(planner.day(line["by"]))
        if line["channel"] == "recheck":
            parts.append("keep %s until someone has checked the printed date" % units)
        elif line["channel"] == "bin" and line.get("askFirst"):
            parts.append("ask the food bank about %s first, bin them if they say no" % units)
        else:
            text = "%s %s by %s" % (units, words.get(line["channel"], "to " + names[line["channel"]].lower()), by)
            if line.get("bookBy"):
                text += ", book the pickup by %s" % nice(planner.day(line["bookBy"]))
            parts.append(text + (" (they said yes)" if line.get("agreed") else ""))
    text = ", ".join(parts)
    return text[0].upper() + text[1:]


def _money(amount):
    return "$%.2f" % (amount + 1e-9)


LABEL = "Check whether the label is a best-by or a use-by date."


def _ask(lot, channels, today):
    """Food that is past its date or too close to it for a normal pickup: the food bank decides, not we."""
    return lot["category"] != planner.PACKAGING and not planner.is_open(
        next(c for c in channels if c["uid"] == "foodbank"), lot["expires"], today)


def _why(lot, lines, channels, names, today, recipes):
    """One or two sentences Sam can check."""
    by = {c["uid"]: c for c in channels}
    got = {line["channel"]: line for line in lines}
    expires = planner.day(lot["expires"])
    if "recheck" in got:
        return "Boxes and wrap do not go stale. Look at them before anyone throws them away."
    if expires < today:
        return "The date on the pack was %s. Only the food bank can say if it still takes this. %s" % (nice(expires), LABEL)
    text = []
    buyers = [c for c in channels if planner.is_on(c) and c["uid"] != "basket" and planner.pay_each(c, lot["unitCost"]) > 0]
    enough = [c["name"].lower() for c in buyers if lot["item"] in c["closed"]]
    buyers = [c for c in buyers if lot["item"] not in c["closed"]]
    paid = [c for c in buyers if c["uid"] in got]
    rest = "foodbank" in got or "basket" in got or "bin" in got
    if paid:
        text.append(" and ".join("%s pays %s each" % (c["name"], _money(planner.pay_each(c, lot["unitCost"]))) for c in paid) + (
            ", up to %s weekly limit" % ("its" if len(paid) == 1 else "their") if rest else ""))
    else:
        closed = [c["name"].lower() for c in buyers if not planner.is_open(c, lot["expires"], today)]
        small = [c["name"].lower() for c in buyers if planner.is_open(c, lot["expires"], today) and lot["units"] < (c.get("minUnits") or 0)]
        full = [c["name"].lower() for c in buyers if c["name"].lower() not in closed + small]
        why = (["the %s wants no more of it" % " and ".join(enough)] if enough else []) + (
            ["too late for the %s" % " and ".join(closed)] if closed else []) + (
            ["too few units for a trip to the %s" % " and ".join(small)] if small else []) + (
            ["other lots already fill the %s" % " and ".join(full)] if full else [])
        text.append("; ".join(why) or "no channel pays for it")
    if "basket" in got:
        line = got["basket"]
        parts = ", ".join(sorted(names[i].split(" (")[0].lower() for i in recipes[line["product"]]["parts"]))
        text.append("%d short-life baskets can be packed from stock we would give away: %s, with %s. Your price for them: %g%% of the list price" % (
            line["baskets"], names[line["product"]], parts, by["basket"]["payPercent"]))
    if "bin" in got and not got["bin"].get("askFirst"):
        text.append("The food bank wants no more of it")
    elif "bin" in got:
        text.append("Too late to book a normal food bank pickup, so ask them first. " + LABEL[:-1])
    elif "foodbank" in got and paid:
        text.append("The rest goes to the food bank")
    return ". ".join(t[0].upper() + t[1:] for t in text) + "."


def price(lot, split, channels, today, taken, recommended=()):
    """Turn Sam's own split {channel: units} into one line per channel. Raises ValueError with a plain message.

    Going over a weekly limit or under a minimum is Sam's call: the buyer may have agreed to it.
    """
    by = {c["uid"]: c for c in channels}
    planned = {line["channel"]: line for line in recommended}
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
        channel = by[uid]
        if not planner.is_on(channel):
            raise ValueError("%s is switched off." % channel["name"])
        if uid == "basket":  # only what the other parts allow
            offer = planned.get("basket", {"units": 0})
            if units > offer["units"]:
                raise ValueError("Short-life baskets can use at most %s units of this lot." % format(offer["units"], ","))
            lines.append(dict(offer, units=units, cash=round(offer["cash"] * units / offer["units"], 2)))
        elif uid == "bin":
            line = planner.bin_line(channel, units, lot["expires"], today)
            lines.append(line if _ask(lot, channels, today) else {k: v for k, v in line.items() if k != "askFirst"})
        elif uid == "recheck":
            lines.append(planner._line(channel, units, planner.work_day_after(today), 0))
        elif uid == "foodbank" and _ask(lot, channels, today):  # Sam asked and they said yes
            lines.append(dict(planner._line(channel, units, planner.first_day(channel, today), lot["unitCost"]), askFirst=True))
        elif not planner.is_open(channel, lot["expires"], today):
            raise ValueError("%s needs %d days left on a working day. This lot has %d." % (
                channel["name"], channel["minDaysLeft"], (planner.day(lot["expires"]) - today).days))
        else:
            end = planner.day(planned[uid]["by"]) if uid in planned else planner.last_day(channel, lot["expires"])
            lines.append(planner._line(channel, units, end, lot["unitCost"]))
    if total != lot["units"]:
        raise ValueError("The split adds up to %s units, the lot has %s." % (format(total, ","), format(lot["units"], ",")))
    return sorted(lines, key=lambda l: (l["by"], l["channel"]))


def _describe(lot, lines, channels, names, today, recipes):
    """Everything the page shows for one lot."""
    expires, packaging = planner.day(lot["expires"]), lot["category"] == planner.PACKAGING
    ask, options = _ask(lot, channels, today), []
    for c in channels:
        if not planner.is_on(c) or (c["uid"] == "recheck" and not packaging):
            continue
        if c["uid"] == "basket":
            offer = next((line for line in lines if line["channel"] == "basket"), None)
            if offer:
                options.append({"channel": "basket", "open": True, "lastDay": offer["by"], "most": offer["units"], "product": names[offer["product"]],
                                "each": round(offer["cash"] / offer["units"], 4)})
            continue
        end = planner.last_day(c, lot["expires"])
        option = {"channel": c["uid"], "open": end is None or planner.is_open(c, lot["expires"], today),
                  "lastDay": end.isoformat() if end else None, "each": planner.pay_each(c, lot["unitCost"])}
        if c["uid"] == "foodbank" and ask:  # open, but only after they said yes
            option.update(open=True, lastDay=None, askFirst=True)
        elif lot["item"] in c["closed"]:  # Sam may still send more there, if they agreed on the phone
            option["enough"] = True
        options.append(option)
    return {"lot": lot["lot"], "lotNumber": lot["lotNumber"], "item": lot["item"], "name": lot["name"], "category": lot["category"],
            "units": lot["units"], "placed": lot.get("placed", 0), "cost": round(lot["units"] * lot["unitCost"], 2), "unitCost": lot["unitCost"],
            "expires": expires.isoformat(), "daysLeft": (expires - today).days, "lines": lines, "actBy": planner.act_by(lines),
            "askFirst": any(line["channel"] == "bin" and line.get("askFirst", False) for line in lines),
            "cash": round(sum(l["cash"] for l in lines), 2), "summary": _sentence(lines, names),
            "why": _why(lot, lines, channels, names, today, recipes), "options": options}


def _state():
    today = planner.day(store.today())
    channels, decisions, said = store.channels(), store.decisions(), store.answers()
    for c in channels:  # who took less than we offered is not offered more of the same item
        c["closed"] = sorted({a["item"] for a in said if a["channel"] == c["uid"] and a["accepted"] < a["asked"] and not a["askFirst"]})
    return today, channels, dict(store.products(), **{c["uid"]: c["name"] for c in channels}), decisions, store.lots()


RANGE = (10, 20, 30)  # percent of cost a local discount grocer may pay; nobody publishes a solid figure


def _range(waiting, channels, today, taken, recipes):
    """The money for the whole list, decided lots included, if the grocer pays less or more than Sam has set."""
    out = []
    for percent in RANGE:
        tried = [dict(c, payPercent=float(percent)) if c["uid"] == "outlet" else c for c in channels]
        grocer = next(c for c in tried if c["uid"] == "outlet")
        money = planner.cash(planner.plan(waiting, tried, today, taken, recipes)) + sum(
            t["units"] * planner.pay_each(grocer, t["unitCost"]) if t["channel"] == "outlet" else t["cash"] for t in taken)
        out.append({"payPercent": percent, "cash": round(money, 2)})
    return out


def _waiting(waiting, channels, today, tomorrow, taken, recipes, **grocer):
    """(plan today, lost by waiting) when the grocer's settings are changed."""
    tried = [dict(c, **grocer) if c["uid"] == "outlet" else c for c in channels]
    now, later = (planner.cash(planner.plan(waiting, tried, d, taken, recipes)) for d in (today, tomorrow))
    return now, round(now - later, 2)


def _choices(waiting, channels, today, tomorrow, taken, recipes, result, later):
    """Four ways through today for the lots still open, each with its money and where the units end up. The first is the plan.

    binned includes what the food bank is asked about first: it counts as binned until they say yes.
    """
    def row(key, lines):
        units = planner.units_by_channel(lines)
        return {"key": key, "cash": planner.cash(lines), "sold": sum(units.get(c, 0) for c in ("outlet", "staff", "basket")),
                "given": units.get("foodbank", 0), "binned": units.get("bin", 0)}

    nobody_pays = [dict(c, active=False) if c["uid"] in ("outlet", "staff", "basket") else c for c in channels]
    food = sum(l["units"] for l in waiting if l["category"] != planner.PACKAGING)
    bin_cost = next(c["costEach"] for c in channels if c["uid"] == "bin")
    return [row("plan", result), dict(row("wait", later), until=tomorrow.isoformat()),
            row("give", planner.plan(waiting, nobody_pays, today, taken, recipes)),
            {"key": "bin", "cash": -round(food * bin_cost, 2), "sold": 0, "given": 0, "binned": food}]


def _drain(waiting, channels, today, taken, recipes):
    """What the open lots still bring if Sam waits: one entry per working day, until waiting longer costs nothing more."""
    out, when = [], today
    for _ in range(25):
        out.append({"day": when.isoformat(), "cash": planner.cash(planner.plan(waiting, channels, when, taken, recipes))})
        when = planner.work_day_after(when + timedelta(days=1))
    while len(out) > 2 and out[-1]["cash"] == out[-2]["cash"]:
        out.pop()
    return out


def _messages(decided, lots, channels, today, place):
    """One text per door for what is approved and not gone yet. Sam copies it into a mail or reads it out; the app sends nothing."""
    by_lot, by = {l["lot"]: l for l in lots}, {c["uid"]: c for c in channels}
    doors = {"outlet": [], "foodbank": [], "ask": []}
    for d in decided:
        if d["status"] == "approved" and d["lot"] in by_lot:
            for line in json.loads(d["split"]):
                key = "ask" if line["channel"] == "bin" and line.get("askFirst") else line["channel"]
                if key in doors and not line.get("agreed"):
                    doors[key].append((line["by"], by_lot[d["lot"]], line))

    def rows(key, text):
        found, when = [], None
        for leave, lot, line in sorted(doors[key], key=lambda r: (r[0], r[1]["name"], r[1]["lot"])):
            if leave != when and key != "ask":
                found.append("%s %s:" % ("Pickup on" if key == "foodbank" else "By", nice(planner.day(leave))))
            when = leave
            found.append("- %s: %s units, date on the pack %s%s" % (lot["name"], format(line["units"], ","), nice(planner.day(lot["expires"])), text(lot)))
        return found

    out, sign = [], ["", "Sam, CrunchCo warehouse"]
    count = lambda key: {"lots": len(doors[key]), "units": sum(r[2]["units"] for r in doors[key])}
    if doors["outlet"]:
        price_each = lambda lot: ", asking %s each" % _money(planner.pay_each(by["outlet"], lot["unitCost"]))
        out.append(dict(count("outlet"), channel="outlet", title="Offer for the discount grocer", text="\n".join(
            ["Hello,", "", "we have short-dated holiday snacks to sell, sealed and in their own packs. They are at %s." % place,
             "Which of these would you take, and at what price?", ""] + rows("outlet", price_each) + sign)))
    if doors["foodbank"]:
        out.append(dict(count("foodbank"), channel="foodbank", title="Pickup request for the food bank", text="\n".join(
            ["Hello,", "", "we would like to give away sealed snacks that are too close to their date for our stores.",
             "Pickup address: %s. Can you pick them up on these days?" % place, ""] + rows("foodbank", lambda lot: "") + sign)))
    if doors["ask"]:
        out.append(dict(count("ask"), channel="foodbank", askFirst=True, title="Question for the food bank", text="\n".join(
            ["Hello,", "", "these sealed snacks are past the date on the pack, or too close to it for a normal pickup.",
             "Do you still take any of them? We bin what you cannot use. They are at %s." % place, ""] + rows("ask", lambda lot: "") + sign)))
    return out


def _door_of(line):
    """Who has to say yes to a line: outlet, foodbank or nobody."""
    return "foodbank" if line["channel"] == "bin" and line.get("askFirst") else line["channel"] if line["channel"] in ("outlet", "foodbank") else None


def _doors(decisions, channels, today):
    """Per buyer: the address of their page, what waits for their answer and what they have agreed to."""
    out = []
    for c in channels:
        if c["uid"] in ("outlet", "foodbank"):
            mine = [line for d in decisions for line in json.loads(d["split"]) if _door_of(line) == c["uid"]]
            asked, agreed = [l for l in mine if not l.get("agreed")], [l for l in mine if l.get("agreed")]
            out.append({"channel": c["uid"], "name": c["name"], "key": store.door_key(c["uid"]),
                        "waiting": {"lines": len(asked), "units": sum(l["units"] for l in asked), "cash": round(sum(l["cash"] for l in asked if l["channel"] == c["uid"]), 2)},
                        "agreed": {"lines": len(agreed), "units": sum(l["units"] for l in agreed), "cash": round(sum(l["cash"] for l in agreed), 2)}})
    return out


def _hold_now():
    """Units per item on order that nothing needs: the same numbers as on the Next in line page."""
    today, lots = planner.day(store.today()), store.lots()
    need = nextinline.daily_need(store.open_order_lines(), store.forecast(), store.bom(), today, HORIZON)
    return nextinline.can_hold(lots, store.in_transit(), store.on_order(), need, today, STORE_DAYS)


def holds_to_ask():
    lines = nextinline.lines_to_hold(_hold_now(), store.order_lines(), store.holds())
    if not lines:
        raise ValueError("There is nothing left to ask.")
    return json.dumps(sorted(lines, key=lambda l: (l["supplier"], l["due"], l["lineId"])))


def hold_answer(request):
    """Check a supplier's answer. request {"supplier": uid, "answers": [{"decision": hold uid, "asked": 320, "units": 320}]}"""
    body, out, seen = json.loads(request), [], set()
    waiting = {h["hold"]: h for h in store.holds() if h["status"] == "asked" and h["supplier"] == body["supplier"]}
    for a in body["answers"]:
        h = waiting.get(a.get("decision")) if isinstance(a, dict) else None
        if not h or h["hold"] in seen or h["asked"] != a.get("asked"):
            raise ValueError("This list has changed since you opened it. Load the page again.")
        if type(a.get("units")) is not int or not 0 <= a["units"] <= h["asked"]:
            raise ValueError("Please give a whole number from 0 to %s." % format(h["asked"], ","))
        seen.add(h["hold"])
        out.append({"hold": h["hold"], "units": a["units"]})
    if not out:
        raise ValueError("There is no answer in this request.")
    return json.dumps(out)


def _supplier_door(uid):
    names, mine = store.products(), [h for h in store.holds() if h["supplier"] == uid]
    if not mine:
        raise ValueError("There is nothing to answer here any more.")
    lines = [{"decision": h["hold"], "line": 0, "lotNumber": h["order"][:8].upper(), "name": names[h["item"]], "by": h["due"], "expires": h["due"],
              "units": h["asked"] if h["status"] == "asked" else h["accepted"], "each": round(h["each"], 4), "askFirst": False, "late": False,
              "agreed": h["status"] == "answered" and h["accepted"] > 0, "gone": h["status"] == "answered" and not h["accepted"]}
             for h in sorted(mine, key=lambda h: (h["due"], h["hold"]), reverse=True)]
    return json.dumps({"today": store.today(), "channel": "supplier", "name": mine[0]["supplierName"], "place": store.warehouse(), "lines": lines})


def _holds(holds):
    """Per supplier: the address of their page, what waits and what they hold back."""
    out = {}
    for h in holds:
        e = out.setdefault(h["supplier"], {"supplier": h["supplier"], "name": h["supplierName"], "key": store.door_key("supplier:" + h["supplier"]),
                                           "lines": 0, "asked": 0, "askedValue": 0, "waiting": 0, "held": 0, "heldValue": 0})
        e["lines"] += 1
        e["asked"] += h["asked"]
        e["askedValue"] += h["asked"] * h["each"]
        e["waiting"] += h["status"] == "asked"
        e["held"] += h["accepted"]
        e["heldValue"] += h["accepted"] * h["each"]
    return [dict(e, askedValue=round(e["askedValue"], 2), heldValue=round(e["heldValue"], 2)) for e in sorted(out.values(), key=lambda e: -e["askedValue"])]


def door(uid):
    """What somebody outside sees on their own page: their lines, and nothing about our costs or the others we asked."""
    if uid.startswith("supplier:"):
        return _supplier_door(uid.split(":", 1)[1])
    today, channels, names, decisions, lots = _state()
    by_lot, channel = {l["lot"]: l for l in lots}, next(c for c in channels if c["uid"] == uid)
    rows = []
    for d in decisions:
        for i, line in enumerate(json.loads(d["split"])):
            if _door_of(line) != uid or d["lot"] not in by_lot:
                continue
            lot = by_lot[d["lot"]]
            rows.append({"decision": d["id"], "line": i, "lotNumber": lot["lotNumber"], "name": lot["name"], "units": line["units"], "by": line["by"],
                         "expires": lot["expires"][:10], "askFirst": bool(line.get("askFirst")), "agreed": bool(line.get("agreed")),
                         "gone": d["status"] == "gone", "late": line["by"] < today.isoformat() and not line.get("agreed"),
                         "each": round(planner.pay_each(channel, lot["unitCost"]), 4) if uid == "outlet" else None})
    return json.dumps({"today": today.isoformat(), "channel": uid, "name": channel["name"], "place": store.warehouse(),
                       "lines": sorted(rows, key=lambda r: (r["askFirst"], r["by"], r["name"], r["lotNumber"]))})


def answer(request):
    """Check the answers of a buyer and return what must be written, one entry per decision.

    request {"channel": "outlet", "answers": [{"decision": uid, "line": 0, "asked": 1000, "units": 400}]}
    Units they take are agreed. Units they leave are returned: they wait for Sam again. Only food that was "ask first" stays
    in the bin when they leave it, because that is what Sam approved.
    """
    body = json.loads(request)
    today, channels, names, decisions, lots = _state()
    by, items = {c["uid"]: c for c in channels}, {d["id"]: d for d in decisions}
    groups = {}
    for a in body["answers"]:
        if not isinstance(a, dict) or a.get("decision") not in items or items[a["decision"]]["status"] != "approved":
            raise ValueError("This list has changed since you opened it. Load the page again.")
        groups.setdefault(a["decision"], {})
        if a.get("line") in groups[a["decision"]]:
            raise ValueError("One answer per line, please.")
        groups[a["decision"]][a.get("line")] = a
    if not groups:
        raise ValueError("There is no answer in this request.")
    out = []
    for uid, said in groups.items():
        d, lines, kept, returned, log = items[uid], json.loads(items[uid]["split"]), [], 0, []
        for i in said:
            if type(i) is not int or not 0 <= i < len(lines) or _door_of(lines[i]) != body["channel"] or lines[i].get("agreed") or lines[i]["units"] != said[i].get("asked"):
                raise ValueError("This list has changed since you opened it. Load the page again.")
        for i, line in enumerate(lines):
            if i not in said:
                kept.append(line)
                continue
            units, ask = said[i].get("units"), line["channel"] == "bin"
            if type(units) is not int or not 0 <= units <= line["units"]:
                raise ValueError("Please give a whole number from 0 to %s." % format(line["units"], ","))
            if line["by"] < today.isoformat():
                raise ValueError("The day for this one has passed. Please call CrunchCo.")
            log.append({"asked": line["units"], "units": units, "askFirst": int(ask)})
            rest = line["units"] - units
            if ask:
                if units:
                    pickup = planner._line(by["foodbank"], units, planner.first_day(by["foodbank"], today), 0)
                    pickup.pop("bookBy", None)  # the call is done
                    kept.append(dict(pickup, askFirst=True, agreed=True))
                if rest:
                    kept.append(planner.settled_bin(dict(line, units=rest, cash=round(line["cash"] * rest / line["units"], 2))))
            else:
                if units:
                    kept.append(dict({k: v for k, v in line.items() if k != "bookBy"}, units=units, cash=round(line["cash"] * units / line["units"], 2), agreed=True))
                returned += rest
        kept.sort(key=lambda l: (l["by"], l["channel"]))
        out.append({"decision": uid, "was": d["split"], "split": json.dumps(kept, separators=(",", ":")), "units": sum(l["units"] for l in kept),
                    "cash": round(sum(l["cash"] for l in kept), 2), "summary": _sentence(kept, names) if kept else d["summary"],
                    "actBy": planner.act_by(kept) if kept else d["actBy"], "returned": returned, "answers": log})
    return json.dumps(out)


def plan():
    """The Last Call screen: open lots with a recommended split, decided lots, and the totals."""
    today, channels, names, decisions, lots = _state()
    old = [l for l in lots if _too_old(l, today)]
    waiting = _open(lots, decisions, today)
    taken, recipes = _taken(decisions, lots), store.recipes()
    result = planner.plan(waiting, channels, today, taken, recipes)
    left = {a["lot"] for a in store.answers() if a["accepted"] < a["asked"] and not a["askFirst"]}
    shown = sorted((dict(_describe(l, result[l["lot"]], channels, names, today, recipes), back=l["lot"] in left) for l in waiting),
                   key=lambda r: (r["actBy"], r["daysLeft"] >= 0, -r["cash"], r["name"], r["lot"]))

    tomorrow = planner.work_day_after(today + timedelta(days=1))  # on a Friday the question is "can it wait until Monday?"
    later = planner.plan(waiting, channels, tomorrow, taken, recipes)
    lost = [{"payPercent": p, "cash": _waiting(waiting, channels, today, tomorrow, taken, recipes, payPercent=float(p))[1]} for p in RANGE]
    decided_cash = round(sum(float(d["cash"] or 0) for d in decisions), 2)
    doors = _doors(decisions, channels, today)
    grocer = next(c for c in channels if c["uid"] == "outlet")
    slower = _waiting(waiting, channels, today, tomorrow, taken, recipes, bookDays=grocer["bookDays"] + 1)
    binned = lambda r: planner.units_by_channel(r).get("bin", 0)
    bin_cost = next(c["costEach"] for c in channels if c["uid"] == "bin")
    food = [l for l in waiting if l["category"] != planner.PACKAGING]
    by_lot = {l["lot"]: l for l in lots}
    good = [l for l in old if (planner.day(l["expires"]) - today).days >= 0]
    return json.dumps({
        "today": today.isoformat(), "storeDays": STORE_DAYS, "lots": shown, "channels": channels,
        "decided": [dict(d, split=json.loads(d["split"]), lotNumber=by_lot[d["lot"]]["lotNumber"], name=by_lot[d["lot"]]["name"],
                         expires=by_lot[d["lot"]]["expires"][:10], late=d["status"] == "approved" and min(line["by"] for line in json.loads(d["split"])) < today.isoformat())
                    for d in decisions if d["lot"] in by_lot],
        "drain": _drain(waiting, channels, today, taken, recipes),
        "doors": doors, "news": store.news(), "sco": store.issues(),
        "choices": _choices(waiting, channels, today, tomorrow, taken, recipes, result, later),
        "messages": _messages(decisions, lots, channels, today, store.warehouse()),
        "totals": {
            "stockUnits": sum(l["units"] for l in lots),
            "goodButTooOld": {"units": sum(l["units"] for l in good), "lots": len(good),
                              "cost": round(sum(l["units"] * l["unitCost"] for l in good), 2)},
            "expired": {"units": sum(l["units"] for l in old) - sum(l["units"] for l in good), "lots": len(old) - len(good),
                        "cost": round(sum(l["units"] * l["unitCost"] for l in old) - sum(l["units"] * l["unitCost"] for l in good), 2)},
            "exactlyOnLimit": sum(l["units"] for l in lots if (planner.day(l["expires"]) - today).days == STORE_DAYS),
            "waiting": {"lots": len(waiting), "cash": planner.cash(result), "units": planner.units_by_channel(result)},
            "askFirst": {"units": sum(line["units"] for lines in result.values() for line in lines if line["channel"] == "bin"),
                         "lots": sum(any(line["channel"] == "bin" for line in lines) for lines in result.values())},
            "range": _range(waiting, channels, today, taken, recipes),
            "doNothing": -round(sum(l["units"] for l in food) * bin_cost, 2),
            "decidedCash": decided_cash, "agreedCash": round(sum(d["agreed"]["cash"] for d in doors), 2),
            "notice": {"bookDays": grocer["bookDays"] + 1, "cash": round(slower[0] + decided_cash, 2), "wait": slower[1]},
            "wait": {"until": tomorrow.isoformat(), "cash": round(planner.cash(result) - planner.cash(later), 2),
                     "units": binned(later) - binned(result), "range": lost}}})


def decide(request):
    """Check a request and return what must be written: [{lot, item, split, summary, units, cash, actBy, asRecommended}].

    request {"lots": ["uid", ...]} takes the recommendation; {"lot": "uid", "split": {"outlet": 500, ...}} is Sam's own split.
    """
    body = json.loads(request)
    today, channels, names, decisions, lots = _state()
    waiting = {l["lot"]: l for l in _open(lots, decisions, today)}
    decided = {d["lot"] for d in decisions} - set(waiting)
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
                    "actBy": planner.act_by(lines), "asRecommended": int(same), "main": max(lines, key=lambda l: l["units"])["channel"]})
    return json.dumps(out)


def options(uid):
    """The choices for one lot, for SCO's issue analysis: the recommendation, then everything one way."""
    today, channels, names, decisions, lots = _state()
    lot = next((l for l in lots if l["lot"] == uid), None)
    if not lot or not _too_old(lot, today):
        return json.dumps({"options": []})
    mine, waiting = decisions, _open(lots, decisions, today)
    if uid not in {l["lot"] for l in waiting}:  # already decided: what the choices were
        mine = [d for d in decisions if d["lot"] != uid]
        waiting = _open(lots, mine, today)
    lot = next(l for l in waiting if l["lot"] == uid)
    recipes = store.recipes()
    lines = planner.plan(waiting, channels, today, _taken(mine, lots), recipes)[uid]
    view = _describe(lot, lines, channels, names, today, recipes)
    out = [{"name": "Recommended split", "text": view["summary"], "cash": view["cash"], "days": max(0, (planner.day(view["actBy"]) - today).days),
            "recommended": 1}]
    for uid2 in ("foodbank", "bin"):
        option = next(o for o in view["options"] if o["channel"] == uid2)
        if option["open"] and not option.get("askFirst") and {l["channel"] for l in lines} != {uid2}:
            alone = price(lot, {uid2: lot["units"]}, channels, today, [])
            out.append({"name": "All to the " + names[uid2].lower(), "text": _sentence(alone, names),
                        "cash": round(sum(l["cash"] for l in alone), 2), "days": max(0, (planner.day(planner.act_by(alone)) - today).days),
                        "recommended": 0})
    left = view["daysLeft"]
    title = "%s, lot %s: %s units %s" % (lot["name"], lot["lotNumber"], format(lot["units"], ","),
                                        "expired " + nice(planner.day(lot["expires"])) if left < 0 else
                                        "too old for stores, expires " + nice(planner.day(lot["expires"])))
    return json.dumps({"title": title[:128], "why": view["why"], "cost": view["cost"], "daysLeft": left, "options": out,
                       "severity": 1 if left < 0 else 5 if left <= 7 else 3})


def _sell_ahead(lots, need, today, until):
    """Good stock that no store order and no demand plan uses before it gets too old for stores. Worth an offer while it is fresh."""
    spare = nextinline.sell_ahead(lots, need, today, until, STORE_DAYS)
    rows = [{"lot": l["lot"], "lotNumber": l["lotNumber"], "item": l["item"], "name": l["name"], "units": spare[l["lot"]], "of": l["units"],
             "cost": round(spare[l["lot"]] * l["unitCost"], 2), "expires": l["expires"][:10], "daysLeft": (planner.day(l["expires"]) - today).days,
             "storesUntil": (planner.day(l["expires"]) - timedelta(days=STORE_DAYS)).isoformat()}
            for l in sorted(lots, key=lambda l: (l["expires"], l["lot"])) if spare.get(l["lot"])]
    return {"units": sum(r["units"] for r in rows), "cost": round(sum(r["cost"] for r in rows), 2), "lots": rows}


def next_in_line():
    today, _, _, _, lots = _state()
    names, bom, orders, until = store.products(), store.bom(), store.open_order_lines(), HORIZON
    used, short = nextinline.pack_now(lots, orders, bom, today, STORE_DAYS)
    need = nextinline.daily_need(orders, store.forecast(), bom, today, until)
    transit, ordered = store.in_transit(), store.on_order()
    hold = nextinline.can_hold(lots, transit, ordered, need, today, STORE_DAYS)
    trucks = store.trucks()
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
                       "short": [{"product": names[p], "baskets": s["baskets"], "missing": {names[i]: n for i, n in s["missing"].items()},
                                  "trucks": [dict(t, name=names[t["item"]], late=t["promised"] < today.isoformat()) for t in trucks if t["item"] in s["missing"]]}
                                 for p, s in short.items()],
                       "sellAhead": _sell_ahead(lots, need, today, until),
                       "holds": _holds(store.holds()), "news": store.news(),
                       "buying": sorted(buying, key=lambda b: -b["holdCost"])})


def report(name):
    """A report as CSV text, from the same answers the page shows: {"file": "last-call-plan-2026-12-11.csv", "text": "..."}"""
    from . import reports
    kind = name[:-4] if name.endswith(".csv") else name
    if kind in ("plan", "pull-sheet"):
        text = getattr(reports, kind.replace("-", "_"))(json.loads(plan()))
    elif kind == "purchase-orders":
        text = reports.purchase_orders(json.loads(next_in_line()))
    elif kind == "suppliers":
        text = reports.suppliers(store.warehouse_today(), json.loads(next_in_line()))
    elif kind == "kpis":
        text = reports.kpis(store.warehouse_today())
    elif kind in reports.TABLES:
        text = reports.table(kind, store.rows)
    else:
        raise ValueError("No such report.")
    return json.dumps({"file": "last-call-%s-%s.csv" % (kind, store.today()), "text": text})
