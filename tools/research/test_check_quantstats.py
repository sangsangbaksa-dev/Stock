import unittest
from copy import deepcopy

from check_quantstats import EXPECTED_BOOKS, validate_shape


def fixture():
    return {
        "kind": "paper-research",
        "initialKrw": 1000000,
        "holdout": {"start": "2026-10-01", "end": "2026-10-02", "sessions": 2, "commonFrames": 2},
        "dailyMarks": [{"date": d, "equities": {book: 1000000 for book in EXPECTED_BOOKS}}
                       for d in ("2026-10-01", "2026-10-02")],
        "variants": {book: {"annualSharpe": None, "maxDrawdownPct": 0} for book in EXPECTED_BOOKS},
    }


class QuantStatsShapeTest(unittest.TestCase):
    def test_complete_report_before_loading_optional_dependencies(self):
        self.assertEqual(validate_shape(fixture()), ["2026-10-01", "2026-10-02"])

    def test_empty_book_mapping_can_never_pass(self):
        report = fixture()
        report["variants"] = {}
        for day in report["dailyMarks"]:
            day["equities"] = {}
        with self.assertRaisesRegex(ValueError, "장부 8개"):
            validate_shape(report)

    def test_incomplete_and_mislabeled_reports_fail(self):
        good = fixture()
        for name, mutate in {
            "kind": lambda r: r.update(kind="live"),
            "partial": lambda r: r["dailyMarks"][1]["equities"].pop("filtered-2"),
            "zero": lambda r: r["dailyMarks"][1]["equities"].update({"fixed-2": 0}),
            "nan": lambda r: r["dailyMarks"][1]["equities"].update({"fixed-2": float("nan")}),
            "huge": lambda r: r["dailyMarks"][1]["equities"].update({"fixed-2": 10**400}),
            "boolean": lambda r: r["dailyMarks"][1]["equities"].update({"fixed-2": True}),
            "duplicate": lambda r: r["dailyMarks"][1].update(date="2026-10-01"),
            "wrong boundary": lambda r: r["holdout"].update(end="2026-10-09"),
            "week date": lambda r: r["dailyMarks"][1].update(date="2026-W40-5"),
        }.items():
            with self.subTest(name=name):
                bad = deepcopy(good)
                mutate(bad)
                with self.assertRaises(ValueError):
                    validate_shape(bad)


if __name__ == "__main__":
    unittest.main()
