"""Shared by the tests: where the API and the raw files are. Only the Python standard library is used."""
import csv
import json
import os
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "python"))
URL = os.environ.get("LASTCALL_URL", "http://localhost:52773/lastcall/api")
DATA = os.environ.get("LASTCALL_DATA", os.path.join(HERE, "..", "data"))


def call(method, path, body=None):
    """(status, answer) of an API call."""
    request = urllib.request.Request(URL + path, method=method, headers={"Content-Type": "application/json"},
                                     data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.urlopen(request, timeout=60) as reply:
            return reply.status, json.loads(reply.read())
    except urllib.error.HTTPError as error:
        text = error.read()
        try:
            return error.code, json.loads(text)
        except ValueError:  # the web server itself refused the address
            return error.code, {"error": text.decode(errors="replace")[:200]}


def get(path):
    status, answer = call("GET", path)
    assert status == 200, (path, status, answer)
    return answer


def rows(name):
    with open(os.path.join(DATA, name + ".csv"), encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))
