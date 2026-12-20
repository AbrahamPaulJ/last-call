Include %occStatus

/// What to do with stock that can no longer ship to stores, on InterSystems Supply Chain Orchestrator. Every press on the Last Call page is one of these routes.
/// The page and this API both live under /lastcall. LastCall.Docs makes /lastcall/docs from the routes and comments below.
Class LastCall.API Extends LastCall.Docs
{

Parameter DOCSTITLE = "Last Call";

Parameter DOCSVERSION = "1.2.0";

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
  <Route Url="/api/reports/:name" Method="GET" Call="Report"/>
  <Route Url="/api/channels" Method="PUT" Call="SaveChannels"/>
  <Route Url="/api/channels/reset" Method="POST" Call="ResetChannels"/>
  <Route Url="/api/today" Method="PUT" Call="SetToday"/>
  <Route Url="/api/reset" Method="POST" Call="StartOver"/>
  <Route Url="/(.*)" Method="GET" Call="File"/>
</Routes>
}

/// The in-stock lot of an item that expires next and may still ship (contest task 2). Skips empty lots, expired lots and lots
/// with fewer than `days` days left. A lot with exactly `days` days left still ships.
/// Path item (PART007): The uid of the item, PART001 to PART016 in the CrunchCo data
/// Query days (21): Days a lot must still have. Default 21
/// Query qty (3500): Also list the lots to pick for this many units, oldest first
/// 200: The lot, or lot = null with a message. `skipped` says which older lots were passed over and why
/// 400: days or qty is not a whole number
/// 404: No such item
ClassMethod NextLot(item As %String) As %Status
{
    quit ..Answer($classmethod("LastCall.NextLot", "Find", item, $get(%request.Data("days", 1)), $get(%request.Data("qty", 1))))
}

/// Lots too old for stores, each with a recommended split, its last day and its money. Also the decisions in force, the
/// buyers who were asked, the money for each day of waiting, and four ways through today with their price.
/// 200: lots, decided, channels, doors, drain, totals. A line with askFirst counts as binned until the food bank says yes
ClassMethod Plan() As %Status
{
    quit ..Ask("plan")
}

/// Lots that get too old within 7 days, and purchase orders that nothing needs. With the store orders that could take the
/// lots, the suppliers who were asked to hold orders back, the trucks with missing parts, and stock to sell ahead.
/// 200: lots, buying, holds, short, sellAhead
ClassMethod NextInLine() As %Status
{
    quit ..Ask("next_in_line")
}

