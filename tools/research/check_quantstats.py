"""Check a Market Desk research-summary JSON against QuantStats 0.0.86 offline."""
import json
import math
import sys

import pandas as pd
import quantstats as qs


def check(report):
    days = report["dailyMarks"]
    holdout = report["holdout"]
    dates = pd.to_datetime([day["date"] for day in days])
    if (not dates.is_unique or not dates.is_monotonic_increasing
            or len(days) != holdout["sessions"] or holdout["commonFrames"] != len(days)
            or not days or any(day["equities"] is None for day in days)):
        raise ValueError("공통 종가가 누락되거나 날짜가 일치하지 않아 검산을 보류합니다.")
    for key, metrics in report["variants"].items():
        values = [report["initialKrw"]] + [day["equities"][key] for day in days]
        prices = pd.Series(values, index=dates.insert(0, dates[0]-pd.Timedelta(days=1)), dtype=float)
        if not all(math.isfinite(v) and v > 0 for v in prices):
            raise ValueError("양의 원화 평가액이 필요합니다.")
        returns = prices.pct_change(fill_method=None).iloc[1:]
        drawdown = -100 * qs.stats.max_drawdown(prices)
        sharpe = qs.stats.sharpe(returns, rf=0, periods=252) if returns.std() > 0 else None
        for name, reference in [("annualSharpe", sharpe), ("maxDrawdownPct", drawdown)]:
            value = metrics[name]
            if value is None and reference is None:
                continue
            if value is None or reference is None or not math.isclose(value, reference, abs_tol=1e-8):
                raise ValueError(f"{key} {name}: {value} / QuantStats {reference}")
    print(f'{len(days)}거래일 · {len(report["variants"])}개 장부의 샤프·낙폭 일치')


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as source:
        check(json.load(source))
