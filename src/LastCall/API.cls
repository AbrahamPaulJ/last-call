Include %occStatus

/// REST API and web page of Last Call, both under /lastcall. The API is described in web/openapi.json.
Class LastCall.API Extends %CSP.REST
{

Parameter CONTENTTYPE = "application/json";

Parameter CHARSET = "utf-8";

Parameter HandleCorsRequest = 0;

Parameter UseSession = 0;

XData UrlMap [ XMLNamespace = "http://www.intersystems.com/urlmap" ]
{
<Routes>
  <Route Url="/api/health" Method="GET" Call="Health"/>
  <Route Url="/api/next-lot/:item" Method="GET" Call="NextLot"/>
  <Route Url="/api/plan" Method="GET" Call="Plan"/>
  <Route Url="/api/decisions" Method="POST" Call="Decide"/>
  <Route Url="/api/decisions/undo" Method="POST" Call="Undo"/>
  <Route Url="/api/decisions/gone" Method="POST" Call="Gone"/>
  <Route Url="/api/doors/:key" Method="GET" Call="Door"/>
  <Route Url="/api/doors/:key" Method="POST" Call="DoorAnswers"/>
  <Route Url="/api/holds" Method="POST" Call="AskHolds"/>
  <Route Url="/api/holds/undo" Method="POST" Call="UndoHolds"/>
  <Route Url="/api/news" Method="GET" Call="News"/>
  <Route Url="/api/lots/:lot/sco" Method="GET" Call="InSco"/>
  <Route Url="/api/next-in-line" Method="GET" Call="NextInLine"/>
  <Route Url="/api/warehouse" Method="GET" Call="Warehouse"/>
  <Route Url="/api/channels" Method="PUT" Call="SaveChannels"/>
  <Route Url="/api/channels/reset" Method="POST" Call="ResetChannels"/>
  <Route Url="/api/today" Method="PUT" Call="SetToday"/>
  <Route Url="/api/reset" Method="POST" Call="StartOver"/>
  <Route Url="/(.*)" Method="GET" Call="File"/>
</Routes>
}

/// Task 2. The lot of an item that expires next and may still ship, plus what was skipped and why.
/// ?days=21 changes the limit, ?qty=500 adds the lots needed for that many units.
ClassMethod NextLot(item As %String) As %Status
{
    quit ..Answer($classmethod("LastCall.NextLot", "Find", item, $get(%request.Data("days", 1)), $get(%request.Data("qty", 1))))
}

ClassMethod Plan() As %Status
{
    quit ..Ask("plan")
}

ClassMethod NextInLine() As %Status
{
    quit ..Ask("next_in_line")
}

ClassMethod Warehouse() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Warehouse).Today()) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

ClassMethod Decide() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Decisions).Approve(..Body())) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

ClassMethod Undo() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Decisions).Undo(..List("decisions"))) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

