/// Outdoor humidity for one hour at one SCO location. Custom SCO object, filled by the weather integration.
Class SC.Data.HumidityReading Extends SC.Core.Data.CustomObjectBase
{

/// location and hour, so loading the same hour again updates it
Property uid As %String(MAXLEN = 300);

Property locationId As %String(MAXLEN = 256) [ Required ];

/// local time of the warehouse
Property observedAt As %DateTime [ Required ];

Index observedAtIndex On observedAt;

/// relative humidity in percent
Property humidity As %Numeric(MINVAL = 0, MAXVAL = 100);

/// degrees Celsius
Property temperature As %Numeric;

Property source As %String(MAXLEN = 200);

}
