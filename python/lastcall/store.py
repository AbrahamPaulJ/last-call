"""Reads from SCO with Embedded Python SQL. Nothing here writes."""
import iris


def rows(sql, *args):
    """Result rows as lists. SQL NULL arrives as an empty string and becomes None."""
    return [[None if value == "" else value for value in row] for row in iris.sql.exec(sql, *args)]


def today():
    return iris.cls("LastCall.Util").Today()


def lots():
    """Every lot that holds something, with the product name and unit cost."""
    fields = "lot lotNumber item name category units expires unitCost status".split()
    return [dict(zip(fields, r), units=int(float(r[5])), unitCost=float(r[7])) for r in rows(
        """SELECT i.uid, i.lotNumber, i.productId, p.name, p.productCategory, i.quantity, i.expirationDate, p.standardCost, i.status
           FROM SC_Data.ProductInventory i JOIN SC_Data.Product p ON p.uid = i.productId WHERE i.quantity > 0""")]


def channels():
    fields = "uid name payPercent costEach minDaysLeft weeklyLimit note active bookDays minUnits".split()
    out = []
    for r in rows("""SELECT uid, name, payPercent, costEach, minDaysLeft, weeklyLimit, note, active, bookDays, minUnits
                     FROM SC_Data.DisposalChannel
                     ORDER BY sortOrder"""):
        c = dict(zip(fields, r))
        c["payPercent"], c["costEach"] = float(c["payPercent"] or 0), float(c["costEach"] or 0)
        for k in ("minDaysLeft", "weeklyLimit"):
            c[k] = None if c[k] is None else int(c[k])
        c["active"], c["bookDays"], c["minUnits"] = bool(int(c["active"] or 0)), int(c["bookDays"] or 0), int(c["minUnits"] or 0)
        out.append(c)
    return out


def decisions():
    """Decisions in force (approved or gone), newest first."""
    fields = "id lot item issue status split summary units cash asRecommended actBy decidedOn decidedBy".split()
    return [dict(zip(fields, r)) for r in rows(
        """SELECT uid, lotId, productId, issueId, status, split, summary, quantity, expectedCash, asRecommended,
                  TO_CHAR(actBy, 'YYYY-MM-DD'), TO_CHAR(decidedOn, 'YYYY-MM-DD'), decidedBy
           FROM SC_Data.LotDecision WHERE status IN ('approved', 'gone') ORDER BY ID DESC""")]


def answers():
    """What the grocer and the food bank said, as far as it still counts."""
    fields = "channel decision lot item asked accepted askFirst".split()
    return [dict(zip(fields, r), asked=int(r[4]), accepted=int(r[5]), askFirst=bool(int(r[6] or 0))) for r in rows(
        "SELECT channel, decisionId, lotId, productId, asked, accepted, askFirst FROM SC_Data.DoorAnswer WHERE status = 'counts' ORDER BY ID")]


def news():
    """How many times somebody has answered."""
    return iris.cls("LastCall.Decisions").AnswerCount()


def issues():
    """SCO issues that Last Call raised: lots to decide, damp spells and suppliers asked to hold orders back."""
    out = {"open": 0, "closed": 0}
    for status, count in rows("SELECT %EXACT(status), COUNT(*) FROM SC_Data.Issue WHERE triggerObjectId %STARTSWITH 'LastCall' GROUP BY status"):
        out["closed" if status == "closed" else "open"] += int(count)
    return out


def warehouse_today():
    """The dashboard numbers, as the REST API gives them."""
    import json
    return json.loads(iris.cls("LastCall.Warehouse").Today()._ToJSON())


def door_key(channel):
    return iris.cls("LastCall.Decisions").DoorKey(channel)


def bom():
    out = {}
    for product, item, n in rows("SELECT productId, itemId, quantity FROM SC_Data.BOM"):
        out.setdefault(product, {})[item] = int(float(n))
    return out


def recipes():
    """Baskets for a short-life sale: list price from the store orders, parts from the bill of materials. New wrap is used, so
    packaging is not a part here; its cost belongs to the packing cost of the channel."""
    price = {p: float(v) for p, v in rows("SELECT productId, SUM(value) / SUM(quantity) FROM SC_Data.SalesOrderLine GROUP BY productId")}
    out = {}
    for product, item, n in rows("""SELECT b.productId, b.itemId, b.quantity FROM SC_Data.BOM b JOIN SC_Data.Product p ON p.uid = b.itemId
                                    WHERE p.productCategory <> 'Packaging'"""):
        if product in price:
            out.setdefault(product, {"price": price[product], "parts": {}})["parts"][item] = int(float(n))
    return out


