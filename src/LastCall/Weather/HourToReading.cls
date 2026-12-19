/// Data transformation: an hour from the weather source becomes an SCO humidity reading.
Class LastCall.Weather.HourToReading Extends Ens.DataTransformDTL [ DependsOn = (LastCall.Weather.Hour, SC.Data.HumidityReading) ]
{

Parameter IGNOREMISSINGSOURCE = 1;

XData DTL [ XMLNamespace = "http://www.intersystems.com/dtl" ]
{
<transform sourceClass='LastCall.Weather.Hour' targetClass='SC.Data.HumidityReading' create='existing' language='objectscript'>
  <assign value='source.locationId_"@"_source.hour' property='target.uid' action='set'/>
  <assign value='source.locationId' property='target.locationId' action='set'/>
  <assign value='$translate(source.hour,"T"," ")_":00"' property='target.observedAt' action='set'/>
  <assign value='source.humidity' property='target.humidity' action='set'/>
  <assign value='source.temperature' property='target.temperature' action='set'/>
  <assign value='source.source' property='target.source' action='set'/>
</transform>
}

}
