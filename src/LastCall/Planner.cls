/// Bridge from ObjectScript to the Python planner that runs inside IRIS (Embedded Python).
Class LastCall.Planner
{

/// Call a function of python/lastcall/service.py. It returns JSON text; a ValueError is a message meant for Sam.
ClassMethod Call(function As %String, argument As %String = "") As %DynamicAbstractObject
{
    set text = ..Python(function, argument)
    set result = ##class(%DynamicAbstractObject).%FromJSON(text)
    if $isobject(result), result.%IsA("%Library.DynamicObject"), result.%IsDefined("error") {
        throw ##class(%Exception.General).%New("LastCall", 400, , result.error)
    }
    quit result
}

ClassMethod Python(function As %String, argument As %String) As %String [ Language = python ]
{
    import json
    import sys
    import iris
    root = iris.cls("LastCall.Setup").PythonPath()
    if root not in sys.path:
        sys.path.insert(0, root)
    from lastcall import service
    try:
        call = getattr(service, function)
        return call(argument) if argument else call()
    except ValueError as problem:
        return json.dumps({"error": str(problem)})
}

}
