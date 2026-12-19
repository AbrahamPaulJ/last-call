"""A stand-in for the Open-Meteo API, so Last Call runs without internet.

It answers GET /v1/forecast?start_date=...&end_date=... with the same JSON as Open-Meteo, cut from recorded.json: the real hourly
humidity and temperature at the warehouse in Harrisburg, PA, from Nov 29 to Dec 18 2026. Nothing in it is invented.
"""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "recorded.json"), encoding="utf-8") as f:
    RECORDED = json.load(f)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlparse(self.path)
        if url.path not in ("/v1/forecast", "/health"):
            return self.reply(404, {"error": True, "reason": "Not found"})
        ask = {k: v[0] for k, v in parse_qs(url.query).items()}
        start, end = ask.get("start_date", "0000"), ask.get("end_date", "9999")
        hours = RECORDED["hourly"]
        keep = [i for i, t in enumerate(hours["time"]) if start <= t[:10] <= end]
        self.reply(200, dict(RECORDED, hourly={name: [values[i] for i in keep] for name, values in hours.items()}))

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
