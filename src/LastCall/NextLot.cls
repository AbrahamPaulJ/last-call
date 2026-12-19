/// Contest task 2: "which lot do I pick next?" Oldest good stock first, never a lot that is too old for stores.
Class LastCall.NextLot
{

/// A lot ships when it expires at least <days> days after today. Exactly <days> days left still ships.
ClassMethod Find(item As %String, days As %String = "", qty As %String = "") As %DynamicObject
{
    set:days="" days = ##class(LastCall.Util).#STOREDAYS
    if (days '? 1.4N) || (qty '? .9N) || (qty?1."0") quit {"httpStatus": "400 Bad Request", "error": "days and qty must be whole numbers, and qty at least 1"}
    set name = "", today = ##class(LastCall.Util).Today()
    &sql(SELECT name INTO :name FROM SC_Data.Product WHERE uid = :item)
    if SQLCODE quit {"httpStatus": "404 Not Found", "error": ("No item "_item), "hint": "Items are PART001 to PART016"}

    set out = {"item": (item), "name": (name), "today": (today), "rule": ("expires at least "_days_" days after today"), "lot": null, "skipped": []}
    set picks = [], still = +qty, shippable = 0
    &sql(DECLARE lots CURSOR FOR
         SELECT uid, lotNumber, quantity, expirationDate, status INTO :uid, :lotNumber, :units, :expires, :status
         FROM SC_Data.ProductInventory WHERE productId = :item AND quantity > 0 ORDER BY expirationDate, uid)
    &sql(OPEN lots)
    for {
        &sql(FETCH lots)
        quit:SQLCODE
        set left = ##class(LastCall.Util).DaysLeft(expires)
        set one = {"lot": (uid), "lotNumber": (lotNumber), "units": (+units), "expires": ($piece(expires, " ")), "daysLeft": (left)}
        if left < days {
            set one.why = $select(left < 0: "expired", 1: "expires too soon to ship")
            do out.skipped.%Push(one)
            continue
        }
        if $extract(status, 1, 9) = "Last Call" { set one.why = "already promised: "_status do out.skipped.%Push(one) continue }
        set shippable = shippable + units
        if '$isobject(out.lot) set out.lot = one
        if still > 0 { set take = $select(units < still: units, 1: still), still = still - take do picks.%Push({"lotNumber": (lotNumber), "take": (+take), "expires": ($piece(expires, " "))}) }
    }
    &sql(CLOSE lots)
    set out.shippableUnits = shippable
    if qty '= "" set out.pick = picks, out.shortBy = still
    if '$isobject(out.lot) set out.message = "No lot of this item can ship to a store today."
    quit out
}

}