ClassMethod Gone() As %Status
{
    try { set body = ..Body(), sc = ..Answer(##class(LastCall.Decisions).Gone(body.decision, body.gone)) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// The page of the grocer, the food bank or a supplier: what we ask them, and nothing else.
ClassMethod Door(key As %String) As %Status
{
    try { set sc = ..Answer(##class(LastCall.Planner).Call("door", ##class(LastCall.Decisions).DoorOf(key))) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

ClassMethod DoorAnswers(key As %String) As %Status
{
    try {
        set answers = ..List("answers"), who = ##class(LastCall.Decisions).DoorOf(key)
        if $piece(who, ":") = "supplier" { set result = ##class(LastCall.Holds).Answer($piece(who, ":", 2), answers) }
        else { set result = ##class(LastCall.Decisions).Answer(key, answers) }
        set sc = ..Answer(result)
    } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Ask every supplier to hold back what nothing needs.
ClassMethod AskHolds() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Holds).Ask()) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

ClassMethod UndoHolds() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Holds).Undo()) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

ClassMethod News() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Decisions).News()) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// What SCO holds about a lot right now: the inventory record, the issue with its scenarios, every decision.
ClassMethod InSco(lot As %String) As %Status
{
    try { set sc = ..Answer(##class(LastCall.Warehouse).InSco(lot)) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

ClassMethod SaveChannels() As %Status
{
    try {
        set it = ..List("channels").%GetIterator()
        tstart
        while it.%GetNext(.i, .new) {
            if '$isobject(new) throw ##class(%Exception.General).%New("LastCall", 400, , "Each channel must be an object with a uid and its numbers.")
            set c = ##class(SC.Data.DisposalChannel).uidIndexOpen(new.uid, 4)
            if '$isobject(c) throw ##class(%Exception.General).%New("LastCall", 400, , "Unknown channel: "_new.uid)
            set c.payPercent = new.payPercent, c.costEach = new.costEach, c.minDaysLeft = new.minDaysLeft, c.weeklyLimit = new.weeklyLimit
            for name = "active", "bookDays", "minUnits" { if new.%IsDefined(name) set $property(c, name) = new.%Get(name) }
            if $$$ISERR(c.%ValidateObject()) throw ##class(%Exception.General).%New("LastCall", 400, , c.name_": use numbers that are not negative, and at most 20 days.")
            $$$ThrowOnError(c.%Save())
        }
        tcommit
        job ##class(LastCall.Setup).Reanalyse()::5
        set sc = ..Answer({"saved": true})
    } catch ex {
        while $tlevel { trollback }
        set sc = ..Problem(ex)
    }
    quit sc
}

ClassMethod ResetChannels() As %Status
{
    do ##class(SC.Data.DisposalChannel).Reset()
    job ##class(LastCall.Setup).Reanalyse()::5
    quit ..Answer({"saved": true})
}

ClassMethod SetToday() As %Status
{
    try {
        $$$ThrowOnError(##class(LastCall.Util).SetToday(..Body().today))
        set sc = ..Answer({"today": (##class(LastCall.Util).Today())})
    } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Back to the first morning: snapshot day, starting assumptions, no decisions.
ClassMethod StartOver() As %Status
{
    try { $$$ThrowOnError(##class(LastCall.Setup).StartOver()) set sc = ..Answer({"today": (##class(LastCall.Util).Today())}) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// 200 once the data, the cubes and the issues are there. Docker waits for this.
ClassMethod Health() As %Status
{
    &sql(SELECT COUNT(*) INTO :lots FROM SC_Data.ProductInventory)
    &sql(SELECT COUNT(*) INTO :issues FROM SC_Data.Issue)
    if (lots = 0) || (issues = 0) set %response.Status = "503 Service Unavailable"
    quit ..Answer({"lots": (+lots), "issues": (+issues), "today": (##class(LastCall.Util).Today())})
}

ClassMethod File(path As %String) As %Status
{
    if path = "" {
        if $extract(%request.URL, *) '= "/" {
            set %response.Status = "302 Found"
            do %response.SetHeader("Location", %request.URL_"/")
            quit $$$OK
        }
        set path = "index.html"
    }
    set type = $case($piece(path, ".", *), "html": "text/html", "js": "text/javascript", "css": "text/css", "json": "application/json", "svg": "image/svg+xml", "woff": "font/woff", "txt": "text/plain", : "")
    set file = ##class(LastCall.Setup).WebPath()_"/"_path
    if (type = "") || '$match(path, "[A-Za-z0-9._-]+") || '##class(%File).Exists(file) {
        set %response.Status = "404 Not Found"
        quit ..Answer({"error": "Not found"})
    }
    set %response.ContentType = type, %response.NoCharSetConvert = 1  // the bytes of the file, or a font arrives broken
    do %response.SetHeader("Cache-Control", "no-cache")
    set stream = ##class(%Stream.FileBinary).%New()
    set sc = stream.LinkToFile(file)
    if $$$ISERR(sc) quit sc
    quit stream.OutputToDevice()
}

ClassMethod Ask(function As %String) As %Status [ Private ]
{
    try { set sc = ..Answer(##class(LastCall.Planner).Call(function)) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

ClassMethod Body() As %DynamicObject [ Private ]
{
    if '$isobject(%request.Content) quit {}
    try { set body = {}.%FromJSON(%request.Content) } catch { throw ##class(%Exception.General).%New("LastCall", 400, , "The request is not valid JSON.") }
    quit body
}

/// A list from the request body, or a clear 400 when it is missing.
ClassMethod List(name As %String) As %DynamicArray [ Private ]
{
    set body = ..Body()
    if body.%IsA("%Library.DynamicObject") set list = body.%Get(name)
    set isList = 0
    if $isobject($get(list)) set isList = list.%IsA("%Library.DynamicArray")
    if 'isList throw ##class(%Exception.General).%New("LastCall", 400, , "The request needs a list called "_name_".")
    quit list
}

ClassMethod Answer(result As %DynamicAbstractObject) As %Status [ Private ]
{
    if result.%IsA("%Library.DynamicObject"), result.%IsDefined("httpStatus") {
        set %response.Status = result.httpStatus
        do result.%Remove("httpStatus")
    }
    do %response.SetHeader("Cache-Control", "no-store")
    do result.%ToJSON()
    quit $$$OK
}

/// Messages written for Sam go out as they are. Anything else is logged and answered with a plain 500.
ClassMethod Problem(ex As %Exception.AbstractException) As %Status [ Private ]
{
    if ex.Name = "LastCall" {
        set %response.Status = $case(ex.Code, 404: "404 Not Found", 409: "409 Conflict", : "400 Bad Request")
        quit ..Answer({"error": (ex.Data)})
    }
    do ex.Log()
    set %response.Status = "500 Internal Server Error"
    quit ..Answer({"error": "Something went wrong in SCO. The details are in the application error log.", "detail": (ex.DisplayString())})
}

}
