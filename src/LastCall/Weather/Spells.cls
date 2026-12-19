Include %occStatus

/// The rule for a damp spell, and the steps the weather process calls.
Class LastCall.Weather.Spells
{

Parameter KPI = "LastCallDampSpell";

ClassMethod HourOf(forecast As LastCall.Weather.Forecast, i As %Integer) As LastCall.Weather.Hour
{
    set h = ##class(LastCall.Weather.Hour).%New()
    set h.locationId = forecast.locationId, h.source = forecast.source, h.hour = forecast.hours.GetAt(i)
    set h.humidity = forecast.humidity.GetAt(i), h.temperature = forecast.temperature.GetAt(i)
    quit h
}

/// The reading we already have for this hour, or a new one.
ClassMethod ReadingFor(hour As LastCall.Weather.Hour) As SC.Data.HumidityReading
{
    set r = ##class(SC.Data.HumidityReading).uidIndexOpen(hour.locationId_"@"_hour.hour)
    quit $select($isobject(r): r, 1: ##class(SC.Data.HumidityReading).%New())
}

/// A spell is at least <spellHours> hours in a row at or above <dampFrom> percent. Returns how many there are.
/// Spells in the same window are replaced, because a newer forecast is a better one.
ClassMethod Find(forecast As LastCall.Weather.Forecast) As %Integer
{
    set n = forecast.hours.Count(), place = forecast.locationId, found = 0
    if n = 0 quit 0
    set from = ..Stamp(forecast.hours.GetAt(1)), keep = ""
    set (start, run, peak) = 0
    for i = 1:1:n + 1 {
        set damp = $select(i > n: 0, 1: forecast.humidity.GetAt(i) >= forecast.dampFrom)
        if damp {
            set:run=0 start = i, peak = 0
            set run = run + 1, peak = $select(forecast.humidity.GetAt(i) > peak: forecast.humidity.GetAt(i), 1: peak)
            continue
        }
        if run >= forecast.spellHours {
            set uid = "DAMP-"_place_"-"_forecast.hours.GetAt(start)
            set s = ##class(SC.Data.DampSpell).uidIndexOpen(uid)
            if '$isobject(s) set s = ##class(SC.Data.DampSpell).%New(), s.uid = uid
            set s.locationId = place, s.startsAt = ..Stamp(forecast.hours.GetAt(start)), s.endsAt = ..Stamp(forecast.hours.GetAt(start + run - 1))
            set s.hours = run, s.peakHumidity = peak
            $$$ThrowOnError(s.%Save())
            set found = found + 1, keep = keep_$listbuild(uid)
        }
        set run = 0
    }
    &sql(DELETE FROM SC_Data.DampSpell WHERE locationId = :place AND startsAt >= :from AND uid NOT %INLIST :keep)
    quit found
}

ClassMethod Stamp(hour As %String) As %String
{
    quit $translate(hour, "T", " ")_":00"
}

/// Refresh the two humidity cubes, run SCO's own "KPI to issues" step, and put the facts in the issue text.
ClassMethod RaiseIssues() As %Status
{
    set sc = ##class(LastCall.Setup).BuildCubes("LastCallHumidity,LastCallDamp")
    if $$$ISERR(sc) quit sc
    set sc = ##class(LastCall.Setup).KpiToIssues(..#KPI)
    if $$$ISERR(sc) quit sc
    set kpi = ..#KPI
    &sql(DECLARE fresh CURSOR FOR
         SELECT i.ID, s.startsAt, s.hours, s.peakHumidity INTO :id, :starts, :hours, :peak
         FROM SC_Data.Issue i JOIN SC_Data.DampSpell s ON s.uid = i.impactedObjectId
         WHERE i.triggerObjectId = :kpi AND i.status = 'open')
    &sql(OPEN fresh)
    for {
        &sql(FETCH fresh)
        quit:SQLCODE
        set issue = ##class(SC.Data.Issue).%OpenId(id)
        set issue.description = "Damp air at the warehouse from "_##class(LastCall.Util).Nice(starts)_" "_$extract($piece(starts, " ", 2), 1, 5)_": "_hours_" hours, peak "_peak_"%"
        set issue.issueCategory = "Humidity"
        set sc = issue.%Save()
        quit:$$$ISERR(sc)
    }
    &sql(CLOSE fresh)
    quit sc
}

}
