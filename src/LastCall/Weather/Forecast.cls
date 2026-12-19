/// One answer of the weather source: two lists of the same length.
Class LastCall.Weather.Forecast Extends Ens.Request
{

Property locationId As %String(MAXLEN = 256);

Property source As %String(MAXLEN = 200);

Property hours As list Of %String;

Property humidity As list Of %Numeric;

Property temperature As list Of %Numeric;

/// percent from which an hour counts as damp
Property dampFrom As %Numeric;

/// damp hours in a row that make a spell
Property spellHours As %Integer;

}
