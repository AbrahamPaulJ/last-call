/// One hour of a forecast, the source side of the data transformation.
Class LastCall.Weather.Hour Extends Ens.Request
{

Property locationId As %String(MAXLEN = 256);

Property hour As %String;

Property humidity As %Numeric;

Property temperature As %Numeric;

Property source As %String(MAXLEN = 200);

}
