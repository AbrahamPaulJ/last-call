"""The API page that LastCall.Docs makes from a REST class: every route is there, nothing comes from another host, and it is
not wired to our own class."""
import json
import os
import re
import shutil
import subprocess
import unittest
import urllib.request

from common import HERE, URL

BASE = URL[:-len("/api")]


def read(path):
    with urllib.request.urlopen(BASE + path, timeout=30) as reply:
        return reply.headers["Content-Type"], reply.read().decode("utf-8")


class Docs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = json.loads(read("/docs/openapi.json")[1])
        with open(os.path.join(HERE, "..", "src", "LastCall", "API.cls"), encoding="utf-8") as f:
            cls.source = f.read()

    def test_every_route_of_the_class_is_described(self):
        routes = re.findall(r'<Route Url="([^"]+)" Method="([A-Z]+)" Call="([A-Za-z]+)"/>', self.source)
        self.assertGreater(len(routes), 15)
        for url, verb, method in routes:
            if "(" in url:  # the catch-all that serves the page files
                self.assertNotIn(url, self.spec["paths"])
                continue
            path = re.sub(r":([A-Za-z]+)", r"{\1}", url)
            self.assertIn(path, self.spec["paths"], url)
            op = self.spec["paths"][path][verb.lower()]
            self.assertNotEqual(op["summary"], method, "no comment above " + method)
            self.assertGreater(len(op["summary"]), 8, url)
            self.assertNotIn("Body:", op.get("description", ""))
            named = {p["name"] for p in op.get("parameters", []) if p["in"] == "path"}
            self.assertEqual(named, set(re.findall(r":([A-Za-z]+)", url)), url)
            self.assertTrue(op["responses"], url)
            if verb != "GET":
                self.assertIn("requestBody", op, url)
        count = sum(len(verbs) for verbs in self.spec["paths"].values())
        self.assertEqual(count, len([r for r in routes if "(" not in r[0]]))

    def test_the_saved_copy_is_what_the_class_makes(self):
        with open(os.path.join(HERE, "..", "web", "openapi.json"), encoding="utf-8") as f:
            saved = json.load(f)
        self.assertEqual(saved, self.spec, "web/openapi.json is stale: save /lastcall/docs/openapi.json again")
        self.assertEqual(self.spec["info"]["version"], re.search(r"<Version>([^<]+)</Version>", self.module()).group(1))

    def module(self):
        for folder in (os.path.join(HERE, ".."), "/tmp/last-call"):
            path = os.path.join(folder, "module.xml")
            if os.path.exists(path):
                with open(path, encoding="utf-8") as f:
                    return f.read()
        return "<Version>%s</Version>" % self.spec["info"]["version"]  # the image holds no module.xml

    def test_the_page_needs_no_other_host(self):
        for path in ("/docs", "/docs/"):
            kind, page = read(path)
            self.assertTrue(kind.startswith("text/html"), path)
            self.assertIn("openapi.json", page)
            self.assertEqual(re.findall(r"""(?:src|href|url\(|fetch\()\s*=?\s*["'(]?\s*(?:https?:)?//""", page), [], "the page loads something from outside")
            self.assertNotIn("@import", page)

    def test_the_examples_work_as_written(self):
        """Every GET without a parameter answers 200, and the example of a route with parameters does too."""
        for path, verbs in self.spec["paths"].items():
            op = verbs.get("get")
            if not op:
                continue
            address = path
            for p in op.get("parameters", []):
                if p["in"] == "path":
                    if "example" not in p:
                        address = None
                        break
                    address = address.replace("{%s}" % p["name"], p["example"])
            if address is None or "lots/" in address:  # a lot uid differs per install
                continue
            with urllib.request.urlopen(BASE + address, timeout=60) as reply:
                self.assertEqual(reply.status, 200, address)
                self.assertGreater(len(reply.read()), 5, address)

    @unittest.skipUnless(shutil.which("iris"), "needs a terminal on the IRIS server")
    def test_any_rest_class_gets_its_docs(self):
        """A second, tiny REST class, compiled only for this test: its routes and comments come out the same way."""
        source = """Class LastCallTest.Tiny Extends LastCall.Docs
{

Parameter DOCSTITLE = "Tiny";

XData UrlMap [ XMLNamespace = "http://www.intersystems.com/urlmap" ]
{
<Routes>
  <Route Url="/hello/:name" Method="GET" Call="Hello"/>
  <Route Url="/things" Method="POST" Call="Add"/>
  <Route Url="/(.*)" Method="GET" Call="Hello"/>
</Routes>
}

/// Say hello. To anybody.
/// Path name (Sam): Who to greet
/// Query loud: Shout it
/// 200: A greeting
ClassMethod Hello(name As %String) As %Status
{
    quit 1
}

/// Add a thing.
/// Body: {"thing": "box", "units": 3}
ClassMethod Add() As %Status
{
    quit 1
}

}
"""
        with open("/tmp/LastCallTest.Tiny.cls", "w", encoding="utf-8") as f:
            f.write(source)
        steps = "\n".join(['do $system.OBJ.Load("/tmp/LastCallTest.Tiny.cls", "ck-d")',
                           'write !, "SPEC:", ##class(LastCall.Docs).Describe("LastCallTest.Tiny", "/tiny").%ToJSON(), !',
                           'do $system.OBJ.Delete("LastCallTest.Tiny", "-d")', "halt", ""])
        out = subprocess.run(["iris", "session", os.environ.get("ISC_PACKAGE_INSTANCENAME", "IRIS"), "-U", "SC"], input=steps, capture_output=True, text=True, timeout=120).stdout
        line = next((l for l in out.splitlines() if l.startswith("SPEC:")), None)
        self.assertIsNotNone(line, out[-600:])
        spec = json.loads(line[len("SPEC:"):])
        self.assertEqual((spec["info"]["title"], spec["servers"]), ("Tiny", [{"url": "/tiny"}]))
        self.assertEqual(sorted(spec["paths"]), ["/hello/{name}", "/things"])
        hello = spec["paths"]["/hello/{name}"]["get"]
        self.assertEqual((hello["summary"], hello["description"]), ("Say hello", "To anybody."))
        self.assertEqual([(p["name"], p["in"], p["required"], p.get("example")) for p in hello["parameters"]],
                         [("name", "path", True, "Sam"), ("loud", "query", False, None)])
        self.assertEqual(hello["responses"], {"200": {"description": "A greeting"}})
        add = spec["paths"]["/things"]["post"]
        self.assertEqual(add["requestBody"]["content"]["application/json"]["examples"]["example"]["value"], {"thing": "box", "units": 3})
        self.assertEqual(add["summary"], "Add a thing")


if __name__ == "__main__":
    unittest.main()
