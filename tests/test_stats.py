import csv
import io
import json
import unittest
from importlib.util import find_spec

from backend.stats import analyze, generate_panel, inspect_csv


class CsvTests(unittest.TestCase):
    def test_simulation(self):
        panel = generate_panel()
        self.assertEqual(panel, generate_panel())
        self.assertNotEqual(panel, generate_panel(2))
        self.assertEqual(inspect_csv(panel)["rows"], 28764)
        self.assertTrue(inspect_csv(b"\xef\xbb\xbf" + panel)["ok"])

    def test_mapping_and_missing(self):
        info = inspect_csv(
            'firm_id,year,outcome,x,extra\n001,2011,3,.7,"a,\nb"\n', y="outcome", x="x"
        )
        self.assertEqual(info["rows"], 1)
        self.assertEqual(info["variables"]["y"], "outcome")
        self.assertEqual(info["missing"], ["size", "lev", "roa", "age"])
        self.assertIn("roa", info["problem"])

    def test_invalid(self):
        for sample in (b"\xff", "", "x,x", "x,y\n1", 'x,y\n"oops', "x,\x00"):
            with self.subTest(sample=sample):
                info = inspect_csv(sample)
                self.assertFalse(info["ok"])
                self.assertTrue(info["problem"])


@unittest.skipUnless(
    all(
        find_spec(m)
        for m in ("statsmodels", "linearmodels", "scipy", "pandas", "numpy")
    ),
    "install backend/stats/requirements.txt for estimation",
)
class RegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.panel = generate_panel()

    def test_default(self):
        result = analyze(self.panel)
        json.dumps(result, allow_nan=False)
        self.assertEqual(result["dataset"]["firms"], 3412)
        self.assertEqual(result["dataset"]["years"], [2011, 2022])
        self.assertTrue(result["agree"])
        for key in ("t2", "t3"):
            table = result[key]
            self.assertEqual(table["absorbed"], ["age"])
            self.assertLess(table["check"]["max_coef_diff"], 1e-8)
            self.assertLess(table["check"]["max_se_rel_diff"], 1e-6)
            self.assertEqual(len(table["hash"]), 64)
        q = result["t3"]["fields"]
        self.assertTrue(q["supported"])
        self.assertAlmostEqual(q["turning"], -q["b1"] / (2 * q["b2"]))
        self.assertLess(q["ciLow"], q["turning"])
        self.assertGreater(q["ciHigh"], q["turning"])
        for x, y in result["t3"]["curve"]:
            self.assertAlmostEqual(y, q["b1"] * x + q["b2"] * x * x)

    def test_opposite_shape_and_estimable_age(self):
        rows = list(csv.reader(self.panel.decode().splitlines()[:2001]))
        for i, row in enumerate(rows[1:]):
            row[2] = str(100 + 20 * (float(row[3]) - 0.7) ** 2 + i % 3)
            row[-1] = str(int(row[-1]) + i % 7)
        content = io.StringIO()
        csv.writer(content).writerows(rows)
        table = analyze(content.getvalue())["t3"]
        self.assertTrue(table["check"]["agree"])
        self.assertEqual(table["absorbed"], [])
        self.assertGreater(table["fields"]["b2"], 0)
        self.assertFalse(table["u"]["supported"])

    def test_unbounded_fieller_and_one_weak_endpoint(self):
        import numpy as np
        from backend.stats.engine import _inference

        u = _inference(1, 0, np.eye(2), 0, 2, 99)
        self.assertIsNone(u["ci"])
        self.assertIsNone(u["turning"])
        self.assertFalse(u["supported"])
        u = _inference(1, -0.5, np.eye(2) * 0.01, 0, 1.01, 99)
        self.assertTrue(u["inRange"])
        self.assertFalse(u["supported"])

    def test_invalid_sample(self):
        rows = self.panel.decode().splitlines()[:501]
        with self.assertRaisesRegex(ValueError, "重复"):
            analyze("\n".join(rows + [rows[1]]))
        rows[1] = "1,2011,NaN,0,1,1,1,1"
        with self.assertRaisesRegex(ValueError, "green_pat"):
            analyze("\n".join(rows))
        for i in range(1, len(rows)):
            fields = rows[i].split(",")
            fields[2:4] = ["1", "1"]
            rows[i] = ",".join(fields)
        with self.assertRaisesRegex(ValueError, "共线"):
            analyze("\n".join(rows))
