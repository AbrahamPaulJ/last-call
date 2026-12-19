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

/// days a lot must still have left when it goes this way; empty means no limit
Property minDaysLeft As %Integer(MINVAL = 0, MAXVAL = 20);

/// units of any one item this channel takes in a week (Monday to Sunday); empty means no limit
Property weeklyLimit As %Integer(MINVAL = 0);

Property note As %String(MAXLEN = 300);

/// Put the starting assumptions back.
ClassMethod Reset() As %Status
{
    do ..%DeleteExtent()
    set sc = $$$OK
    for row = $listbuild("outlet", "Outlet store", 1, 30, 0, 7, 1000, "A discount store buys it and needs a week to sell it."),
              $listbuild("staff", "Staff shop", 2, 50, 0, 1, 100, "Sold to our own people at half of cost."),
              $listbuild("basket", "Short-life basket", 3, 50, 4, 7, 100, "Packed only from stock nobody pays for, sold at half the list price. $4 is a new wrap set ($3) and a dollar of packing. The limit is baskets of one kind a week."),
              $listbuild("foodbank", "Food bank", 4, 0, 0, 2, "", "Free pickup. No tax benefit counted."),
              $listbuild("bin", "Bin", 5, 0, 0.1, "", "", "Waste pickup, paid per unit."),
              $listbuild("recheck", "Check the date", 6, 0, 0, "", "", "Boxes and wrap do not go stale. Check the printed date before throwing them away.") {
        set c = ..%New()
        set c.uid = $list(row, 1), c.name = $list(row, 2), c.sortOrder = $list(row, 3), c.payPercent = $list(row, 4)
        set c.costEach = $list(row, 5), c.minDaysLeft = $list(row, 6), c.weeklyLimit = $list(row, 7), c.note = $list(row, 8)
        set one = c.%Save()
        if $$$ISERR(one) set sc = $$$ADDSC(sc, one)
    }
    quit sc
}

}
