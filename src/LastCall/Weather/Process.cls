/// Stores the humidity readings, finds damp spells, and lets SCO's Business KPI raise the issue.
Class LastCall.Weather.Process Extends Ens.BusinessProcessBPL [ ClassType = persistent, DependsOn = (LastCall.Weather.HourToReading, LastCall.Weather.Spells) ]
{

XData BPL [ XMLNamespace = "http://www.intersystems.com/bpl" ]
{
<process language='objectscript' request='LastCall.Weather.Forecast' response='Ens.Response'>
  <context>
    <property name='i' type='%Integer' initialexpression='0' instantiate='0'/>
    <property name='hour' type='LastCall.Weather.Hour' instantiate='0'/>
    <property name='reading' type='SC.Data.HumidityReading' instantiate='0'/>
    <property name='spells' type='%Integer' initialexpression='0' instantiate='0'/>
  </context>
  <sequence>
    <while name='Each hour' condition='context.i &lt; request.hours.Count()'>
      <code name='Next hour'><![CDATA[
        set context.i = context.i + 1
        set context.hour = ##class(LastCall.Weather.Spells).HourOf(request, context.i)
        set context.reading = ##class(LastCall.Weather.Spells).ReadingFor(context.hour)
      ]]></code>
      <transform name='Hour to humidity reading' class='LastCall.Weather.HourToReading' source='context.hour' target='context.reading'/>
      <code name='Save it'><![CDATA[ set status = context.reading.%Save() ]]></code>
    </while>
    <code name='Find damp spells'><![CDATA[ set context.spells = ##class(LastCall.Weather.Spells).Find(request) ]]></code>
    <code name='Let the humidity KPI raise the issue'><![CDATA[ set status = ##class(LastCall.Weather.Spells).RaiseIssues() ]]></code>
    <trace value='"Damp spells found: "_context.spells'/>
  </sequence>
</process>
}

}
