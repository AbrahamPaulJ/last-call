Include %occStatus

/// Small shared rules: what day it is, how old a lot is, what counts as late.
/// Cubes, the REST API, the planner and the SQL views in LastCall.BI all call these, so a rule lives in one place.
Class LastCall.Util
{

/// The snapshot day. The organisers confirmed that Dec 11 2026 is "today" for this data.
Parameter SNAPSHOT = "2026-12-11";

/// Days a lot must still have on the day it ships to a store. A lot with exactly this many days left still ships.
Parameter STOREDAYS = 21;

/// A lot is "next in line" when it crosses the store limit within this many days.
Parameter WATCHDAYS = 7;

/// Today as YYYY-MM-DD: the snapshot day unless Sam picked another day.
ClassMethod Today() As %String
{
    quit $get(^LastCall("today"), ..#SNAPSHOT)
}

/// Move "today" and rebuild what depends on it.
ClassMethod SetToday(day As %String) As %Status
{
    set h = $zdateh(day, 3, , , , , , , -1), first = $zdateh(..#SNAPSHOT, 3)
    if (h < first) || (h > (first + 21)) throw ##class(%Exception.General).%New("LastCall", 400, , "Pick a day from 2026-12-11 to 2027-01-01. The snapshot says nothing about other days.")
    set ^LastCall("today") = day
    quit ##class(LastCall.Setup).DayChanged()
}

/// "Mon Dec 14", for texts people read.
ClassMethod Nice(when As %String) As %String
{
    set d = $zdateh($piece(when, " "), 3)
    quit $extract($zdate(d, 12), 1, 3)_" "_$piece($zdate(d, 6), " ", 1, 2)
}

/// Whole days from today until a date. Negative when it has passed, "" when there is no date.
ClassMethod DaysLeft(when As %String) As %Integer [ SqlName = DaysLeft, SqlProc ]
{
    if when = "" quit ""
    quit $zdateh($piece(when, " "), 3) - $zdateh(..Today(), 3)
}

/// Can stores still take it? Empty, Expired, TooOld, NextInLine or Good.
ClassMethod Age(quantity As %Numeric, expires As %String) As %String [ SqlName = Age, SqlProc ]
{
    if quantity <= 0 quit "Empty"
    set left = ..DaysLeft(expires)
    if left = "" quit "Good"
    if left < 0 quit "Expired"
    if left < ..#STOREDAYS quit "TooOld"
    if left < (..#STOREDAYS + ..#WATCHDAYS) quit "NextInLine"
    quit "Good"
}

/// Does Sam still have to say what happens to this lot? NeedsDecision, Decided or NotNeeded.
ClassMethod DecisionState(lotUid As %String, quantity As %Numeric, expires As %String) As %String [ SqlName = DecisionState, SqlProc ]
{
    set age = ..Age(quantity, expires)
    if (age '= "Expired") && (age '= "TooOld") quit "NotNeeded"
    quit $select(##class(SC.Data.LotDecision).Placed(lotUid) >= quantity: "Decided", 1: "NeedsDecision")
}

/// Was a date met? OnTime when done on or before the promised day, Late after it, NotDelivered when still on the road.
ClassMethod Met(promised As %String, done As %String) As %String [ SqlName = Met, SqlProc ]
{
    if done = "" quit "NotDelivered"
    if promised = "" quit "NoDate"
    quit $select($piece(done, " ") ] $piece(promised, " "): "Late", 1: "OnTime")
}

/// Days past the promised day: 0 when it came in time, and for a truck still on the road the days it is overdue today.
ClassMethod DaysLate(promised As %String, done As %String) As %Integer [ SqlName = DaysLate, SqlProc ]
{
    if promised = "" quit ""
    set late = $select(done = "": -..DaysLeft(promised), 1: $zdateh($piece(done, " "), 3) - $zdateh($piece(promised, " "), 3))
    quit $select(late > 0: late, 1: 0)
}

/// The delivery day we asked for on the purchase order behind a supply shipment (each shipment serves one order).
ClassMethod RequestedOnOrder(shipmentUid As %String) As %String [ SqlName = RequestedOnOrder, SqlProc ]
{
    set when = ""
    &sql(SELECT TOP 1 po.requestedDeliveryDate INTO :when
         FROM SC_Data.SupplyShipmentLine line JOIN SC_Data.PurchaseOrder po ON po.uid = line.purchaseOrderId
         WHERE line.supplyShipmentId = :shipmentUid)
    quit when
}

/// A shipment on the road whose promised day has passed.
ClassMethod Overdue(promised As %String, done As %String) As %String
{
    quit $select((done = "") && (promised '= "") && (..DaysLeft(promised) < 0): "Overdue", 1: "No")
}

/// A store order is late when it has not fully shipped and the ship day we committed to has passed.
ClassMethod OrderState(status As %String, committedShip As %String) As %String [ SqlName = OrderState, SqlProc ]
{
    if (status '= "Open") && (status '= "PartialShip") quit "Shipped"
    quit $select((committedShip '= "") && (..DaysLeft(committedShip) < 0): "Late", 1: "Open")
}

}
