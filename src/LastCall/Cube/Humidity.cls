/// Hourly outdoor humidity at the warehouse.
Class LastCall.Cube.Humidity Extends %DeepSee.CubeDefinition [ DependsOn = SC.Data.HumidityReading, ProcedureBlock ]
{

XData Cube [ XMLNamespace = "http://www.intersystems.com/deepsee" ]
{
<cube xmlns="http://www.intersystems.com/deepsee" name="LastCallHumidity" displayName="Last Call: humidity" sourceClass="SC.Data.HumidityReading" countMeasureName="%COUNT">
  <dimension name="time" displayName="Time" type="time" sourceProperty="observedAt">
    <hierarchy name="H1">
      <level name="day" displayName="Day" timeFunction="DayMonthYear"/>
    </hierarchy>
  </dimension>
  <measure name="highest" displayName="Highest humidity" sourceProperty="humidity" aggregate="MAX" type="number" formatString="0"/>
  <measure name="average" displayName="Average humidity" sourceProperty="humidity" aggregate="AVG" type="number" formatString="0"/>
</cube>
}

}
