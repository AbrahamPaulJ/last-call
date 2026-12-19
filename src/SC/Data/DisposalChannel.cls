/// A way for a lot to leave the warehouse when stores can no longer take it. Custom SCO object.
/// The CrunchCo files say nothing about discount prices or outlets, so every number here is an assumption that Sam can change.
Class SC.Data.DisposalChannel Extends SC.Core.Data.CustomObjectBase
{

Property uid As %String(MAXLEN = 32);

Property name As %String(MAXLEN = 64);

Property sortOrder As %Integer;

/// share of our unit cost that we get back, in percent (for a basket: share of its list price)
Property payPercent As %Numeric(MINVAL = 0, MAXVAL = 200, SCALE = 1);

/// what it costs us to get rid of one unit this way, in dollars (for a basket: wrap and packing)
Property costEach As %Numeric(MINVAL = 0, SCALE = 2);

/// days a lot must still have left when it goes this way; empty means no limit. Weekends and holidays move the day forward
Property minDaysLeft As %Integer(MINVAL = 0, MAXVAL = 20);

/// units of any one item this channel takes in a week (Monday to Sunday); empty means no limit
Property weeklyLimit As %Integer(MINVAL = 0);

/// off: the planner and the page leave this way out
Property active As %Boolean [ InitialExpression = 1 ];

/// working days between Sam's call and the pickup
Property bookDays As %Integer(MINVAL = 0, MAXVAL = 5) [ InitialExpression = 0 ];

/// fewer units of one lot than this are not worth a trip
Property minUnits As %Integer(MINVAL = 0) [ InitialExpression = 0 ];

Property note As %String(MAXLEN = 300);

/// Put the starting assumptions back.
ClassMethod Reset() As %Status
{
    do ..%DeleteExtent()
    set sc = $$$OK
    // uid, name, order, pays %, costs $, days left, weekly limit, on, book ahead, least units, note
    for row = $listbuild("outlet", "Local discount grocer", 1, 20, 0, 7, 1000, 1, 0, 100, "A guess. Nobody publishes a solid figure: expect 10 to 30% of cost, depending on the buyer. Under 100 units of a lot is not worth a trip."),
              $listbuild("staff", "Staff shop", 2, 50, 0, 1, 100, 0, 0, 0, "Off at the start. Sold to our own people at half of cost."),
              $listbuild("basket", "Short-life basket", 3, 50, 4, 7, 100, 0, 0, 0, "Off at the start: it is packing work in the busiest week. Packed only from stock nobody pays for, sold at half the list price. $4 is a new wrap set ($3) and a dollar of packing."),
              $listbuild("foodbank", "Food bank", 4, 0, 0, 1, "", 1, 1, 0, "Free pickup on a working day before the date on the pack, booked one working day ahead. No tax benefit counted."),
              $listbuild("bin", "Bin", 5, 0, 0.1, "", "", 1, 0, 0, "Waste pickup, paid per unit. The food bank is asked first."),
              $listbuild("recheck", "Check the date", 6, 0, 0, "", "", 1, 0, 0, "Boxes and wrap do not go stale. Look before you throw.") {
        set c = ..%New()
        set c.uid = $list(row, 1), c.name = $list(row, 2), c.sortOrder = $list(row, 3), c.payPercent = $list(row, 4)
        set c.costEach = $list(row, 5), c.minDaysLeft = $list(row, 6), c.weeklyLimit = $list(row, 7), c.active = $list(row, 8)
        set c.bookDays = $list(row, 9), c.minUnits = $list(row, 10), c.note = $list(row, 11)
        set one = c.%Save()
        if $$$ISERR(one) set sc = $$$ADDSC(sc, one)
    }
    quit sc
}

}
