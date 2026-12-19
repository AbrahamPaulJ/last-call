/// Damp spells, for the humidity KPI.
Class LastCall.Cube.Damp Extends %DeepSee.CubeDefinition [ DependsOn = SC.Data.DampSpell, ProcedureBlock ]
{

XData Cube [ XMLNamespace = "http://www.intersystems.com/deepsee" ]
{
<cube xmlns="http://www.intersystems.com/deepsee" name="LastCallDamp" displayName="Last Call: damp spells" sourceClass="SC.Data.DampSpell" countMeasureName="%COUNT">
  <dimension name="active" displayName="Still to come or on now" type="data">
    <hierarchy name="H1">
      <level name="answer" displayName="Still to come or on now" sourceExpression='$select(##class(SC.Data.DampSpell).State(%source.startsAt,%source.endsAt)="Over":"No",1:"Yes")'/>
    </hierarchy>
  </dimension>
  <dimension name="starts" displayName="Starts" type="time" sourceProperty="startsAt">
    <hierarchy name="H1"><level name="day" displayName="Start day" timeFunction="DayMonthYear"/></hierarchy>
  </dimension>
  <measure name="hours" displayName="Damp hours" sourceProperty="hours" aggregate="SUM" type="integer"/>
  <measure name="peak" displayName="Peak humidity" sourceProperty="peakHumidity" aggregate="MAX" type="number"/>
  <listing name="Spells" fieldList="uid,locationId,startsAt,endsAt,hours,peakHumidity"/>
</cube>
}

}
