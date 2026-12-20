"""The reader for a BI tool comes in through the SQL port, as Power BI or Tableau would over ODBC or JDBC.

It must see the three views with the same counts as the page, and be refused everything else. The check uses the Python
driver that ships inside the IRIS image; where that file is missing, the test is skipped."""
import glob
import json
import subprocess
import sys
import tempfile
import unittest

from common import get, rows

ASKS = {
    "shipments": "SELECT COUNT(*) FROM LastCall_BI.Shipments",
    "overdue": "SELECT %EXACT(Supplier), COUNT(*) FROM LastCall_BI.Shipments WHERE Overdue = 'Overdue' GROUP BY %EXACT(Supplier)",
    "arrived": "SELECT AgainstPromise, COUNT(*) FROM LastCall_BI.Shipments WHERE ArrivedDay IS NOT NULL GROUP BY AgainstPromise",
    "lots": "SELECT COUNT(*) FROM LastCall_BI.Lots",
    "late": "SELECT COUNT(*) FROM LastCall_BI.StoreOrders WHERE State = 'Late'",
    "no sco table": "SELECT COUNT(*) FROM SC_Data.Supplier",
    "no update": "UPDATE SC_Data.Supplier SET name = 'x' WHERE 1 = 0",
    "no delete": "DELETE FROM SC_Data.LotDecision WHERE 1 = 0",
    "no function": "SELECT LastCall.DaysLeft('2026-12-31')",
    "no create": "CREATE TABLE LastCall_BI.Mine (a INT)",
}
CLIENT = r"""
import json, sys
sys.path.insert(0, sys.argv[1])
import iris
c = iris.connect("localhost", 1972, "SC", "lastcall_bi", "last-call-reads")
cur, out = c.cursor(), {}
for name, ask in json.loads(sys.argv[2]).items():
    try:
        cur.execute(ask)
        out[name] = [list(r) for r in cur.fetchall()] if ask.startswith("SELECT") else "done"
    except Exception as e:
        out[name] = "refused: " + str(e)[:160]
c.close()
print(json.dumps(out, default=str))
"""


class Reader(unittest.TestCase):
    def test_reads_the_three_views_and_nothing_else(self):
        wheels = glob.glob("/usr/irissys/dev/python/intersystems_irispython-*.whl")
        if not wheels:
            self.skipTest("no IRIS Python driver on this machine")
        where = tempfile.mkdtemp()
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--no-index", "--no-deps", "--target", where, wheels[0]], check=True, capture_output=True)
        done = subprocess.run([sys.executable, "-c", CLIENT, where, json.dumps(ASKS)], capture_output=True, text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stderr[-400:])
        seen, house = json.loads(done.stdout.strip().splitlines()[-1]), get("/warehouse")
        self.assertEqual(dict(map(tuple, seen["overdue"])), {o["name"]: o["shipments"] for o in house["overdue"]})
        arrived = dict(map(tuple, seen["arrived"]))
        self.assertEqual((arrived["OnTime"], sum(arrived.values())), (house["onTime"]["part"], house["onTime"]["whole"]))
        self.assertEqual(seen["shipments"][0][0], len(rows("supplyShipments")))
        self.assertGreaterEqual(seen["shipments"][0][0] - sum(arrived.values()), sum(o["shipments"] for o in house["overdue"]))
        self.assertEqual(seen["lots"][0][0], get("/health")["lots"])
        self.assertEqual(seen["late"][0][0], house["lateOrders"]["value"])
        for name in ("no sco table", "no update", "no delete", "no function", "no create"):
            self.assertTrue(str(seen[name]).startswith("refused") and "rivilege" in seen[name], name + ": " + str(seen[name]))


if __name__ == "__main__":
    unittest.main()
