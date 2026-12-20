Include %occStatus

/// Contest task 4: the state of the warehouse. The headline numbers are asked from SCO's Business KPI engine, the charts from the
/// analytics cubes behind those KPIs. Nothing is worked out a second time here.
Class LastCall.Warehouse
{

ClassMethod Today() As %DynamicObject
{
    do ##class(LastCall.Setup).WaitForCubes()
    set out = {"today": (##class(LastCall.Util).Today())}
    set out.tooOld = ..Kpi("LastCallStockTooOld"), out.toDecide = ..Kpi("LastCallLotsToDecide")
    set out.tooOldByItem = ..Kpi("LastCallStockTooOld", "item")
    set out.lateOrders = ..Kpi("LastCallLateOrders"), out.lateByStore = ..Kpi("LastCallLateOrders", "store")
    set out.revenue = ..Kpi("LastCallRevenue"), out.revenueByBasket = ..Kpi("LastCallRevenue", "product")
    set out.onTime = ..Kpi("LastCallSupplierOnTime"), out.onTimeBySupplier = ..Kpi("LastCallSupplierOnTime", "supplier")
    set out.asRequested = ..Kpi("LastCallSupplierAsRequested"), out.asRequestedBySupplier = ..Kpi("LastCallSupplierAsRequested", "supplier")
    set out.overdue = ..Rows("SELECT %EXACT(s.name) AS name, COUNT(*) AS shipments FROM SC_Data.SupplyShipment h JOIN SC_Data.Supplier s ON s.uid = h.supplierId WHERE LastCall.Overdue(h.committedTimeOfArrival, h.actualTimeOfArrival) = 'Overdue' GROUP BY s.name")
    set out.damp = ..Kpi("LastCallDampSpell")
    set out.spells = ..Rows("SELECT d.uid, d.startsAt, d.endsAt, d.hours, d.peakHumidity, i.uid AS issue, i.status AS issueStatus, i.description FROM SC_Data.DampSpell d LEFT JOIN SC_Data.Issue i ON i.impactedObjectId = d.uid WHERE d.endsAt >= ? ORDER BY d.startsAt", out.today)
    set out.humidity = ..Rows("SELECT observedAt, humidity FROM SC_Data.HumidityReading WHERE observedAt >= ? AND observedAt < DATEADD('day', 7, ?) ORDER BY observedAt", out.today, out.today)
    set out.cookieLots = ..Rows("SELECT COUNT(*) AS lots, SUM(i.quantity) AS units FROM SC_Data.ProductInventory i JOIN SC_Data.Product p ON p.uid = i.productId WHERE p.productCategory = 'Cookies' AND i.quantity > 0 AND i.expirationDate >= ?", out.today).%Get(0)
    set out.items = ..Rows("SELECT uid, name FROM SC_Data.Product WHERE type = 'Part' ORDER BY name")

    // the definition behind every KPI above, with its value: the page shows the thresholds and says where a number comes from
    set out.kpis = ..Definitions()
    set it = out.kpis.%GetIterator()
    while it.%GetNext(.i, .def) {
        set field = $case(def.name, "LastCallStockTooOld": "tooOld", "LastCallLotsToDecide": "toDecide", "LastCallLateOrders": "lateOrders", "LastCallRevenue": "revenue",
                          "LastCallSupplierOnTime": "onTime", "LastCallSupplierAsRequested": "asRequested", "LastCallDampSpell": "damp", : "")
        if field = "" continue
        set def.field = field, value = out.%Get(field)
        do def.%Set("value", value.value, "number")
        if value.%IsDefined("part") do def.%Set("part", value.part, "number"), def.%Set("whole", value.whole, "number")
    }
    // straight from the cubes, with the query next to the rows
    set out.sources = {}
    set out.stockByAge = ..Cube(out.sources, "stockByAge", "LastCallLots", "lots,units,cost",
        "SELECT {[Measures].[%COUNT],[Measures].[units],[Measures].[cost]} ON 0, NON EMPTY [age].[H1].[age].Members ON 1 FROM [LastCallLots]")
    set out.expiryByDay = ..Cube(out.sources, "expiryByDay", "LastCallLots", "lots,units,cost",
        "SELECT {[Measures].[%COUNT],[Measures].[units],[Measures].[cost]} ON 0, NON EMPTY [expires].[H1].[day].Members ON 1 FROM [LastCallLots]", 1)
    set out.ordersByState = ..Cube(out.sources, "ordersByState", "LastCallOrders", "orders,value",
        "SELECT {[Measures].[%COUNT],[Measures].[value]} ON 0, NON EMPTY [state].[H1].[state].Members ON 1 FROM [LastCallOrders]")
    set out.overdueLines = ..Rows("SELECT %EXACT(s.name) AS supplier, %EXACT(h.uid) AS shipment, h.committedTimeOfArrival AS promised, %EXACT(p.name) AS item, SUM(l.quantityShipped) AS units FROM SC_Data.SupplyShipmentLine l JOIN SC_Data.SupplyShipment h ON h.uid = l.supplyShipmentId JOIN SC_Data.Supplier s ON s.uid = h.supplierId JOIN SC_Data.Product p ON p.uid = l.productId WHERE LastCall.Overdue(h.committedTimeOfArrival, h.actualTimeOfArrival) = 'Overdue' GROUP BY h.uid, l.productId ORDER BY h.committedTimeOfArrival, h.uid")
    quit out
}

/// Our SCO Business KPI definitions as SCO stores them: label, description, thresholds, cube, measure and conditions.
ClassMethod Definitions() As %DynamicArray
{
    set out = [], rs = ##class(%SQL.Statement).%ExecDirect(, "SELECT name FROM SC_Core_Analytics_KPI.KpiDefinition WHERE name %STARTSWITH 'LastCall' ORDER BY ID")
    while rs.%Next() {
        set def = ##class(SC.Core.Analytics.KPI.KpiDefinition).nameIDXOpen(rs.%GetData(1))
        if '$isobject(def) continue
        if $$$ISOK(def.%JSONExportToString(.json)) do out.%Push({}.%FromJSON(json))
    }
    quit out
}

/// Rows of an MDX query on one of our cubes: the label of each member and one number per measure. The query itself is
/// kept in `sources`, so the page can show where a chart comes from. days = 1: the members are days and get an ISO date.
ClassMethod Cube(sources As %DynamicObject, field As %String, cube As %String, names As %String, mdx As %String, days As %Boolean = 0) As %DynamicArray
{
    do sources.%Set(field, {"cube": (cube), "mdx": (mdx)})
    // SCO's own master task may be rebuilding this cube at this very moment
    for try = 1:1:5 {
        set rs = ##class(%DeepSee.ResultSet).%New(), sc = rs.%PrepareMDX(mdx)
        if $$$ISOK(sc) set sc = rs.%Execute()
        quit:$$$ISOK(sc)
        hang 0.5
    }
    $$$ThrowOnError(sc)
    set out = []
    for r = 1:1:rs.%GetRowCount() {
        kill label, key
        do rs.%GetOrdinalLabel(.label, 2, r)
        set row = {"label": ($get(label(1)))}
        if days do rs.%GetOrdinalKey(.key, 2, r) set row.day = $zdate(+$get(key(1)), 3)
        for c = 1:1:$length(names, ",") { do row.%Set($piece(names, ",", c), +rs.%GetOrdinalValue(c, r), "number") }
        do out.%Push(row)
    }
    quit out
}

/// Value of a Business KPI, from SCO's KPI API class. SCO rounds percentages up to a whole number, so the two counts behind
/// a percentage are passed on too and the page divides them itself.
ClassMethod Kpi(name As %String, by As %String = "") As %DynamicAbstractObject
{
    // SCO's own master task may be rebuilding this cube at this very moment; then the KPI fails and works again a moment later
    for try = 1:1:5 {
        try { set result = ..AskKpi(name, by), problem = "" } catch problem { hang 0.5 }
        quit:'$isobject(problem)
    }
    if $isobject(problem) throw problem
    quit result
}

ClassMethod AskKpi(name As %String, by As %String) As %DynamicAbstractObject [ Private ]
{
    kill %request.Data("expandDimension")
    if by '= "" set %request.Data("expandDimension", 1) = by
    // GetKpiValue of SCO 1.7.3 also prints a dump of the request. Send that to the null device, or it lands in our JSON.
    set here = $io, nowhere = "/dev/null"
    open nowhere:"WN":1
    use nowhere
    try { set answer = ##class(SC.Core.API.KPI.KpiApiImpl).GetKpiValue(name), values = answer.values } catch ex { set values = "" }
    use here
    close nowhere
    kill %request.Data("expandDimension")
    if $isobject($get(ex)) throw ex
    set out = []
    if $isobject(values) {
        set it = values.%GetIterator()
        while it.%GetNext(.i, .v) {
            set one = {"label": (v.label), "value": (v.value)}
            if $isobject(v.details) set one.part = v.details.rawValue, one.whole = v.details.baseValue
            do out.%Push(one)
        }
    }
    if by '= "" quit out
    quit $select(out.%Size(): out.%Get(0), 1: {"label": "kpi", "value": 0})
}

ClassMethod Rows(sql As %String, args...) As %DynamicArray
{
    set rs = ##class(%SQL.Statement).%ExecDirect(, sql, args...), out = []
    if rs.%SQLCODE < 0 throw ##class(%Exception.SQL).CreateFromSQLCODE(rs.%SQLCODE, rs.%Message)
    set columns = rs.%GetMetadata().columns
    while rs.%Next() {
        set row = {}
        for i = 1:1:columns.Count() { do row.%Set(columns.GetAt(i).colName, rs.%GetData(i)) }
        do out.%Push(row)
    }
    quit out
}

/// Overdue as an SQL function, so the query and the cube share one rule.
ClassMethod Overdue(promised As %String, done As %String) As %String [ SqlName = Overdue, SqlProc ]
{
    quit ##class(LastCall.Util).Overdue(promised, done)
}

/// What SCO holds about one lot: proof for "SCO records it".
ClassMethod InSco(lotUid As %String) As %DynamicObject
{
    set out = {}
    set out.inventory = ..Rows("SELECT uid, lotNumber, productId, quantity, expirationDate, status, lastUpdatedTime FROM SC_Data.ProductInventory WHERE uid = ?", lotUid)
    if out.inventory.%Size() = 0 throw ##class(%Exception.General).%New("LastCall", 404, , "No such lot.")
    set out.issues = ..Rows("SELECT uid, description, status, severity, resolutionType, resolutionUser, resolutionNote, closeTime FROM SC_Data.Issue WHERE impactedObjectId = ? AND triggerObjectId = 'LastCallLotsToDecide' ORDER BY ID DESC", lotUid)
    set out.decisions = ..Rows("SELECT uid, status, summary, expectedCash, asRecommended, decidedBy, TO_CHAR(decidedOn, 'YYYY-MM-DD') AS decidedOn, recordCreatedTime FROM SC_Data.LotDecision WHERE lotId = ? ORDER BY ID DESC", lotUid)
    set out.answers = ..Rows("SELECT channel, asked, accepted, status, TO_CHAR(answeredOn, 'YYYY-MM-DD') AS answeredOn, decisionId FROM SC_Data.DoorAnswer WHERE lotId = ? ORDER BY ID DESC", lotUid)
    set out.scenarios = [], issue = ##class(LastCall.Decisions).IssueOf(lotUid)
    if $isobject(issue) {
        set analysis = issue.getLatestAnalysis()
        if $isobject(analysis) {
            set out.analysis = {"status": (analysis.status), "recommendation": (analysis.recommendation), "why": (analysis.rootCauseAnalysis)}
            for i = 1:1:analysis.scenarios.Count() {
                set s = analysis.scenarios.GetAt(i)
                do out.scenarios.%Push({"option": (s.optionNumber), "name": (s.optionName), "text": (s.description), "cash": (s.costImpact), "recommended": (s.recommended)})
            }
        }
    }
    quit out
}

}
