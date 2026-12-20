/// What the grocer or the food bank answered about one line they were offered. Custom SCO object, written from their own page.
Class SC.Data.DoorAnswer Extends SC.Core.Data.CustomObjectBase
{

Property uid As %String(MAXLEN = 64);

/// who answered (SC.Data.DisposalChannel.uid)
Property channel As %String(MAXLEN = 32) [ Required ];

/// the decision they answered (SC.Data.LotDecision.uid)
Property decisionId As %String(MAXLEN = 64) [ Required ];

Index decisionIndex On decisionId;

Property lotId As %String(MAXLEN = 256);

Property productId As %String(MAXLEN = 256);

/// units we offered
Property asked As %Integer;

/// units they take: all, some or 0
Property accepted As %Integer;

/// true for food past its date, or too close to it for a normal pickup
Property askFirst As %Boolean;

/// "today" in the app when they answered
Property answeredOn As %Date;

/// counts, or withdrawn after Sam took the decision back
Property status As %String(MAXLEN = 16, VALUELIST = ",counts,withdrawn") [ InitialExpression = "counts" ];

}
