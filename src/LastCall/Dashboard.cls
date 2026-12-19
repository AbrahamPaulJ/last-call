/// The contest dashboard inside IRIS BI (Analytics, User Portal, folder "Last Call"). Compiling this class installs it.
/// It reads the same cubes as the Business KPIs and the Last Call page.
Class LastCall.Dashboard Extends %DeepSee.UserLibrary.Container [ DependsOn = (LastCall.Cube.Lots, LastCall.Cube.Suppliers, LastCall.Cube.Orders, LastCall.Cube.Humidity, LastCall.DashboardNumbers) ]
{

XData Contents [ XMLNamespace = "http://www.intersystems.com/deepsee/library" ]
{
<items>
  <pivot xmlns="http://www.intersystems.com/deepsee/library" name="Too old by item" folderName="Last Call" cubeName="LastCallLots" mdx="SELECT NON EMPTY {[Measures].[units]} ON 0, NON EMPTY ORDER([item].[H1].[name].Members,[Measures].[units],BDESC) ON 1 FROM [LastCallLots] %FILTER [canShip].[H1].[answer].&amp;[No]" manualMode="true" userMDX="SELECT NON EMPTY {[Measures].[units]} ON 0, NON EMPTY ORDER([item].[H1].[name].Members,[Measures].[units],BDESC) ON 1 FROM [LastCallLots] %FILTER [canShip].[H1].[answer].&amp;[No]" autoExecute="true" pageSize="100"/>
  <pivot xmlns="http://www.intersystems.com/deepsee/library" name="Lots by age" folderName="Last Call" cubeName="LastCallLots" mdx="SELECT {[Measures].[%COUNT],[Measures].[units],[Measures].[cost]} ON 0, NON EMPTY [age].[H1].[age].Members ON 1 FROM [LastCallLots]" manualMode="true" userMDX="SELECT {[Measures].[%COUNT],[Measures].[units],[Measures].[cost]} ON 0, NON EMPTY [age].[H1].[age].Members ON 1 FROM [LastCallLots]" autoExecute="true" pageSize="100"/>
  <pivot xmlns="http://www.intersystems.com/deepsee/library" name="Supplier on time" folderName="Last Call" cubeName="LastCallSuppliers" mdx="SELECT {%LABEL([promised].[H1].[result].&amp;[OnTime],&quot;On the promised day&quot;),%LABEL([promised].[H1].[result].&amp;[Late],&quot;Late&quot;)} ON 0, NON EMPTY [supplier].[H1].[name].Members ON 1 FROM [LastCallSuppliers] %FILTER [delivered].[H1].[answer].&amp;[Yes]" manualMode="true" userMDX="SELECT {%LABEL([promised].[H1].[result].&amp;[OnTime],&quot;On the promised day&quot;),%LABEL([promised].[H1].[result].&amp;[Late],&quot;Late&quot;)} ON 0, NON EMPTY [supplier].[H1].[name].Members ON 1 FROM [LastCallSuppliers] %FILTER [delivered].[H1].[answer].&amp;[Yes]" autoExecute="true" pageSize="100"/>
  <pivot xmlns="http://www.intersystems.com/deepsee/library" name="Late orders by store" folderName="Last Call" cubeName="LastCallOrders" mdx="SELECT [Measures].[%COUNT] ON 0, NON EMPTY ORDER([store].[H1].[name].Members,[Measures].[%COUNT],BDESC) ON 1 FROM [LastCallOrders] %FILTER [state].[H1].[state].&amp;[Late]" manualMode="true" userMDX="SELECT [Measures].[%COUNT] ON 0, NON EMPTY ORDER([store].[H1].[name].Members,[Measures].[%COUNT],BDESC) ON 1 FROM [LastCallOrders] %FILTER [state].[H1].[state].&amp;[Late]" autoExecute="true" pageSize="100"/>
  <pivot xmlns="http://www.intersystems.com/deepsee/library" name="Revenue by basket" folderName="Last Call" cubeName="SalesOrderLineCube" mdx="SELECT [Measures].[lineValue] ON 0, NON EMPTY ORDER([productCategory].[H1].[productName].Members,[Measures].[lineValue],BDESC) ON 1 FROM [SalesOrderLineCube]" manualMode="true" userMDX="SELECT [Measures].[lineValue] ON 0, NON EMPTY ORDER([productCategory].[H1].[productName].Members,[Measures].[lineValue],BDESC) ON 1 FROM [SalesOrderLineCube]" autoExecute="true" pageSize="100"/>
  <pivot xmlns="http://www.intersystems.com/deepsee/library" name="Humidity by day" folderName="Last Call" cubeName="LastCallHumidity" mdx="SELECT {[Measures].[highest],[Measures].[average]} ON 0, NON EMPTY [time].[H1].[day].Members ON 1 FROM [LastCallHumidity]" manualMode="true" userMDX="SELECT {[Measures].[highest],[Measures].[average]} ON 0, NON EMPTY [time].[H1].[day].Members ON 1 FROM [LastCallHumidity]" autoExecute="true" pageSize="100"/>
  <dashboard xmlns="http://www.intersystems.com/deepsee/library" name="Warehouse" folderName="Last Call" title="Last Call: the warehouse today" description="Stock too old for stores, late orders, suppliers, revenue and humidity" worklistCount="0" snapTo="true" snapGrid="true" gridRows="12" gridCols="12" showTitleBar="true">
    <widget name="Numbers" type="meter" subtype="textMeter" title="Today" dataSource="LastCall.DashboardNumbers.kpi" homeRowL="0" homeColL="0" colSpanL="12" rowSpanL="2" homeRowP="0" homeColP="0" colSpanP="12" rowSpanP="2">
      <dataProperty name="tooOld" dataValue="tooOld" subtype="textMeter" label="Stock too old for stores" format="#.#%"/>
      <dataProperty name="toDecide" dataValue="toDecide" subtype="textMeter" label="Lots waiting for a decision" format="#,###"/>
      <dataProperty name="lateOrders" dataValue="lateOrders" subtype="textMeter" label="Late store orders" format="#,###"/>
      <dataProperty name="onTime" dataValue="onTime" subtype="textMeter" label="Supplier deliveries on time" format="#.#%"/>
      <dataProperty name="revenue" dataValue="revenue" subtype="textMeter" label="Revenue" format="$#,###"/>
      <dataProperty name="dampSpells" dataValue="dampSpells" subtype="textMeter" label="Damp spells ahead" format="#,###"/>
    </widget>
    <widget name="Too old by item" type="pivot" subtype="barChart" title="Units too old for stores, by item" dataSource="Last Call/Too old by item.pivot" homeRowL="2" homeColL="0" colSpanL="6" rowSpanL="3" homeRowP="2" homeColP="0" colSpanP="6" rowSpanP="3"/>
    <widget name="Supplier on time" type="pivot" subtype="barChartStacked" title="Supplier deliveries against the promised day" dataSource="Last Call/Supplier on time.pivot" homeRowL="2" homeColL="6" colSpanL="6" rowSpanL="3" homeRowP="2" homeColP="6" colSpanP="6" rowSpanP="3"/>
    <widget name="Revenue by basket" type="pivot" subtype="barChart" title="Revenue by basket" dataSource="Last Call/Revenue by basket.pivot" homeRowL="5" homeColL="0" colSpanL="6" rowSpanL="4" homeRowP="5" homeColP="0" colSpanP="6" rowSpanP="4"/>
    <widget name="Late orders by store" type="pivot" subtype="barChart" title="Late orders by store" dataSource="Last Call/Late orders by store.pivot" homeRowL="5" homeColL="6" colSpanL="6" rowSpanL="4" homeRowP="5" homeColP="6" colSpanP="6" rowSpanP="4"/>
    <widget name="Humidity by day" type="pivot" subtype="lineChart" title="Humidity by day (%)" dataSource="Last Call/Humidity by day.pivot" homeRowL="9" homeColL="0" colSpanL="6" rowSpanL="3" homeRowP="9" homeColP="0" colSpanP="6" rowSpanP="3"/>
    <widget name="Lots by age" type="pivot" subtype="pivot" title="Lots by age" dataSource="Last Call/Lots by age.pivot" homeRowL="9" homeColL="6" colSpanL="6" rowSpanL="3" homeRowP="9" homeColP="6" colSpanP="6" rowSpanP="3"/>
  </dashboard>
</items>
}

}
