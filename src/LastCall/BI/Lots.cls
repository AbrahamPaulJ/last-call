/// For an outside BI tool: one row per lot in stock, with the age and the decision state the LastCallLots cube uses.
Class LastCall.BI.Lots [ ClassType = view, CompileAfter = (LastCall.Util, SC.Data.Product, SC.Data.ProductInventory), DdlAllowed, Not ProcedureBlock, SqlTableName = Lots, ViewQuery = { SELECT i.uid AS Lot, i.lotNumber AS LotNumber, i.productId AS Item, p.name AS ItemName, p.productCategory AS Category, i.quantity AS Units, i.inventoryValue AS Cost, CAST(i.expirationDate AS DATE) AS Expires, LastCall.DaysLeft(i.expirationDate) AS DaysLeft, LastCall.Age(i.quantity, i.expirationDate) AS Age, LastCall.DecisionState(i.uid, i.quantity, i.expirationDate) AS Decision FROM SC_Data.ProductInventory i JOIN SC_Data.Product p ON p.uid = i.productId } ]
{

}
