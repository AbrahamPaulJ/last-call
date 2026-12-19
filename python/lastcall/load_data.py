"""Load the CrunchCo snapshot (17 CSV files) into SCO's own objects (SC.Data.*).

Runs inside IRIS as Embedded Python. Every CSV column goes to the SCO field of the same meaning. Four fields that the
files do not have are derived here, from the files only:

  ProductInventory.lotNumber       first 8 characters of the lot id, in capitals (so people can read it out)
  ProductInventory.inventoryValue  quantity x unit cost
  Product.standardCost             unit cost = purchase order line value / quantity (each item has exactly one)
  ProductSupplier                  who sells us each item, from the purchase orders
"""
import csv
import os


def _rows(folder, name):
    with open(os.path.join(folder, name + ".csv"), encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def _time(text):
    text = (text or "").strip()
    return None if not text else text if len(text) > 10 else text + " 00:00:00"


def _num(text):
    return None if text in (None, "") else float(text)


def unit_costs(po_lines):
    """Item -> price per unit. Stops if an item ever has two prices, because then one number would be a guess."""
    seen = {}
    for line in po_lines:
        qty = float(line["Quantity"])
        if qty > 0:
            seen.setdefault(line["ProductId"], set()).add(round(float(line["Value"]) / qty, 4))
    many = {k: v for k, v in seen.items() if len(v) != 1}
    if many:
        raise ValueError("more than one unit price: %s" % many)
    return {k: next(iter(v)) for k, v in seen.items()}


def tables(folder):
    """Yield (SCO table, [field names], [row values]) in an order that respects references."""
    read = lambda name: _rows(folder, name)
    t, n = _time, _num

    po, po_lines = read("purchaseOrders"), read("purchaseOrderLines")
    cost = unit_costs(po_lines)

    yield "Location", "uid name type status street city stateProvince country postalCode coordinates latitude longitude", [
        (r["ID"], r["Name"], r["Type"], r["Status"], r["Street"], r["City"], r["State"], r["Country"], r["Zip"],
         r["Coordinates"], *[c.strip() for c in r["Coordinates"].split(",")]) for r in read("locations")]
    yield "Carrier", "uid name type status", [(r["ID"], r["Name"], r["Type"], r["Status"]) for r in read("carriers")]
    yield "Customer", "uid name type status primaryLocationId", [
        (r["ID"], r["Name"], r["Type"], r["Status"], r["PrimaryLocation"]) for r in read("customers")]
    yield "Supplier", "uid name type status primaryLocationId", [
        (r["ID"], r["Name"], r["Type"], r["Status"], r["PrimaryLocation"]) for r in read("suppliers")]
    yield "Product", "uid name type productBrand productCategory productFamily status defaultUom standardCost costCurrency", [
        (r["ID"], r["Name"], r["Type"], r["Brand"] or None, r["Category"], r["Family"], "Active", "Each",
         cost.get(r["ID"]), "USD") for r in read("products")]
    yield "BOM", "uid productId itemId parentItemId quantity unitOfMeasure isAlternate substituteFor", [
        (r["bomid"], r["ProductId"], r["ItemId"], r["Parent Item Id"] or None, n(r["Quantity"]), r["Unit of Measure"],
         int(r["Is Alternate"].upper() == "YES"), r["SubstituteFor"] or None) for r in read("BOM")]
    yield "DemandPlan", "uid productId locationId startDate timeFrameDays quantity quantityUom", [
        (r["ID"], r["Product"], r["Location"], t(r["StartDate"]), n(r["PeriodLength"]), n(r["Quantity"]), r["QuantityUOM"])
        for r in read("demandPlan")]
    yield "InventoryThreshold", "uid siteLocationId productId quantityUpperThreshold quantityLowerThreshold", [
        (r["id"], r["LocationId"], r["ProductId"], n(r["UpperThreshold"]), n(r["LowerThreshold"]))
        for r in read("inventoryThresholds")]
    yield ("ProductInventory",
           "uid siteLocationId productId lotNumber quantity quantityUom expirationDate inventoryValue valueCurrency quantityReserved", [
               (r["id"], r["LocationId"], r["ProductId"], r["id"][:8].upper(), n(r["Quantity"]), r["UoM"], t(r["ExpirationDate"]),
                round(float(r["Quantity"]) * cost[r["ProductId"]], 2), "USD", 0) for r in read("productInventory")])

    supplier = {r["ID"]: r["SupplierId"] for r in po}
    yield "ProductSupplier", "uid productId supplierId unitPrice currency", [
        ("%s-%s" % pair, pair[0], pair[1], cost[pair[0]], "USD")
        for pair in sorted({(l["ProductId"], supplier[l["OrderId"]]) for l in po_lines})]
    yield ("PurchaseOrder", "uid supplierId orderStatus orderPlacedDate shipToLocationId orderValue orderCurrency "
           "requestedShipDate requestedDeliveryDate", [
               (r["ID"], r["SupplierId"], r["Status"], t(r["PlacedDate"]), r["ShipTo"], n(r["OrderValue"]), r["ValueCurrency"],
                t(r["RequestShipDate"]), t(r["RequestedDeliveryDate"])) for r in po])
    yield "PurchaseOrderLine", "uid purchaseOrderId lineNumber productId quantity unitOfMeasure status value valueCurrency", [
        (r["ID"], r["OrderId"], r["lineNumber"], r["ProductId"], n(r["Quantity"]), r["UoM"], r["Status"], n(r["Value"]),
         r["Currency"]) for r in po_lines]
    yield ("SalesOrder", "uid customerId orderStatus orderPlacedDate shipToLocationId orderValue orderCurrency requestedShipDate "
           "requestedDeliveryDate committedShipDate committedDeliveryDate", [
               (r["ID"], r["CustomerId"], r["Status"], t(r["PlacedDate"]), r["ShipTo"], n(r["OrderValue"]), r["ValueCurrency"],
                t(r["RequestShipDate"]), t(r["RequestedDeliveryDate"]), t(r["CommittedShipDate"]), t(r["CommittedDeliveryDate"]))
               for r in read("salesOrders")])
    yield "SalesOrderLine", "uid salesOrderId lineNumber productId quantity unitOfMeasure status value valueCurrency", [
        (r["ID"], r["OrderId"], r["lineNumber"], r["ProductId"], n(r["Quantity"]), r["UoM"], r["Status"], n(r["Value"]),
         r["Currency"]) for r in read("salesOrderLines")]

    shipment = ("uid {0} status carrierId originLocationId destinationLocationId actualShipDate estimatedTimeOfArrival "
                "actualTimeOfArrival deliveredDateTime requestedTimeOfArrival committedTimeOfArrival transportMode latestCoordinate")

    def shipments(name, party):
        return [(r["ID"], r[party], r["Status"], r["CarrierID"], r["OriginId"], r["DestinationId"], t(r["ShipDate"]), t(r["ETA"]),
                 t(r["DeliveryDate"]), t(r["DeliveryDate"]), t(r["RequestedDeliveryDate"]), t(r["CommittedDeliveryDate"]),
                 r["TransportMode"] or None, r["LatestCoordinate"] or None) for r in read(name)]

    yield "SalesShipment", shipment.format("customerId"), shipments("salesShipments", "CustomerId")
    yield "SupplyShipment", shipment.format("supplierId"), shipments("supplyShipments", "SupplierId")
    yield ("SalesShipmentLine", "uid salesShipmentId lineNumber salesOrderLineId salesOrderId salesOrderLineNumber productId "
           "quantityShipped unitOfMeasure", [
               (r["ID"], r["ShipmentId"], r["lineNumber"], r["OrderLineId"], r["OrderId"], r["OrderLineNumber"], r["ProductId"],
                n(r["Quantity"]), r["UoM"]) for r in read("salesShipmentLines")])
    yield ("SupplyShipmentLine", "uid supplyShipmentId lineNumber purchaseOrderLineId purchaseOrderId purchaseOrderLineNumber "
           "productId quantityShipped unitOfMeasure", [
               (r["ID"], r["ShipmentId"], r["lineNumber"], r["OrderLineId"], r["OrderId"], r["OrderLineNumber"], r["ProductId"],
                n(r["Quantity"]), r["UoM"]) for r in read("supplyShipmentLines")])


def run(folder):
    """Empty the SCO tables this snapshot owns and fill them again. Returns {table: rows}."""
    import iris
    counts = {}
    batches = [(name, fields.split(), rows) for name, fields, rows in tables(folder)]
    for name, _, _ in reversed(batches):
        if next(iter(iris.sql.exec("SELECT COUNT(*) FROM SC_Data.%s" % name)))[0]:  # DELETE raises on an empty table
            iris.sql.exec("DELETE %%NOCHECK FROM SC_Data.%s" % name)
    for name, fields, rows in batches:
        # Empty values are left out of the INSERT, so SCO stores a real NULL. One prepared statement per pattern of fields.
        prepared = {}
        for row in rows:
            used = tuple(i for i, value in enumerate(row) if value is not None)
            if used not in prepared:
                prepared[used] = iris.sql.prepare("INSERT %%NOCHECK INTO SC_Data.%s (%s) VALUES (%s)" % (
                    name, ", ".join(fields[i] for i in used), ", ".join("?" * len(used))))
            try:
                prepared[used].execute(*[row[i] for i in used])
            except Exception as error:
                raise RuntimeError("%s row %s: %s" % (name, row[0], error)) from error
        counts[name] = len(rows)
    return counts
