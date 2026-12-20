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
    if (##class(SC.Data.LotDecision).Placed(one.lot) + one.units) > lot.quantity throw ##class(%Exception.General).%New("LastCall", 409, , "This lot already has a decision.")

    set d = ##class(SC.Data.LotDecision).%New()
    set d.uid = "LC-"_$translate($system.Util.CreateGUID(), "{}")
    set d.lotId = one.lot, d.productId = one.item, d.split = one.split, d.summary = one.summary
    set d.quantity = one.units, d.expectedCash = one.cash, d.asRecommended = one.asRecommended
    set d.actBy = $zdateh(one.actBy, 3), d.decidedOn = $zdateh(##class(LastCall.Util).Today(), 3), d.decidedBy = who
    set d.previousStatus = ..StatusBefore(lot)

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
            if '$isobject(d) || '..InForce(d) throw ##class(%Exception.General).%New("LastCall", 404, , "There is no such decision to undo.")
            set d.status = "undone"
            $$$ThrowOnError(d.%Save())
            &sql(UPDATE SC_Data.DoorAnswer SET status = 'withdrawn' WHERE decisionId = :uid)
            do done.%Push({"decision": (uid), "lot": (d.lotId), "lotRow": (..Reopen(d)), "issue": (d.issueId)})
        }
        tcommit
    } catch ex {
        while $tlevel > level { trollback 1 }
        throw ex
    }
    do ..Refresh(done)
    quit done
}

/// The lot of a decision waits for Sam again: its old status when nothing of it has a place, and the same SCO issue opens. Returns the row of the lot.
ClassMethod Reopen(d As SC.Data.LotDecision) As %Integer [ Private ]
{
    set lot = ##class(SC.Data.ProductInventory).uidIndexOpen(d.lotId, 4)
    if '$isobject(lot) throw ##class(%Exception.General).%New("LastCall", 409, , "Someone else is working on this lot.")
    if ##class(SC.Data.LotDecision).Placed(d.lotId) = 0 {
        set lot.status = d.previousStatus
        $$$ThrowOnError(lot.%Save())
    }
    if d.issueId '= "" {
        set issue = ##class(SC.Data.Issue).uidIndexOpen(d.issueId, 4)
        if $isobject(issue) {
            set issue.status = issue.#STATUSOPEN
            set (issue.closeTime, issue.resolutionType, issue.resolutionNote, issue.resolutionUser) = ""
            $$$ThrowOnError(issue.%Save())
        }
    }
    quit lot.%Id()
}

ClassMethod InForce(d As SC.Data.LotDecision) As %Boolean [ Private ]
{
    quit (d.status = "approved") || (d.status = "gone")
}

/// The status a lot had before we touched it, also when an earlier decision already holds a part of it.
ClassMethod StatusBefore(lot As SC.Data.ProductInventory) As %String [ Private ]
{
    if $extract(lot.status, 1, 9) '= "Last Call" quit lot.status
    set before = "", uid = lot.uid
    &sql(SELECT TOP 1 previousStatus INTO :before FROM SC_Data.LotDecision WHERE lotId = :uid AND status IN ('approved', 'gone') ORDER BY ID)
    quit before
}

/// The page of the grocer or the food bank has an address nobody can guess. It changes at every start over.
ClassMethod DoorKey(channel As %String) As %String
{
    set key = $get(^LastCall("door", channel))
    if key = "" {
        set key = $translate($system.Encryption.Base64Encode($system.Encryption.GenCryptRand(15)), "+/=", "-_"), ^LastCall("door", channel) = key, ^LastCall("doorKey", key) = channel
    }
    quit key
}

ClassMethod DoorOf(key As %String) As %String
{
    set channel = $select(key = "": "", 1: $get(^LastCall("doorKey", key)))
    if channel = "" throw ##class(%Exception.General).%New("LastCall", 404, , "This link is no longer valid. Ask CrunchCo for a new one.")
    quit channel
}

/// They answered: {"answers":[{"decision":uid,"line":0,"asked":1000,"units":400}]}. What they take is agreed. What they leave goes back to Sam and
/// the same SCO issue opens again, so the planner can look for the next door. All or nothing.
ClassMethod Answer(key As %String, answers As %DynamicArray) As %DynamicObject
{
    set channel = ..DoorOf(key), request = {"channel": (channel), "answers": (answers)}
    set plan = ##class(LastCall.Planner).Call("answer", request.%ToJSON())
    set today = $zdateh(##class(LastCall.Util).Today(), 3), changed = [], level = $tlevel
    set news = {"channel": (channel), "asked": 0, "accepted": 0, "returned": 0, "lots": 0}
    try {
        tstart
        set it = plan.%GetIterator()
        while it.%GetNext(.i, .one) {
            set d = ##class(SC.Data.LotDecision).uidIndexOpen(one.decision, 4)
            if '$isobject(d) || (d.status '= "approved") || (d.split '= one.was) throw ##class(%Exception.General).%New("LastCall", 409, , "This list has just changed. Load the page again.")
            set each = one.answers.%GetIterator()
            while each.%GetNext(.k, .said) {
                set a = ##class(SC.Data.DoorAnswer).%New()
                set a.uid = "LA-"_$translate($system.Util.CreateGUID(), "{}"), a.channel = channel, a.decisionId = d.uid, a.lotId = d.lotId, a.productId = d.productId
                set a.asked = said.asked, a.accepted = said.units, a.askFirst = said.askFirst, a.answeredOn = today
                $$$ThrowOnError(a.%Save())
                set news.asked = news.asked + said.asked, news.accepted = news.accepted + said.units
            }
            if one.units = 0 { set d.status = "refused" }
            else { set d.split = one.split, d.summary = one.summary, d.quantity = one.units, d.expectedCash = one.cash, d.actBy = $zdateh(one.actBy, 3) }
            $$$ThrowOnError(d.%Save())
            if one.returned > 0 {
                set news.returned = news.returned + one.returned, news.lots = news.lots + 1
                do changed.%Push({"lotRow": (..Reopen(d))})
            }
        }
        do ..Tell(news)
        tcommit
    } catch ex {
        while $tlevel > level { trollback 1 }
        throw ex
    }
    do ..Refresh(changed)
    if changed.%Size() job ##class(LastCall.Setup).Reanalyse()::5
    quit news
}

/// Leave a note for Sam's page: somebody has answered.
ClassMethod Tell(news As %DynamicObject)
{
    set ^LastCall("news") = news.%ToJSON(), news.count = $increment(^LastCall("answers"))
}

ClassMethod AnswerCount() As %Integer
{
    quit +$get(^LastCall("answers"))
}

/// Cheap to ask every few seconds: has anybody answered since?
ClassMethod News() As %DynamicObject
{
    set news = $select($data(^LastCall("news")): {}.%FromJSON(^LastCall("news")), 1: {})
    set news.count = ..AnswerCount()
    quit news
}

/// Tick or untick "it has left the building".
ClassMethod Gone(uid As %String, gone As %Boolean) As %DynamicObject
{
    set d = ##class(SC.Data.LotDecision).uidIndexOpen(uid, 4)
    if '$isobject(d) || '..InForce(d) throw ##class(%Exception.General).%New("LastCall", 404, , "There is no such decision.")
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