/// The warehouse dashboard, read from SCO Business KPIs and analytics cubes (contest tasks 1, 3 and 4). `kpis` holds the
/// definition and thresholds of each Business KPI, `sources` the cube query behind every chart.
/// 200: KPI values with the two counts behind each percentage, stock by age, expiry by day, overdue trucks, humidity
ClassMethod Warehouse() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Warehouse).Today()) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// A report as a CSV file that opens in a spreadsheet. Names: plan (every old lot, line by line), pull-sheet (what is
/// approved, door by door), purchase-orders (what could be held back), suppliers (on time, overdue, asked, held) and kpis.
/// Three more are plain tables for a BI tool, read from the SQL views in LastCall_BI: shipments, lots and store-orders.
/// Path name (plan.csv): plan.csv, pull-sheet.csv, purchase-orders.csv, suppliers.csv, kpis.csv, shipments.csv, lots.csv or store-orders.csv
/// 200: text/csv with a header line
/// 404: No such report
ClassMethod Report(name As %String) As %Status
{
    try {
        if '$listfind($listbuild("plan.csv", "pull-sheet.csv", "purchase-orders.csv", "suppliers.csv", "kpis.csv", "shipments.csv", "lots.csv", "store-orders.csv"), name) throw ##class(%Exception.General).%New("LastCall", 404, , "No such report. There are plan.csv, pull-sheet.csv, purchase-orders.csv, suppliers.csv, kpis.csv, and for a BI tool shipments.csv, lots.csv and store-orders.csv.")
        set report = ##class(LastCall.Planner).Call("report", name)
        set %response.ContentType = "text/csv", %response.CharSet = "utf-8"
        do %response.SetHeader("Content-Disposition", "attachment; filename="""_report.file_"""")
        do %response.SetHeader("Cache-Control", "no-store")
        write report.text
        set sc = $$$OK
    } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Approve lots. Writes a LotDecision, sets the status of the lot and closes its SCO issue, all or nothing.
/// Body: {"lots": ["617fcb27-461d-4501-8e32-82b72ba26f21"]}
/// Body (own split): {"lot": "617fcb27-461d-4501-8e32-82b72ba26f21", "split": {"outlet": 3000, "foodbank": 3164}}
/// 200: One entry per lot with the decision id and the SCO issue
/// 400: The split does not add up, a channel is closed, or the lot is already decided
ClassMethod Decide() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Decisions).Approve(..Body())) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Take decisions back. Their SCO issues open again, and the records stay as "undone".
/// Body: {"decisions": ["LC-..."]}
/// 200: Undone
/// 404: No such decision
ClassMethod Undo() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Decisions).Undo(..List("decisions"))) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Tick a lot off the pull sheet when it has left the building, or take the tick back.
/// Body: {"decision": "LC-...", "gone": true}
/// 200: Saved
/// 404: No such decision
ClassMethod Gone() As %Status
{
    try { set body = ..Body(), sc = ..Answer(##class(LastCall.Decisions).Gone(body.decision, body.gone)) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// What one buyer or supplier is asked, and nothing else. This is what their own page shows: no costs, no other buyers.
/// Path key: The secret part of their link, from `doors` in /api/plan or `holds` in /api/next-in-line
/// 200: Their lines
/// 404: The link is no longer valid
ClassMethod Door(key As %String) As %Status
{
    try { set sc = ..Answer(##class(LastCall.Planner).Call("door", ##class(LastCall.Decisions).DoorOf(key))) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// The answer of a buyer or a supplier, line by line. `units` is what they take (or hold back): all, some or 0. Buyers: the rest
/// goes back to Sam and the SCO issue opens again. Suppliers: the purchase order line in SCO gets smaller. All or nothing.
/// Path key: The secret part of their link
/// Body: {"answers": [{"decision": "LC-...", "line": 0, "asked": 1000, "units": 400}]}
/// 200: asked, accepted and returned units
/// 400: Not a whole number, too many, too late, or already answered
/// 404: The link is no longer valid
/// 409: Somebody else was faster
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

/// Ask every supplier to hold back what nothing needs. Opens one SCO issue per supplier. No purchase order changes before they answer.
/// Body: {}
/// 200: lines, units and suppliers asked
/// 400: Nothing left to ask
ClassMethod AskHolds() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Holds).Ask()) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Put the purchase orders back as they were.
/// Body: {}
/// 200: How many lines were put back
ClassMethod UndoHolds() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Holds).Undo()) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Has anybody answered? Cheap enough to ask every few seconds.
/// 200: A counter and the last answer
ClassMethod News() As %Status
{
    try { set sc = ..Answer(##class(LastCall.Decisions).News()) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// What SCO holds about a lot right now. The inventory record, the issue with its action scenarios, every decision and every answer.
/// Path lot (617fcb27-461d-4501-8e32-82b72ba26f21): The uid of the lot, from /api/plan
/// 200: Records
/// 404: No such lot
ClassMethod InSco(lot As %String) As %Status
{
    try { set sc = ..Answer(##class(LastCall.Warehouse).InSco(lot)) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Change the price assumptions. The plan and the options stored with the SCO issues follow.
/// Body: {"channels": [{"uid": "outlet", "payPercent": 25, "costEach": 0, "minDaysLeft": 7, "weeklyLimit": 1500, "active": 1, "bookDays": 0, "minUnits": 100}]}
/// 200: Saved
/// 400: Unknown channel or a number out of range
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

/// Back to the starting assumptions.
/// Body: {}
/// 200: Saved
ClassMethod ResetChannels() As %Status
{
    do ##class(SC.Data.DisposalChannel).Reset()
    job ##class(LastCall.Setup).Reanalyse()::5
    quit ..Answer({"saved": true})
}

/// Move the day the app treats as today. The snapshot covers Dec 11 2026 to Jan 1 2027.
/// Body: {"today": "2026-12-14"}
/// 200: Moved
/// 400: Not a day in that range
ClassMethod SetToday() As %Status
{
    try {
        $$$ThrowOnError(##class(LastCall.Util).SetToday(..Body().today))
        set sc = ..Answer({"today": (##class(LastCall.Util).Today())})
    } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Start over. Back to the first morning: snapshot day, starting assumptions, no decisions, fresh issues.
/// Body: {}
/// 200: Done
ClassMethod StartOver() As %Status
{
    try { $$$ThrowOnError(##class(LastCall.Setup).StartOver()) set sc = ..Answer({"today": (##class(LastCall.Util).Today())}) } catch ex { set sc = ..Problem(ex) }
    quit sc
}

/// Is it ready? 200 once the data, the cubes and the issues are there. Docker waits for this.
/// 200: Ready
/// 503: Not ready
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
