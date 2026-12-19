/// Store orders, late or not.
Class LastCall.Cube.Orders Extends %DeepSee.CubeDefinition [ DependsOn = (SC.Data.SalesOrder, LastCall.Util), ProcedureBlock ]
{

XData Cube [ XMLNamespace = "http://www.intersystems.com/deepsee" ]
{
<cube xmlns="http://www.intersystems.com/deepsee" name="LastCallOrders" displayName="Last Call: store orders" sourceClass="SC.Data.SalesOrder" countMeasureName="%COUNT">
  <dimension name="state" displayName="State" type="data">
    <hierarchy name="H1">
      <level name="state" displayName="State" sourceExpression="##class(LastCall.Util).OrderState(%source.orderStatus,%source.committedShipDate)"/>
    </hierarchy>
  </dimension>
  <dimension name="store" displayName="Store" type="data">
    <hierarchy name="H1">
      <level name="name" displayName="Store" sourceExpression="##class(SC.Core.Util.CubeUtil).getCustomerName(%source.customerId)"/>
    </hierarchy>
  </dimension>
  <dimension name="placed" displayName="Placed" type="time" sourceProperty="orderPlacedDate">
    <hierarchy name="H1">
      <level name="month" displayName="Month" timeFunction="MonthYear"/>
      <level name="day" displayName="Day" timeFunction="DayMonthYear"/>
    </hierarchy>
  </dimension>
  <measure name="value" displayName="Order value" sourceProperty="orderValue" aggregate="SUM" type="number" formatString="$#,##0"/>
  <listing name="Orders" fieldList="uid,customerId,orderStatus,committedShipDate,requestedDeliveryDate,orderValue"/>
</cube>
}

}
