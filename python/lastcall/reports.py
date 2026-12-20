"""Reports Sam takes away as CSV. Each is made from an answer of the REST API, so a file and the page can not disagree."""
import csv
import io


def _csv(head, rows):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(head)
    writer.writerows(rows)
    return out.getvalue()


def _door(line, names):
    return "Ask the food bank, else bin" if line["channel"] == "bin" and line.get("askFirst") else names[line["channel"]]


def plan(p):
    """Every lot that is too old for stores, one row per door it goes to. Open lots carry the recommendation."""
    names = {c["uid"]: c["name"] for c in p["channels"]}
    rows = []
    for lot in p["lots"]:
        for line in lot["lines"]:
            rows.append([lot["lotNumber"], lot["name"], lot["expires"], "open", _door(line, names), line["units"], line["by"], line.get("bookBy", ""),
                         "%.2f" % line["cash"], "", lot["why"]])
    for d in p["decided"]:
        for line in d["split"]:
            rows.append([d["lotNumber"], d["name"], d["expires"], d["status"], _door(line, names), line["units"], line["by"], line.get("bookBy", ""),
                         "%.2f" % line["cash"], "yes" if line.get("agreed") else "", d["summary"]])
    return _csv(["Lot", "Item", "Date on the pack", "State", "Door", "Units", "Leave by", "Call by", "Money", "They said yes", "Note"], rows)


def pull_sheet(p):
    """What is approved, door by door and day by day, for the people on the floor."""
    names = {c["uid"]: c["name"] for c in p["channels"]}
    rows = [[_door(line, names), line["by"], d["lotNumber"], d["name"], line["units"], "%.2f" % line["cash"], "yes" if line.get("agreed") else "",
             "yes" if d["status"] == "gone" else ""] for d in p["decided"] for line in d["split"]]
    return _csv(["Door", "Leave by", "Lot", "Item", "Units", "Money", "They said yes", "Has left"], sorted(rows, key=lambda r: (r[0], r[1], r[3], r[2])))


def purchase_orders(line):
    """Per item: what we have, what is coming, what is needed, and what could be held back."""
    rows = [[b["item"], b["name"], b["stock"], b["inTransit"], b["need"], b["onOrder"], b["canHold"], "%.2f" % b["holdCost"]] for b in line["buying"]]
    return _csv(["Item", "Name", "Good stock", "On the road", "Needed to %s" % line["until"], "Ordered, not shipped", "Could be held back", "At cost"], rows)


def suppliers(house, line):
    """Per supplier: deliveries, how many came on time by both dates, trucks overdue now, and what they were asked to hold back."""
    asked = {r["label"]: r for r in house["asRequestedBySupplier"]}
    overdue = {r["name"]: r["shipments"] for r in house["overdue"]}
    holds = {h["name"]: h for h in line["holds"]}
    share = lambda r: "%.1f" % (100.0 * r["part"] / r["whole"]) if r["whole"] else ""
    rows = []
    for r in sorted(house["onTimeBySupplier"], key=lambda r: r["label"]):
        h, a = holds.get(r["label"]), asked[r["label"]]
        rows.append([r["label"], r["whole"], r["part"], share(r), a["part"], share(a), overdue.get(r["label"], 0),
                     "%.2f" % h["askedValue"] if h else "", "%.2f" % h["heldValue"] if h else "",
                     ("waiting" if h["waiting"] else "answered") if h else "not asked"])
    return _csv(["Supplier", "Deliveries", "By the promised day", "%", "By the date on our order", "%", "Trucks overdue now", "Asked to hold back",
                 "Holds back", "Answer"], rows)


def kpis(house):
    """The SCO Business KPIs behind the dashboard, with their thresholds and the cube they read."""
    rows = []
    for k in house["kpis"]:
        spec = k.get("deepseeKpiSpec", {})
        rows.append([k["name"], k["label"], k.get("value", ""), k.get("part", ""), k.get("whole", ""), k.get("watchingThreshold", ""),
                     k.get("warningThreshold", ""), "yes" if k.get("issueKpi") else "", spec.get("cube", ""), spec.get("kpiMeasure", ""),
                     " AND ".join(spec.get("kpiConditions", [])), k.get("description", "")])
    return _csv(["KPI", "Label", "Value", "Counted", "Out of", "Watch from", "Warn from", "Raises SCO issues", "Cube", "Measure", "Condition", "What it means"], rows)


# Tables for a BI tool, one row per thing, read from the SQL views in LastCall.BI. Power BI and Tableau can load them from
# these addresses with nothing installed, or read the same views over ODBC.
TABLES = {
    "shipments": ("LastCall_BI.Shipments", "Supplier, Shipment, Status, TO_CHAR(ShippedOn, 'YYYY-MM-DD'), TO_CHAR(PromisedDay, 'YYYY-MM-DD'), TO_CHAR(OrderDay, 'YYYY-MM-DD'), "
                  "TO_CHAR(ArrivedDay, 'YYYY-MM-DD'), AgainstPromise, AgainstOrder, Overdue, DaysLate, Units", "Supplier, PromisedDay, Shipment",
                  ["Supplier", "Shipment", "Status", "ShippedOn", "PromisedDay", "OrderDay", "ArrivedDay", "AgainstPromise", "AgainstOrder", "Overdue", "DaysLate", "Units"]),
    "lots": ("LastCall_BI.Lots", "LotNumber, Item, ItemName, Category, Units, Cost, TO_CHAR(Expires, 'YYYY-MM-DD'), DaysLeft, Age, Decision, Lot", "Expires, LotNumber",
             ["LotNumber", "Item", "ItemName", "Category", "Units", "Cost", "Expires", "DaysLeft", "Age", "Decision", "Lot"]),
    "store-orders": ("LastCall_BI.StoreOrders", "Store, StoreOrder, TO_CHAR(Placed, 'YYYY-MM-DD'), TO_CHAR(ShipBy, 'YYYY-MM-DD'), Status, State, OrderValue", "Store, Placed, StoreOrder",
                     ["Store", "StoreOrder", "Placed", "ShipBy", "Status", "State", "OrderValue"]),
}


def table(kind, rows):
    """A view as CSV. rows(sql) runs the query: the store's function, handed in so this file needs no IRIS to be read."""
    view, fields, order, head = TABLES[kind]
    return _csv(head, [["" if v is None else v for v in r] for r in rows("SELECT %s FROM %s ORDER BY %s" % (fields, view, order))])
