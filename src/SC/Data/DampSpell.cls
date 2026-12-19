/// Hours in a row of damp air at a warehouse. One spell gives one SCO issue, however many hours it lasts.
Class SC.Data.DampSpell Extends SC.Core.Data.CustomObjectBase
{

Property uid As %String(MAXLEN = 300);

Property locationId As %String(MAXLEN = 256) [ Required ];

Property startsAt As %DateTime;

Property endsAt As %DateTime;

Property hours As %Integer;

Property peakHumidity As %Numeric;

/// Ahead, Now or Over, seen from a given day
ClassMethod State(startsAt As %String, endsAt As %String) As %String
{
    set today = ##class(LastCall.Util).Today()
    if ($zdateh($piece(endsAt, " "), 3) >= $zdateh(today, 3)) quit $select($piece(startsAt, " ") ] today: "Ahead", 1: "Now")
    quit "Over"
}

}
