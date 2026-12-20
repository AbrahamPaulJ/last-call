"""Every figure in the README, read back from the running app. If a rule changes and the README does not, this fails."""
import os
import re
import unittest

from common import HERE, get, rows


class Readme(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(HERE, "..", "README.md"), encoding="utf-8") as f:
            cls.text = f.read()

    def says(self, *figures):
        for figure in figures:
            self.assertTrue(figure in self.text, "not in the README: " + figure)

    def test_figures(self):
        plan, line, house = get("/plan"), get("/next-in-line"), get("/warehouse")
        t, usd, n = plan["totals"], lambda v: "${:,.0f}".format(v), "{:,.0f}".format
        share = lambda k: "%.1f%%" % (100 * k["part"] / k["whole"])
        due = [l for l in plan["lots"] if l["actBy"] < t["wait"]["until"]]
        today = sum(x["units"] for l in plan["lots"] for x in l["lines"] if x["channel"] == "outlet" and x["by"] == plan["today"])
        self.says(n(t["goodButTooOld"]["units"]) + " units", usd(t["goodButTooOld"]["cost"]), "%.0f%% of CrunchCo" % (100 * house["tooOld"]["part"] / house["tooOld"]["whole"]))
        self.says('"Approve all %d due before Mon Dec 14"' % len(due), '"Undo all %d"' % len(due), "drops by %d" % len(due), "take %s units the same day" % n(today), "about %s is gone" % usd(round(t["wait"]["cash"], -2)))
        for who, whole, lost in (("As assumed, 20% of cost", t["waiting"]["cash"], t["wait"]["cash"]),
                                 ("The grocer pays 10%", t["range"][0]["cash"], t["wait"]["range"][0]["cash"]),
                                 ("The grocer pays 30%", t["range"][2]["cash"], t["wait"]["range"][2]["cash"]),
                                 ("The grocer needs one day's notice", t["notice"]["cash"], t["notice"]["wait"])):
            self.says("| %s | %s | %s |" % (who, usd(whole), usd(lost)))
        self.says(n(t["askFirst"]["units"]) + " units are past", "(%s units)" % n(sum(l["units"] for l in plan["lots"] if l["category"] == "Packaging")))
        self.says(n(line["sellAhead"]["units"]) + " units to sell ahead", usd(sum(b["holdCost"] for b in line["buying"])) + " of goods on order")
        self.says(share(house["onTime"]) + " of deliveries", share(house["asRequested"]) + ". Both", "%d orders" % house["lateOrders"]["value"])
        self.says("%s units as too old would give %s instead of %s" % (n(t["exactlyOnLimit"]), n(t["exactlyOnLimit"] + t["goodButTooOld"]["units"]), n(t["goodButTooOld"]["units"])))
        self.says("all %s lines" % n(len(rows("purchaseOrderLines"))))
        money = lambda v: ("-" if v < 0 else "") + usd(abs(v))
        ways = {c["key"]: c for c in plan["choices"]}
        for name, key in (("Follow the plan today", "plan"), ("Wait until Monday", "wait"), ("Sell nothing: food bank, then bin", "give"), ("Bin all of it", "bin")):
            c = ways[key]
            self.says("| %s | %s | %s | %s | %s |" % (name, money(c["cash"]), n(c["sold"]), n(c["given"]), n(c["binned"])))
        self.says("the %d lots (%s units of food)" % (len(plan["lots"]), n(ways["bin"]["binned"])), "Six suppliers", "seven KPI gauges", "Seven gauges")
        self.assertEqual((len(house["onTimeBySupplier"]), len(house["kpis"])), (6, 7))

    def test_links_to_files_and_headings(self):
        anchors = {re.sub(r"[^a-z0-9 -]", "", h.lower()).replace(" ", "-") for h in re.findall(r"^#+ (.+)$", self.text, re.M)}
        for target in re.findall(r"\]\(([^)]+)\)", self.text):
            if target.startswith("#"):
                self.assertIn(target[1:], anchors)
            elif not target.startswith("http") and target.split("/")[0] in ("src", "python", "tests", "web", "weather"):
                self.assertTrue(os.path.exists(os.path.join(HERE, "..", target)), target)


if __name__ == "__main__":
    unittest.main()
