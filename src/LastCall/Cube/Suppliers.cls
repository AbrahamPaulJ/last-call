/// Supply shipments against two dates: the day the supplier committed to, and the day we asked for on the purchase order.
Class LastCall.Cube.Suppliers Extends %DeepSee.CubeDefinition [ DependsOn = (SC.Data.SupplyShipment, SC.Data.PurchaseOrder, LastCall.Util), ProcedureBlock ]
{

XData Cube [ XMLNamespace = "http://www.intersystems.com/deepsee" ]
{
<cube xmlns="http://www.intersystems.com/deepsee" name="LastCallSuppliers" displayName="Last Call: suppliers" sourceClass="SC.Data.SupplyShipment" countMeasureName="%COUNT">
  <dimension name="supplier" displayName="Supplier" type="data">
    <hierarchy name="H1">
      <level name="name" displayName="Supplier" sourceExpression="##class(SC.Core.Util.CubeUtil).getSupplierName(%source.supplierId)"/>
    </hierarchy>
  </dimension>
  <dimension name="delivered" displayName="Delivered" type="data">
    <hierarchy name="H1">
      <level name="answer" displayName="Delivered" sourceExpression='$select(%source.actualTimeOfArrival="":"No",1:"Yes")'/>
    </hierarchy>
  </dimension>
  <dimension name="promised" displayName="Against the promised date" type="data">
    <hierarchy name="H1">
      <level name="result" displayName="Against the promised date" sourceExpression="##class(LastCall.Util).Met(%source.committedTimeOfArrival,%source.actualTimeOfArrival)"/>
    </hierarchy>
  </dimension>
  <dimension name="requested" displayName="Against the date on the order" type="data">
    <hierarchy name="H1">
      <level name="result" displayName="Against the date on the order" sourceExpression="##class(LastCall.Util).Met(##class(LastCall.Util).RequestedOnOrder(%source.uid),%source.actualTimeOfArrival)"/>
    </hierarchy>
  </dimension>
  <dimension name="overdue" displayName="Overdue on the road" type="data">
    <hierarchy name="H1">
      <level name="answer" displayName="Overdue on the road" sourceExpression="##class(LastCall.Util).Overdue(%source.committedTimeOfArrival,%source.actualTimeOfArrival)"/>
    </hierarchy>
  </dimension>
  <listing name="Shipments" fieldList="uid,supplierId,status,actualShipDate,committedTimeOfArrival,actualTimeOfArrival"/>
</cube>
}

}
