/// What Sam decided about one lot that can no longer ship to stores. A custom SCO object: SCO's data model and SQL see it like any other.
/// A decision is never deleted. Undo marks it "undone", so the history stays.
Class SC.Data.LotDecision Extends SC.Core.Data.CustomObjectBase
{

Property uid As %String(MAXLEN = 64);

/// the lot (SC.Data.ProductInventory.uid)
Property lotId As %String(MAXLEN = 256) [ Required ];

Index lotIndex On (lotId, status);

Property productId As %String(MAXLEN = 256);

/// the SCO issue this decision closed (SC.Data.Issue.uid)
Property issueId As %String(MAXLEN = 256);

/// approved, gone (left the building) or undone
Property status As %String(MAXLEN = 16, VALUELIST = ",approved,gone,undone") [ InitialExpression = "approved" ];

/// the split, as JSON: [{"channel":"outlet","units":1000,"by":"2026-12-14","cash":1275}, ...]
Property split As %String(MAXLEN = 2000);

/// the same split in one sentence
Property summary As %String(MAXLEN = 400);

Property quantity As %Numeric;

/// money expected back, after the cost of the bin. Built on Sam's own price settings, not on a sale.
Property expectedCash As %Numeric(SCALE = 2);

/// true when Sam took the recommended split unchanged
Property asRecommended As %Boolean;

/// first day something has to leave
Property actBy As %Date;

/// "today" in the app when Sam decided
Property decidedOn As %Date;

Property decidedBy As %String(MAXLEN = 64);

/// the lot's SCO status before the decision, so that Undo can put it back
Property previousStatus As %String(MAXLEN = 128);

/// Row id of the decision in force for a lot, or "".
ClassMethod Current(lotId As %String) As %Integer
{
    set id = ""
    &sql(SELECT TOP 1 ID INTO :id FROM SC_Data.LotDecision WHERE lotId = :lotId AND status IN ('approved', 'gone') ORDER BY ID DESC)
    quit id
}

}
