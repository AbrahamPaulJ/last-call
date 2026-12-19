Include Ensemble

/// Asks a weather source outside IRIS for the hourly humidity at the warehouse and hands the answer to the process.
/// The source is the free Open-Meteo API, no key needed. Docker Compose points WEATHER_URL at a small container that gives the
/// same answer from recorded values, so the app works without internet.
Class LastCall.Weather.Service Extends Ens.BusinessService
{

Parameter ADAPTER = "Ens.InboundAdapter";

/// Address of the weather source. The environment variable WEATHER_URL wins over this setting.
Property URL As %String(MAXLEN = 300) [ InitialExpression = "https://api.open-meteo.com/v1/forecast" ];

/// Business process that receives the forecast
Property Target As Ens.DataType.ConfigName [ InitialExpression = "Last Call Weather Process" ];

/// SCO location to watch
Property LocationId As %String(MAXLEN = 256) [ InitialExpression = "LOC-WARE-001" ];

/// An hour counts as damp from this humidity (%)
Property DampFrom As %Numeric [ InitialExpression = 85 ];

/// Damp hours in a row before Sam hears about it
Property SpellHours As %Integer [ InitialExpression = 12 ];

Parameter SETTINGS = "URL:Basic,Target:Basic:selector?context={Ens.ContextSearch/ProductionItems?targets=1&productionName=@productionId},LocationId:Basic,DampFrom:Basic,SpellHours:Basic";

Method OnProcessInput(pInput As %RegisteredObject, Output pOutput As %RegisteredObject) As %Status
{
    set sc = $$$OK
    try {
        if $system.Util.GetEnviron("WEATHER_URL") = "off" quit
        // Once an hour is enough, and at once when "today" in the app has moved.
        set mark = ##class(LastCall.Util).Today()_" "_($piece($horolog, ",", 2) \ 3600)
        if '$isobject(pInput), $get(^LastCall("weather")) = mark quit
        $$$ThrowOnError(..Fetch(.forecast))
        $$$ThrowOnError(..SendRequestSync(..Target, forecast, .pOutput))
        set ^LastCall("weather") = mark
    } catch ex {
        set sc = ex.AsStatus()
        $$$LOGWARNING("No weather this time: "_ex.DisplayString())
    }
    quit sc
}

Method Fetch(Output forecast As LastCall.Weather.Forecast) As %Status
{
    set place = ##class(SC.Data.Location).uidIndexOpen(..LocationId)
    if '$isobject(place) quit $$$ERROR($$$GeneralError, "No SCO location "_..LocationId)
    set today = $zdateh(##class(LastCall.Util).Today(), 3)

    set address = $system.Util.GetEnviron("WEATHER_URL")
    set:address="" address = ..URL
    do ##class(%Net.URLParser).Decompose(address, .url)
    set http = ##class(%Net.HttpRequest).%New()
    set http.Server = url("host"), http.Timeout = 15
    if url("scheme") = "https" set http.Https = 1, http.SSLConfiguration = "LastCall"
    if $get(url("port")) '= "" set http.Port = url("port")
    do http.SetParam("latitude", $zstrip(place.latitude, "<>W")), http.SetParam("longitude", $zstrip(place.longitude, "<>W"))
    do http.SetParam("hourly", "relative_humidity_2m,temperature_2m"), http.SetParam("timezone", "America/New_York")
    do http.SetParam("start_date", $zdate(today - 1, 3)), http.SetParam("end_date", $zdate(today + 6, 3))
    set sc = http.Get(url("path"))
    if $$$ISERR(sc) quit sc
    if http.HttpResponse.StatusCode '= 200 quit $$$ERROR($$$GeneralError, "Weather source answered "_http.HttpResponse.StatusCode)

    set answer = {}.%FromJSON(http.HttpResponse.Data), forecast = ##class(LastCall.Weather.Forecast).%New()
    set forecast.locationId = ..LocationId, forecast.source = address, forecast.dampFrom = ..DampFrom, forecast.spellHours = ..SpellHours
    for i = 0:1:answer.hourly.time.%Size() - 1 {
        if answer.hourly."relative_humidity_2m".%GetTypeOf(i) '= "number" continue
        do forecast.hours.Insert(answer.hourly.time.%Get(i))
        do forecast.humidity.Insert(answer.hourly."relative_humidity_2m".%Get(i))
        do forecast.temperature.Insert(answer.hourly."temperature_2m".%Get(i))
    }
    quit $$$OK
}

}
