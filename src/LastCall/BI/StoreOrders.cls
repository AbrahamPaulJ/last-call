/// For an outside BI tool: one row per store order, with the state the LastCallOrders cube uses (Shipped, Open or Late).
Class LastCall.BI.StoreOrders [ ClassType = view, CompileAfter = (LastCall.Util, SC.Data.Customer, SC.Data.SalesOrder), DdlAllowed, Not ProcedureBlock, SqlTableName = StoreOrders, ViewQuery = { SELECT o.uid AS StoreOrder, c.name AS Store, CAST(o.orderPlacedDate AS DATE) AS Placed, CAST(o.committedShipDate AS DATE) AS ShipBy, o.orderStatus AS Status, LastCall.OrderState(o.orderStatus, o.committedShipDate) AS State, o.orderValue AS OrderValue FROM SC_Data.SalesOrder o JOIN SC_Data.Customer c ON c.uid = o.customerId } ]
{

}
