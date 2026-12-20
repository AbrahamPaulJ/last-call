Include %occStatus

/// Goods on order that nothing needs: ask the suppliers to hold them back. SCO's purchase orders change only after a supplier has said yes.
Class LastCall.Holds
{

Parameter TRIGGER = "LastCallHold";

/// One question per purchase order line, one SCO issue per supplier. Nothing in the purchase orders changes yet.
ClassMethod Ask() As %DynamicObject
{
    set lines = ##class(LastCall.Planner).Call("holds_to_ask"), level = $tlevel, out = {"lines": (lines.%Size()), "units": 0, "suppliers": 0}
    try {
        tstart
        set it = lines.%GetIterator()
        while it.%GetNext(.i, .one) {
            set who = one.supplier
            if '$data(issue(who)) {
                set new = ##class(SC.Data.Issue).%New()
                set new.uid = "LH-"_$translate($system.Util.CreateGUID(), "{}"), new.description = $extract("Ask "_one.supplierName_" to hold back what we do not need", 1, 128)
                set new.status = new.#STATUSOPEN, new.severity = 3, new.triggerObjectId = ..#TRIGGER, new.impactedObjectType = "Supplier", new.impactedObjectId = who
                $$$ThrowOnError(new.%Save())
                set issue(who) = new.uid, out.suppliers = out.suppliers + 1
            }
            set h = ##class(SC.Data.OrderHold).%New()
            set h.uid = "LO-"_$translate($system.Util.CreateGUID(), "{}"), h.lineId = one.lineId, h.orderId = one.order, h.supplierId = who, h.productId = one.item
            set h.asked = one.units, h.issueId = issue(who), h.askedOn = $zdateh(##class(LastCall.Util).Today(), 3)
            $$$ThrowOnError(h.%Save())
            set out.units = out.units + one.units
        }
        tcommit
    } catch ex {
        while $tlevel > level { trollback 1 }
        throw ex
    }
    quit out
}

/// A supplier answered: [{"decision":hold uid,"asked":320,"units":320}]. What they hold back leaves the purchase order line.
ClassMethod Answer(supplier As %String, answers As %DynamicArray) As %DynamicObject
{
    set request = {"supplier": (supplier), "answers": (answers)}
    set checked = ##class(LastCall.Planner).Call("hold_answer", request.%ToJSON()), level = $tlevel
    set news = {"channel": ("supplier:"_supplier), "asked": 0, "accepted": 0, "returned": 0, "lots": 0}
    try {
        tstart
        set it = checked.%GetIterator()
        while it.%GetNext(.i, .one) {
            set h = ##class(SC.Data.OrderHold).uidIndexOpen(one.hold, 4)
            if '$isobject(h) || (h.status '= "asked") throw ##class(%Exception.General).%New("LastCall", 409, , "This list has just changed. Load the page again.")
            if one.units > 0 { do ..Reduce(h, one.units) }
            set h.accepted = one.units, h.status = "answered"
            $$$ThrowOnError(h.%Save())
            set issue(h.issueId) = ""
            set news.asked = news.asked + h.asked, news.accepted = news.accepted + one.units
        }
        set id = ""
        for {
            set id = $order(issue(id))
            quit:id=""
            do ..CloseWhenAnswered(id)
        }
        do ##class(LastCall.Decisions).Tell(news)
        tcommit
    } catch ex {
        while $tlevel > level { trollback 1 }
        throw ex
    }
    quit news
}

/// The issue of a supplier closes when no line of it waits any more.
ClassMethod CloseWhenAnswered(uid As %String) [ Private ]
{
    &sql(SELECT COUNT(*) INTO :open FROM SC_Data.OrderHold WHERE issueId = :uid AND status = 'asked')
    quit:open
    &sql(SELECT SUM(accepted) INTO :units FROM SC_Data.OrderHold WHERE issueId = :uid)
    do ..Close(uid, "The supplier holds back "_$fnumber(+units, ",")_" units.", "supplier")
}

ClassMethod Close(uid As %String, note As %String, who As %String) [ Private ]
{
    set issue = ##class(SC.Data.Issue).uidIndexOpen(uid, 4)
    if '$isobject(issue) || (issue.status = issue.#STATUSCLOSED) quit
    $$$ThrowOnError(##class(SC.Core.API.KPI.IssueApiImpl).closeIssueWithComment(issue, note))
    set issue.resolutionUser = who, issue.closeTime = $zdatetime($ztimestamp, 3, 1)
    $$$ThrowOnError(issue.%Save())
}

/// Take units off a purchase order line and its order, and remember what was there.
ClassMethod Reduce(h As SC.Data.OrderHold, units As %Integer) [ Private ]
{
    set line = ##class(SC.Data.PurchaseOrderLine).uidIndexOpen(h.lineId, 4)
    if '$isobject(line) throw ##class(%Exception.General).%New("LastCall", 409, , "Someone else is working on this order.")
    set h.previousQuantity = line.quantity, h.previousValue = line.value, h.previousStatus = line.status
    set less = +$justify(line.value * units / line.quantity, 0, 2)
    set line.quantity = line.quantity - units, line.value = line.value - less
    if line.quantity = 0 set line.status = "Cancelled"
    $$$ThrowOnError(line.%Save())
    do ..ChangeOrder(h.orderId, -less)
}

ClassMethod ChangeOrder(uid As %String, value As %Numeric) [ Private ]
{
    set order = ##class(SC.Data.PurchaseOrder).uidIndexOpen(uid, 4)
    if '$isobject(order) throw ##class(%Exception.General).%New("LastCall", 409, , "Someone else is working on this order.")
    set order.orderValue = order.orderValue + value
    $$$ThrowOnError(order.%Save())
}

/// Everything back: the purchase orders as they were, and no question open. Also part of "Start over".
ClassMethod Undo() As %DynamicObject
{
    set level = $tlevel, count = 0
    try {
        tstart
        set rs = ##class(%SQL.Statement).%ExecDirect(, "SELECT ID FROM SC_Data.OrderHold WHERE status IN ('asked', 'answered') ORDER BY ID DESC")
        while rs.%Next() {
            set h = ##class(SC.Data.OrderHold).%OpenId(rs.%GetData(1), 4)
            if h.accepted > 0 {
                set line = ##class(SC.Data.PurchaseOrderLine).uidIndexOpen(h.lineId, 4)
                set more = h.previousValue - line.value
                set line.quantity = h.previousQuantity, line.value = h.previousValue, line.status = h.previousStatus
                $$$ThrowOnError(line.%Save())
                do ..ChangeOrder(h.orderId, more)
            }
            set h.status = "undone", count = count + 1
            $$$ThrowOnError(h.%Save())
            if h.issueId '= "" do ..Close(h.issueId, "Taken back by Sam.", "sam")
        }
        tcommit
    } catch ex {
        while $tlevel > level { trollback 1 }
        throw ex
    }
    quit {"undone": (count)}
}

}
