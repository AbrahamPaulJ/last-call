/// The six numbers on top of the IRIS BI dashboard, each the value behind one of our SCO Business KPIs.
Class LastCall.DashboardNumbers Extends %DeepSee.KPI
{

Parameter DOMAIN = "LastCall";

Parameter PUBLIC = 1;

XData KPI [ XMLNamespace = "http://www.intersystems.com/deepsee/kpi" ]
{
<kpi xmlns="http://www.intersystems.com/deepsee/kpi" name="LastCall.DashboardNumbers" sourceType="manual" displayName="Last Call numbers">
  <property name="tooOld" columnNo="1" displayName="Stock too old for stores"/>
  <property name="toDecide" columnNo="2" displayName="Lots waiting for a decision"/>
  <property name="lateOrders" columnNo="3" displayName="Late store orders"/>
  <property name="onTime" columnNo="4" displayName="Supplier deliveries on time"/>
  <property name="revenue" columnNo="5" displayName="Revenue"/>
  <property name="dampSpells" columnNo="6" displayName="Damp spells ahead"/>
</kpi>
}

Method %OnLoadKPI() As %Status
{
    set ..%seriesCount = 1, ..%seriesNames(1) = "Today"
    set all = ..Value("[Measures].[units]", "LastCallLots", ""), done = ..Value("[Measures].[%COUNT]", "LastCallSuppliers", "[delivered].[H1].[answer].&[Yes]")
    set ..%data(1, "tooOld") = $select(all: ..Value("[Measures].[units]", "LastCallLots", "[canShip].[H1].[answer].&[No]") / all, 1: 0)
    set ..%data(1, "toDecide") = ..Value("[Measures].[%COUNT]", "LastCallLots", "[decision].[H1].[state].&[NeedsDecision]")
    set ..%data(1, "lateOrders") = ..Value("[Measures].[%COUNT]", "LastCallOrders", "[state].[H1].[state].&[Late]")
    set ..%data(1, "onTime") = $select(done: ..Value("[Measures].[%COUNT]", "LastCallSuppliers", "[promised].[H1].[result].&[OnTime]") / done, 1: 0)
    set ..%data(1, "revenue") = ..Value("[Measures].[lineValue]", "SalesOrderLineCube", "")
    set ..%data(1, "dampSpells") = ..Value("[Measures].[%COUNT]", "LastCallDamp", "[active].[H1].[answer].&[Yes]")
    quit $$$OK
}

ClassMethod Value(measure As %String, cube As %String, filter As %String) As %Numeric
{
    set rs = ##class(%DeepSee.ResultSet).%New()
    set mdx = "SELECT "_measure_" ON 0 FROM ["_cube_"]"_$select(filter = "": "", 1: " %FILTER "_filter)
    if $$$ISERR(rs.%PrepareMDX(mdx)) quit 0
    if $$$ISERR(rs.%Execute()) quit 0
    quit +rs.%GetOrdinalValue(1, 1)
}

}
