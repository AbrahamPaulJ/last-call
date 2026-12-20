/// A purchase order line we asked a supplier to hold back, and what they said. Custom SCO object.
/// It keeps the old quantity and value of the line, so Undo can put SCO's purchase order back exactly.
Class SC.Data.OrderHold Extends SC.Core.Data.CustomObjectBase
{

Property uid As %String(MAXLEN = 64);

/// SC.Data.PurchaseOrderLine.uid
Property lineId As %String(MAXLEN = 256) [ Required ];

Index lineIndex On lineId;

Property orderId As %String(MAXLEN = 256);

Property supplierId As %String(MAXLEN = 256) [ Required ];

Property productId As %String(MAXLEN = 256);

/// units we asked them to hold back
Property asked As %Integer;

/// units they hold back
Property accepted As %Integer [ InitialExpression = 0 ];

/// asked, answered or undone
Property status As %String(MAXLEN = 16, VALUELIST = ",asked,answered,undone") [ InitialExpression = "asked" ];

/// the SCO issue that stays open until the supplier answers (SC.Data.Issue.uid)
Property issueId As %String(MAXLEN = 256);

Property askedOn As %Date;

Property previousQuantity As %Numeric;

Property previousValue As %Numeric(SCALE = 4);

Property previousStatus As %String(MAXLEN = 128);

}
