/// SCO issue analysis for a lot that can no longer ship to stores. SCO starts it for every new issue of the KPI
/// LastCallLotsToDecide. It asks the planner, names the lot in the issue, and stores Sam's choices as SCO action scenarios,
/// so any SCO screen that shows issues shows the same options and the same money as the Last Call page.
Class LastCall.BP.LotOptions Extends Ens.BusinessProcessBPL [ ClassType = persistent, DependsOn = (LastCall.BP.LotContext, LastCall.Planner) ]
{

XData BPL [ XMLNamespace = "http://www.intersystems.com/bpl" ]
{
<process language='objectscript' request='SC.Core.BP.Message.IssueAnalysisRequest' response='Ens.Response' contextsuperclass='LastCall.BP.LotContext'>
  <sequence>
    <scope name='One lot'>
      <code name='Open the issue and its analysis'><![CDATA[ do context.Open(request) ]]></code>
      <code name='Ask the planner'><![CDATA[ do context.AskPlanner() ]]></code>
      <if name='Still too old for stores?' condition='context.optionCount > 0'>
        <true>
          <while name='Each option' condition='context.position &lt; context.optionCount'>
            <code name='Store it as an action scenario'><![CDATA[ do context.StoreNextOption() ]]></code>
          </while>
          <code name='Name the lot in the issue'><![CDATA[ do context.NameTheLot() ]]></code>
        </true>
      </if>
      <code name='Save the analysis'><![CDATA[ do context.Finish() ]]></code>
      <faulthandlers>
        <catchall name='Anything wrong'>
          <code name='Mark the analysis failed'><![CDATA[ do context.Fail() ]]></code>
        </catchall>
      </faulthandlers>
    </scope>
  </sequence>
</process>
}

}
