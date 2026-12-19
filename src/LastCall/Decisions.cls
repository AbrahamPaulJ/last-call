Include %occStatus

/// Writes Sam's decisions into SCO: one LotDecision record, the status of the lot, and the issue. All or nothing.
Class LastCall.Decisions
{

Parameter KPI = "LastCallLotsToDecide";

/// request: {"lots":["uid",...]} takes the recommended split, {"lot":"uid","split":{"outlet":500,...}} is Sam's own.
ClassMethod Approve(request As %DynamicObject) As %DynamicArray
{
    set plan = ##class(LastCall.Planner).Call("decide", request.%ToJSON())
    set who = ..Who(), done = [], level = $tlevel
    try {
        tstart
        set it = plan.%GetIterator()
        while it.%GetNext(.i, .one) { do done.%Push(..Write(one, who)) }
        tcommit
    } catch ex {
        while $tlevel > level { trollback 1 }
        throw ex
    }
    do ..Refresh(done)
    quit done
}

ClassMethod Write(one As %DynamicObject, who As %String) As %DynamicObject [ Private ]
{
    set lot = ##class(SC.Data.ProductInventory).uidIndexOpen(one.lot, 4)
    if '$isobject(lot) throw ##class(%Exception.General).%New("LastCall", 409, , "Someone else is working on this lot.")
    if ##class(SC.Data.LotDecision).Current(one.lot) '= "" throw ##class(%Exception.General).%New("LastCall", 409, , "This lot already has a decision.")

    set d = ##class(SC.Data.LotDecision).%New()
    set d.uid = "LC-"_$translate($system.Util.CreateGUID(), "{}")
    set d.lotId = one.lot, d.productId = one.item, d.split = one.split, d.summary = one.summary
    set d.quantity = one.units, d.expectedCash = one.cash, d.asRecommended = one.asRecommended
    set d.actBy = $zdateh(one.actBy, 3), d.decidedOn = $zdateh(##class(LastCall.Util).Today(), 3), d.decidedBy = who
    set d.previousStatus = lot.status

    set issue = ..IssueOf(one.lot)
    if $isobject(issue) {
        set d.issueId = issue.uid
        if issue.status '= issue.#STATUSCLOSED {
            // SCO's own close: sets the status, the time and the resolution type
            $$$ThrowOnError(##class(SC.Core.API.KPI.IssueApiImpl).closeIssueWithComment(issue, $extract(one.summary, 1, 512)))
            set issue.resolutionUser = who, issue.closeTime = $zdatetime($ztimestamp, 3, 1)  // SCO 1.7.3 leaves both empty
            $$$ThrowOnError(issue.%Save())
        }
    }
    set lot.status = "Last Call: "_one.main
    $$$ThrowOnError(lot.%Save())
    $$$ThrowOnError(d.%Save())
    quit {"decision": (d.uid), "lot": (one.lot), "lotRow": (lot.%Id()), "summary": (one.summary), "cash": (one.cash), "issue": (d.issueId), "lotStatus": (lot.status)}
}

/// Take decisions back: the lot gets its old status, the same SCO issue opens again, the record stays as "undone".
ClassMethod Undo(uids As %DynamicArray) As %DynamicArray
{
    set done = [], level = $tlevel
    try {
        tstart
        set it = uids.%GetIterator()
        while it.%GetNext(.i, .uid) {
            set d = ##class(SC.Data.LotDecision).uidIndexOpen(uid, 4)
            if '$isobject(d) || (d.status = "undone") throw ##class(%Exception.General).%New("LastCall", 404, , "There is no such decision to undo.")
            set lot = ##class(SC.Data.ProductInventory).uidIndexOpen(d.lotId, 4)
            set lot.status = d.previousStatus
            $$$ThrowOnError(lot.%Save())
            set d.status = "undone"
            $$$ThrowOnError(d.%Save())
            if d.issueId '= "" {
                set issue = ##class(SC.Data.Issue).uidIndexOpen(d.issueId, 4)
                if $isobject(issue) {
                    set issue.status = issue.#STATUSOPEN
                    set (issue.closeTime, issue.resolutionType, issue.resolutionNote, issue.resolutionUser) = ""
                    $$$ThrowOnError(issue.%Save())
                }
            }
            do done.%Push({"decision": (uid), "lot": (d.lotId), "lotRow": (lot.%Id()), "issue": (d.issueId)})
        }
        tcommit
    } catch ex {
        while $tlevel > level { trollback 1 }
        throw ex
    }
    do ..Refresh(done)
    quit done
}

/// Tick or untick "it has left the building".
ClassMethod Gone(uid As %String, gone As %Boolean) As %DynamicObject
{
    set d = ##class(SC.Data.LotDecision).uidIndexOpen(uid, 4)
    if '$isobject(d) || (d.status = "undone") throw ##class(%Exception.General).%New("LastCall", 404, , "There is no such decision.")
    set d.status = $select(gone: "gone", 1: "approved")
    $$$ThrowOnError(d.%Save())
    quit {"decision": (uid), "status": (d.status)}
}

/// The newest SCO issue our KPI raised for a lot.
ClassMethod IssueOf(lotUid As %String) As SC.Data.Issue
{
    set id = "", kpi = ..#KPI
    &sql(SELECT TOP 1 ID INTO :id FROM SC_Data.Issue WHERE impactedObjectId = :lotUid AND triggerObjectId = :kpi ORDER BY ID DESC)
    quit:id="" ""
    quit ##class(SC.Data.Issue).%OpenId(id, 4)
}

/// Keep the analytics in step: only the facts of the lots that changed, not the whole cube.
ClassMethod Refresh(done As %DynamicArray) [ Private ]
{
    set it = done.%GetIterator()
    while it.%GetNext(.i, .one) { do ##class(%DeepSee.Utils).%ProcessFact("LastCallLots", one.lotRow) }
    do ##class(%DeepSee.Utils).%Reset("LastCallLots")  // forget cached answers, or a KPI read in the same second is stale
}

ClassMethod Who() As %String
{
    quit $select((($username = "UnknownUser") || ($username = "")): "sam", 1: $username)
}

}