def open_order_lines():
    """Baskets still owed to stores."""
    fields = "order store shipBy product baskets".split()
    return [dict(zip(fields, r), shipBy=r[2][:10], baskets=int(float(r[4]))) for r in rows(
        """SELECT o.uid, c.name, o.requestedShipDate, l.productId, l.quantity - COALESCE(
                    (SELECT SUM(s.quantityShipped) FROM SC_Data.SalesShipmentLine s WHERE s.salesOrderLineId = l.uid), 0) AS owed
           FROM SC_Data.SalesOrderLine l JOIN SC_Data.SalesOrder o ON o.uid = l.salesOrderId
           JOIN SC_Data.Customer c ON c.uid = o.customerId
           WHERE o.orderStatus IN ('Open', 'PartialShip')""") if float(r[4] or 0) > 0]


def forecast():
    return [{"product": p, "start": s, "days": int(float(d)), "baskets": float(q)} for p, s, d, q in rows(
        "SELECT productId, startDate, timeFrameDays, quantity FROM SC_Data.DemandPlan")]


def in_transit():
    return {item: int(float(n)) for item, n in rows(
        """SELECT l.productId, SUM(l.quantityShipped) FROM SC_Data.SupplyShipmentLine l
           JOIN SC_Data.SupplyShipment s ON s.uid = l.supplyShipmentId WHERE s.actualTimeOfArrival IS NULL GROUP BY l.productId""")}


def trucks():
    """What is on the road, per item and shipment, in order of the day the supplier promised."""
    fields = "item supplier units promised shipment".split()
    return [dict(zip(fields, r), units=int(float(r[2])), promised=r[3][:10]) for r in rows(
        """SELECT %EXACT(l.productId), %EXACT(p.name), SUM(l.quantityShipped), s.committedTimeOfArrival, %EXACT(s.uid)
           FROM SC_Data.SupplyShipmentLine l JOIN SC_Data.SupplyShipment s ON s.uid = l.supplyShipmentId
           JOIN SC_Data.Supplier p ON p.uid = s.supplierId WHERE s.actualTimeOfArrival IS NULL
           GROUP BY s.uid, l.productId ORDER BY s.committedTimeOfArrival, s.uid""")]


def warehouse():
    """Name and address, for the texts Sam sends."""
    r = rows("SELECT TOP 1 name, street, city, stateProvince, postalCode FROM SC_Data.Location WHERE type = 'Warehouse'")[0]
    return "%s, %s, %s, %s %s" % tuple(r)


def on_order():
    """Units on open purchase orders that no supplier has shipped yet."""
    out = {}
    for item, n in rows(
            """SELECT l.productId, l.quantity - COALESCE(
                        (SELECT SUM(s.quantityShipped) FROM SC_Data.SupplyShipmentLine s WHERE s.purchaseOrderLineId = l.uid), 0)
               FROM SC_Data.PurchaseOrderLine l JOIN SC_Data.PurchaseOrder o ON o.uid = l.purchaseOrderId
               WHERE o.orderStatus IN ('Open', 'PartialShip')"""):
        out[item] = out.get(item, 0) + max(0, int(float(n)))
    return out


def order_lines():
    """Purchase order lines that are not fully shipped: the supplier, the units still to come, the price and the day we asked for."""
    fields = "lineId order supplier supplierName item units each due".split()
    return [dict(zip(fields, r), units=int(float(r[5])), each=float(r[6]), due=r[7][:10]) for r in rows(
        """SELECT l.uid, o.uid, o.supplierId, s.name, l.productId, l.quantity - COALESCE(
                    (SELECT SUM(x.quantityShipped) FROM SC_Data.SupplyShipmentLine x WHERE x.purchaseOrderLineId = l.uid), 0),
                  l.value / l.quantity, o.requestedDeliveryDate
           FROM SC_Data.PurchaseOrderLine l JOIN SC_Data.PurchaseOrder o ON o.uid = l.purchaseOrderId
           JOIN SC_Data.Supplier s ON s.uid = o.supplierId
           WHERE o.orderStatus IN ('Open', 'PartialShip') AND l.quantity > 0""") if float(r[5] or 0) > 0]


def holds():
    """What we asked suppliers to hold back and what they said."""
    fields = "hold lineId order supplier supplierName item asked accepted status value quantity due".split()
    out = []
    for r in rows("""SELECT h.uid, h.lineId, h.orderId, h.supplierId, s.name, h.productId, h.asked, h.accepted, h.status,
                            COALESCE(h.previousValue, l.value), COALESCE(h.previousQuantity, l.quantity), o.requestedDeliveryDate
                     FROM SC_Data.OrderHold h JOIN SC_Data.PurchaseOrderLine l ON l.uid = h.lineId
                     JOIN SC_Data.PurchaseOrder o ON o.uid = h.orderId JOIN SC_Data.Supplier s ON s.uid = h.supplierId
                     WHERE h.status IN ('asked', 'answered') ORDER BY h.ID"""):
        h = dict(zip(fields, r))
        out.append(dict(h, asked=int(h["asked"]), accepted=int(h["accepted"] or 0), each=float(h["value"]) / float(h["quantity"]), due=h["due"][:10]))
    return out


def products():
    return {r[0]: r[1] for r in rows("SELECT uid, name FROM SC_Data.Product")}
