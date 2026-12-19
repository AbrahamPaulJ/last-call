/// Every lot in the warehouse, by what Sam can still do with it. Source: SCO's lot level inventory.
Class LastCall.Cube.Lots Extends %DeepSee.CubeDefinition [ DependsOn = (SC.Data.ProductInventory, LastCall.Util), ProcedureBlock ]
{

XData Cube [ XMLNamespace = "http://www.intersystems.com/deepsee" ]
{
<cube xmlns="http://www.intersystems.com/deepsee" name="LastCallLots" displayName="Last Call: lots" sourceClass="SC.Data.ProductInventory" countMeasureName="%COUNT">
  <dimension name="canShip" displayName="Can ship to stores" type="data">
    <hierarchy name="H1">
      <level name="answer" displayName="Can ship to stores" sourceExpression='$case(##class(LastCall.Util).Age(%source.quantity,%source.expirationDate),"Good":"Yes","NextInLine":"Yes","Empty":"Empty",:"No")'/>
    </hierarchy>
  </dimension>
  <dimension name="age" displayName="Age" type="data">
    <hierarchy name="H1">
      <level name="age" displayName="Age" sourceExpression="##class(LastCall.Util).Age(%source.quantity,%source.expirationDate)"/>
    </hierarchy>
  </dimension>
  <dimension name="decision" displayName="Decision" type="data">
    <hierarchy name="H1">
      <level name="state" displayName="Decision" sourceExpression="##class(LastCall.Util).DecisionState(%source.uid,%source.quantity,%source.expirationDate)"/>
    </hierarchy>
  </dimension>
  <dimension name="item" displayName="Item" type="data">
    <hierarchy name="H1">
      <level name="category" displayName="Category" sourceExpression="##class(SC.Core.Util.CubeUtil).getProductCategory(%source.productId)"/>
      <level name="name" displayName="Item" sourceExpression="##class(SC.Core.Util.CubeUtil).getProductName(%source.productId)"/>
    </hierarchy>
  </dimension>
  <dimension name="expires" displayName="Expiry day" type="time" sourceProperty="expirationDate">
    <hierarchy name="H1">
      <level name="month" displayName="Expiry month" timeFunction="MonthYear"/>
      <level name="day" displayName="Expiry day" timeFunction="DayMonthYear"/>
    </hierarchy>
  </dimension>
  <measure name="units" displayName="Units" sourceProperty="quantity" aggregate="SUM" type="number" formatString="#,###"/>
  <measure name="cost" displayName="Cost" sourceProperty="inventoryValue" aggregate="SUM" type="number" formatString="$#,###"/>
  <listing name="Lots" fieldList="uid,lotNumber,productId,quantity,expirationDate,inventoryValue,status"/>
</cube>
}

}
