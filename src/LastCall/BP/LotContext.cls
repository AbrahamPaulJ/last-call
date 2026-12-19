Include %occStatus

/// The working memory of LastCall.BP.LotOptions, with one method per step of the process.
Class LastCall.BP.LotContext Extends SC.Core.BP.IssueContext
{

/// what the planner answered, as JSON
Property answer As %String(MAXLEN = "");

Property optionCount As %Integer [ InitialExpression = 0 ];

Property position As %Integer [ InitialExpression = 0 ];

Method Open(request As SC.Core.BP.Message.IssueAnalysisRequest)
{
    set ..analysis = ##class(SC.Core.Data.Internal.IssueAnalysis).%OpenId(request.issueAnalysisId)
    set ..issue = ##class(SC.Data.Issue).uidIndexOpen(request.issueId)
    if '$isobject(..analysis) || '$isobject(..issue) $$$ThrowStatus($$$ERROR($$$GeneralError, "Issue "_request.issueId_" or its analysis is missing"))
}

Method AskPlanner()
{
    set answer = ##class(LastCall.Planner).Call("options", ..issue.impactedObjectId)
    set ..answer = answer.%ToJSON(), ..optionCount = answer.options.%Size()
}

Method StoreNextOption()
{
    set option = {}.%FromJSON(..answer).options.%Get(..position)
    set ..position = ..position + 1
    set s = ##class(SC.Core.Data.Internal.ActionScenario).%New()
    set s.optionNumber = $char(64 + ..position), s.optionName = option.name, s.description = option.text
    set s.costImpact = option.cash, s.timeImpact = option.days, s.feasibility = 1, s.recommended = option.recommended
    set s.supportingData = "Money back after costs, from the prices Sam set. Days until it must leave."
    $$$ThrowOnError(s.%Save())
    $$$ThrowOnError(..analysis.addScenario(s))
}

Method NameTheLot()
{
    set answer = {}.%FromJSON(..answer)
    // save only a still open issue: Sam may have decided while this ran
    set ..issue = ##class(SC.Data.Issue).%OpenId(..issue.%Id(), 4)
    if ..issue.status '= ..issue.#STATUSOPEN quit
    set ..issue.description = answer.title, ..issue.severity = answer.severity, ..issue.urgency = answer.severity
    set ..issue.issueCategory = "Last Call"
    $$$ThrowOnError(..issue.%Save())
}

Method Finish()
{
    if ..answer '= "" {
        set answer = {}.%FromJSON(..answer)
        if ..optionCount {
            set ..analysis.recommendation = $extract(answer.options.%Get(0).text, 1, 128)
            set ..analysis.rootCauseAnalysis = answer.why
            set ..analysis.impactAnalysis = "$"_$fnumber(answer.cost, ",", 2)_" of stock at cost, "_answer.daysLeft_" days left"
        }
    }
    set ..analysis.status = ..analysis.#STATUSCOMPLETED
    $$$ThrowOnError(..analysis.%Save())
}

Method Fail()
{
    if '$isobject(..analysis) quit
    set ..analysis.status = ..analysis.#STATUSFAILED, ..analysis.statusMessage = $extract($system.Status.GetErrorText(..%LastError), 1, 1024)
    do ..analysis.%Save()
}

}
