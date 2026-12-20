Include %occStatus

/// Interactive API documentation that comes by itself. Extend this class instead of %CSP.REST, and the web application
/// answers <app>/docs with a page to read and try every route, and <app>/docs/openapi.json with its OpenAPI 3 description.
/// Both are made from the class itself when they are asked for: the routes of its UrlMap and the comment above each
/// method. There is no second web application, no setup call and no file to keep in step.
/// Implements the InterSystems idea DPI-I-767, "Automatically Expose Interactive API Documentation".
///
/// How a method comment is read:
///   the first sentence              the summary of the route
///   the other sentences             its description
///   Path item (PART007): text       a path parameter with an example value (path parameters without a line are listed anyway)
///   Query days (21): text           a query parameter, the example is optional
///   Body: {"lots": ["..."]}         an example request body; "Body (own split): {...}" names a further one
///   404: text                       an answer and what it means
/// A route with a pattern in brackets, such as /(.*) for files, is not part of the API and is left out.
Class LastCall.Docs Extends %CSP.REST [ Abstract ]
{

/// Where the documentation lives inside the web application. Empty switches it off.
Parameter DOCS = "/docs";

/// The name on top of the page. Empty: the name of the class.
Parameter DOCSTITLE;

Parameter DOCSVERSION = "1.0.0";

/// Answers <app>/docs, <app>/docs/ and <app>/docs/openapi.json before the routes of the class are looked at.
ClassMethod OnPreDispatch(pUrl As %String, pMethod As %String, ByRef pContinue As %Boolean) As %Status
{
    set docs = ..#DOCS, path = $zconvert($piece(pUrl, "?"), "L")
    if (docs = "") || (pMethod '= "GET") quit $$$OK
    try {
        if path = (docs_"/openapi.json") {
            set pContinue = 0, %response.ContentType = "application/json", %response.CharSet = "utf-8"
            do %response.SetHeader("Cache-Control", "no-store")
            do ..Describe($classname(), $zstrip(%request.Application, ">", "/")).%ToJSON()
        } elseif (path = docs) || (path = (docs_"/")) {
            set pContinue = 0, %response.ContentType = "text/html", %response.CharSet = "utf-8"
            do %response.SetHeader("Cache-Control", "no-cache")
            do ##class(%Dictionary.CompiledXData).%OpenId("LastCall.Docs||Page").Data.OutputToDevice()
        }
        set sc = $$$OK
    } catch ex { set sc = ex.AsStatus() }
    quit sc
}

/// The OpenAPI 3 description of any REST class, read from its UrlMap and its method comments.
ClassMethod Describe(class As %String, base As %String = "") As %DynamicObject
{
    set about = ##class(%Dictionary.CompiledClass).%OpenId(class)
    if '$isobject(about) throw ##class(%Exception.General).%New("LastCall", 404, , "No such class: "_class)
    set (title, version) = ""
    try { set title = $parameter(class, "DOCSTITLE"), version = $parameter(class, "DOCSVERSION") } catch { }
    set spec = {"openapi": "3.0.3", "info": {"title": ($select(title = "": class, 1: title)), "version": ($select(version = "": "1.0.0", 1: version)),
                "description": (..OneLine(about.Description))}, "servers": [{"url": (base)}], "paths": {}}
    set xdata = ##class(%Dictionary.CompiledXData).%OpenId(class_"||UrlMap")
    if '$isobject(xdata) quit spec
    $$$ThrowOnError(##class(%XML.TextReader).ParseStream(xdata.Data, .reader))
    while reader.Read() {
        if (reader.NodeType '= "element") || (reader.Name '= "Route") continue
        set (url, verb, call) = ""
        if reader.MoveToAttributeName("Url") set url = reader.Value
        if reader.MoveToAttributeName("Method") set verb = $zconvert(reader.Value, "L")
        if reader.MoveToAttributeName("Call") set call = reader.Value
        if (url = "") || (call = "") || (verb = "") || (url [ "(") continue
        kill inPath
        set path = url
        for i = 1:1:$length(url, "/") {
            set piece = $piece(url, "/", i)
            if $extract(piece) = ":" set name = $extract(piece, 2, *), inPath(name) = "", $piece(path, "/", i) = "{"_name_"}"
        }
        set method = ##class(%Dictionary.CompiledMethod).%OpenId($select(call [ ":": $piece(call, ":"), 1: class)_"||"_$piece(call, ":", *))
        set operation = ..Operation($select($isobject(method): method.Description, 1: ""), .inPath, $piece(call, ":", *))
        if '$isobject(spec.paths.%Get(path)) do spec.paths.%Set(path, {})
        do spec.paths.%Get(path).%Set(verb, operation)
    }
    quit spec
}

/// One route, from the comment of its method.
ClassMethod Operation(text As %String, ByRef inPath, fallback As %String) As %DynamicObject [ Private ]
{
    set operation = {"summary": "", "parameters": [], "responses": {}}, prose = "", bodies = 0
    set text = $translate(text, $char(13))
    for i = 1:1:$length(text, $char(10)) {
        set line = $zstrip($piece(text, $char(10), i), "<>W")
        if line = "" continue
        if $match(line, "(Path|Query) [A-Za-z0-9_]+( \([^)]*\))?:.*") {
            set where = $zconvert($piece(line, " "), "L"), head = $piece($piece(line, " ", 2, *), ":"), name = $piece(head, " ")
            set one = {"name": (name), "in": (where), "description": ($zstrip($piece(line, ":", 2, *), "<>W")), "schema": {"type": "string"}}
            do one.%Set("required", where = "path", "boolean")
            if head [ "(" set one.example = $piece($piece(head, "(", 2), ")")
            do operation.parameters.%Push(one)
            kill inPath(name)
        } elseif $match(line, "Body( \([^)]*\))?: .*") {
            set label = $select($piece(line, ":") [ "(": $piece($piece(line, "(", 2), ")"), 1: "example")
            try { set example = ##class(%DynamicAbstractObject).%FromJSON($zstrip($piece(line, ": ", 2, *), "<>W")) } catch { set example = "" }
            if example = "" continue
            if 'bodies set operation.requestBody = {"content": {"application/json": {"examples": {}}}}
            do operation.requestBody.content."application/json".examples.%Set(label, {"value": (example)})
            set bodies = bodies + 1
        } elseif $match(line, "[1-5][0-9][0-9]: .*") {
            do operation.responses.%Set($piece(line, ":"), {"description": ($zstrip($piece(line, ":", 2, *), "<>W"))})
        } else {
            set prose = prose_$select(prose = "": "", 1: " ")_line
        }
    }
    set name = ""
    for {
        set name = $order(inPath(name))
        quit:name=""
        do operation.parameters.%Push({"name": (name), "in": "path", "required": true, "schema": {"type": "string"}})
    }
    set cut = $find(prose, ". ")
    set operation.summary = $select(prose = "": fallback, cut: $extract(prose, 1, cut - 3), 1: $zstrip(prose, ">", "."))
    if cut set operation.description = $extract(prose, cut, *)
    if operation.responses.%Size() = 0 do operation.responses.%Set("200", {"description": "OK"})
    if operation.parameters.%Size() = 0 do operation.%Remove("parameters")
    quit operation
}

ClassMethod OneLine(text As %String) As %String [ Private ]
{
    quit $zstrip($replace($translate(text, $char(13)), $char(10), " "), "<=>W")
}

/// The page. It needs nothing from outside: no script, font or picture from another host.
XData Page [ MimeType = text/html ]
{
  <!doctype html>
  <html lang="en">
  <head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>API</title>
  <style>
    :root { --night:#0c1220; --night2:#161f33; --rule:#2c3855; --ink:#f4f0e7; --soft:#b3bccf; --open:#f47b20; --hot:#ffd84a; --safe:#a3c0ff;
      --cond:Bahnschrift,"Arial Narrow",sans-serif; --mono:Consolas,"SFMono-Regular",Menlo,monospace; }
    * { box-sizing:border-box }
    body { margin:0; background:var(--night); color:var(--ink); font:15px/1.45 "Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif }
    a { color:var(--ink); text-underline-offset:3px }
    header { padding:18px clamp(14px,3vw,40px) 10px; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 30px; align-items:end }
    h1 { margin:0; font:700 clamp(34px,5vw,58px)/.95 var(--cond); font-stretch:75%; text-transform:uppercase }
    #about { grid-column:1; margin:6px 0 0; color:var(--soft); max-width:90ch }
    .meta { grid-row:1; grid-column:2; margin:0; display:flex; flex-wrap:wrap; gap:6px 18px; align-items:center; color:var(--soft) }
    .meta a { display:inline-flex; align-items:center; min-height:44px }
    #find { grid-column:1/-1; margin-top:10px; width:min(100%,420px) }
    main { padding:0 clamp(14px,3vw,40px) 60px; display:grid; grid-template-columns:minmax(0,5fr) minmax(0,6fr); gap:0 34px; align-items:start }
    #list { min-width:0 }
    #list button { display:grid; grid-template-columns:62px minmax(0,1fr); gap:0 10px; width:100%; min-height:46px; padding:6px 8px 6px 0; border:0; border-top:1px solid var(--rule);
      background:none; color:var(--ink); font:inherit; text-align:left; cursor:pointer; align-items:baseline }
    #list button:hover, #list button[aria-current] { background:var(--night2) }
    #list button[aria-current] { box-shadow:inset 5px 0 0 var(--ink) }
    #list code { font:14px var(--mono); overflow-wrap:anywhere }
    #list small { grid-column:2; color:var(--soft); font-size:13px }
    .verb { justify-self:end; font:700 13px var(--mono); letter-spacing:.04em }
    .get { color:var(--safe) } .post, .put, .delete, .patch { color:var(--open) }
    #one { min-width:0; padding:10px 0 0 }
    @media (min-width:900px) { body { height:100vh; display:flex; flex-direction:column } main { flex:1; min-height:0; padding-bottom:0 } #list, #one { max-height:100%; overflow:auto; padding-bottom:30px } }
    #one h2 { margin:0 0 6px; font:700 22px/1.2 var(--mono); overflow-wrap:anywhere }
    #one h2 .verb { font-size:15px; margin-right:6px }
    #one p { margin:0 0 8px; color:var(--soft) }
    label { display:grid; grid-template-columns:minmax(90px,150px) minmax(0,1fr); gap:2px 12px; align-items:center; margin:8px 0; font:14px var(--mono) }
    label span { grid-column:2; font:13px/1.35 "Segoe UI",system-ui,sans-serif; color:var(--soft) }
    input, textarea, select { min-height:44px; padding:8px 10px; background:var(--night2); color:var(--ink); border:1.5px solid #7684a3; border-radius:2px; font:14px var(--mono); max-width:100% }
    textarea { width:100%; min-height:110px; resize:vertical }
    button.go { min-height:44px; padding:0 18px; border:1.5px solid var(--open); border-radius:2px; background:var(--open); color:var(--night); font:600 15px "Segoe UI",system-ui,sans-serif; cursor:pointer }
    button.go:disabled { opacity:.5 }
    .row { display:flex; flex-wrap:wrap; align-items:center; gap:8px 14px; margin:10px 0 }
    .warn { color:var(--hot) }
    pre { margin:8px 0 0; padding:10px 12px; background:#080d18; border-left:4px solid var(--rule); font:13px/1.5 var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; max-height:46vh; overflow:auto }
    pre.curl { border-left-color:var(--soft); max-height:none }
    pre.ok { border-left-color:var(--safe) } pre.bad { border-left-color:var(--hot) }
    .k { color:var(--safe) } .s { color:#e9c9a4 } .n { color:var(--hot) }
    dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:2px 14px; margin:8px 0; font-size:14px }
    dt { font:700 13px var(--mono) } dd { margin:0; color:var(--soft) }
    :focus-visible { outline:3px solid var(--ink); outline-offset:2px }
    @media (max-width:899px) { main { grid-template-columns:minmax(0,1fr) } #one { order:-1; border-bottom:4px solid var(--ink); padding-bottom:18px; margin-bottom:10px } header { grid-template-columns:minmax(0,1fr) } .meta { grid-row:auto; grid-column:1 } }
  </style>
  </head>
  <body>
  <header><h1 id="title">API</h1><p class="meta"><span id="version"></span><a id="home" href="../">Back to the app</a><a id="raw" href="openapi.json">openapi.json</a></p>
    <p id="about"></p><input id="find" type="search" placeholder="Find a route, for example lot" aria-label="Find a route"></header>
  <main><nav id="list" aria-label="Routes"></nav><section id="one" aria-live="polite"></section></main>
  <script>
  'use strict';
  (async () => {
    const $ = s => document.querySelector(s), esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const docs = location.pathname.replace(/\/$/, ''), base = docs.slice(0, docs.lastIndexOf('/'));
    $('#home').href = base + '/';
    $('#raw').href = docs + '/openapi.json';
    let spec;
    try { spec = await (await fetch(docs + '/openapi.json')).json(); } catch (e) { $('#one').innerHTML = '<p class="warn">The description could not be read: ' + esc(e.message) + '</p>'; return; }
    document.title = spec.info.title + ': API';
    $('#title').textContent = spec.info.title + ' API';
    $('#about').textContent = spec.info.description || '';
    $('#version').textContent = 'Version ' + spec.info.version;
    const ops = [];
    for (const [path, verbs] of Object.entries(spec.paths)) for (const [verb, op] of Object.entries(verbs)) ops.push({ path, verb, op });
    $('#version').textContent += ', ' + ops.length + ' routes, made from the REST class';
    let now = Math.max(0, ops.findIndex(o => (o.op.parameters || []).some(p => p.example))), shown = ops;

    const paint = text => esc(text).replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)\b/g,
      (m, str, colon, lit) => (str ? '<span class="' + (colon ? 'k' : 's') + '">' + str + '</span>' + (colon || '') : '<span class="n">' + lit + '</span>'));

    function list() {
      $('#list').innerHTML = shown.map(o => { const i = ops.indexOf(o); return '<button type="button" data-i="' + i + '"' + (i === now ? ' aria-current="true"' : '') + '><b class="verb ' + o.verb + '">' + o.verb.toUpperCase() + '</b><code>' + esc(o.path) + '</code><small>' + esc(o.op.summary) + '</small></button>'; }).join('') || '<p>No route has that in its address or summary.</p>';
    }

    function address(o) {
      let path = o.path;
      const query = [];
      document.querySelectorAll('[data-p]').forEach(i => {
        if (i.dataset.where === 'path') path = path.replace('{' + i.dataset.p + '}', encodeURIComponent(i.value));
        else if (i.value !== '') query.push(encodeURIComponent(i.dataset.p) + '=' + encodeURIComponent(i.value));
      });
      return base + path + (query.length ? '?' + query.join('&') : '');
    }

    function curl() {
      const o = ops[now], body = $('#body');
      $('#curl').textContent = 'curl' + (o.verb === 'get' ? '' : ' -X ' + o.verb.toUpperCase()) + (body ? " -H 'Content-Type: application/json' -d '" + body.value.replace(/\s*\n\s*/g, ' ') + "'" : '') + ' "' + location.origin + address(o) + '"';
    }

    function one() {
      const o = ops[now], op = o.op, examples = op.requestBody ? Object.entries(op.requestBody.content['application/json'].examples) : [];
      $('#one').innerHTML = '<h2><span class="verb ' + o.verb + '">' + o.verb.toUpperCase() + '</span> ' + esc(o.path) + '</h2><p>' + esc(op.summary) + '.' + (op.description ? ' ' + esc(op.description) : '') + '</p>'
        + (op.parameters || []).map(p => '<label>' + esc(p.name) + (p.required ? ' *' : '') + '<input data-p="' + esc(p.name) + '" data-where="' + p.in + '" value="' + esc(p.required ? p.example || '' : '') + '" placeholder="' + esc(p.example || (p.in === 'query' ? 'optional' : '')) + '">' + (p.description ? '<span>' + esc(p.description) + '</span>' : '') + '</label>').join('')
        + (examples.length > 1 ? '<label>example<select id="pick">' + examples.map(([name], i) => '<option value="' + i + '">' + esc(name) + '</option>').join('') + '</select></label>' : '')
        + (examples.length ? '<textarea id="body" spellcheck="false" aria-label="Request body">' + esc(JSON.stringify(examples[0][1].value, null, 2)) + '</textarea>' : '')
        + '<div class="row"><button type="button" class="go" id="go">Try it</button>' + (o.verb === 'get' ? '<span>Reads only.</span>' : '<span class="warn">This one writes to the server you are on.</span>') + '</div>'
        + '<pre class="curl" id="curl"></pre><div id="out"></div>'
        + '<dl>' + Object.entries(op.responses).map(([code, r]) => '<dt>' + esc(code) + '</dt><dd>' + esc(r.description) + '</dd>').join('') + '</dl>';
      curl();
    }

    async function go() {
      const o = ops[now], body = $('#body'), button = $('#go');
      button.disabled = true;
      const t0 = performance.now();
      let head = '', text = '', ok = false;
      try {
        const reply = await fetch(address(o), { method: o.verb.toUpperCase(), headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? body.value : undefined });
        text = await reply.text();
        ok = reply.ok;
        head = 'HTTP ' + reply.status + ' ' + reply.statusText + ', ' + Math.round(performance.now() - t0) + ' ms, ' + text.length.toLocaleString('en-US') + ' characters';
        try { text = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* not JSON: shown as it came */ }
      } catch (e) { head = 'No answer: ' + e.message; }
      const lines = text.split('\n'), cut = lines.length > 400;
      $('#out').innerHTML = '<p style="margin:12px 0 0"><b>' + esc(head) + '</b>' + (cut ? ' The first 400 of ' + lines.length.toLocaleString('en-US') + ' lines:' : '') + '</p><pre class="' + (ok ? 'ok' : 'bad') + '" tabindex="0">' + paint(lines.slice(0, 400).join('\n')) + '</pre>';
      button.disabled = false;
    }

    document.addEventListener('click', e => {
      const b = e.target.closest('#list button');
      if (b) { now = Number(b.dataset.i); list(); one(); if (matchMedia('(max-width:899px)').matches) $('#one').scrollIntoView(); }
      if (e.target.id === 'go') go();
    });
    document.addEventListener('input', e => {
      if (e.target.id === 'find') { const q = e.target.value.toLowerCase(); shown = ops.filter(o => (o.verb + ' ' + o.path + ' ' + o.op.summary).toLowerCase().includes(q)); list(); return; }
      curl();
    });
    document.addEventListener('change', e => {
      if (e.target.id !== 'pick') return;
      $('#body').value = JSON.stringify(Object.values(ops[now].op.requestBody.content['application/json'].examples)[e.target.value].value, null, 2);
      curl();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-p]')) go(); });
    list(); one();
  })();
  </script>
  </body>
  </html>
}

}
