"""Check a Market Desk research-summary JSON against QuantStats 0.0.86 offline."""
from datetime import date
import json
import math
import sys

EXPECTED_BOOKS = {f"{strategy}-{cost}" for strategy in ("fixed", "momentum", "matched", "filtered") for cost in (1, 2)}


def positive_amount(value):
    return type(value) in (int, float) and 0 < value <= 1e15


def validate_shape(report):
    if not isinstance(report, dict) or report.get("kind") != "paper-research":
        raise ValueError("Market Desk 모의 연구 결과 파일이 아닙니다.")
    variants = report.get("variants")
    if not isinstance(variants, dict) or set(variants) != EXPECTED_BOOKS:
        raise ValueError("기본·모멘텀·대조군·필터의 1배/2배 비용 장부 8개가 필요합니다.")
    for metrics in variants.values():
        if not isinstance(metrics, dict) or not {"annualSharpe", "maxDrawdownPct"} <= metrics.keys():
            raise ValueError("장부별 샤프·낙폭 기록이 필요합니다.")
        for value in (metrics["annualSharpe"], metrics["maxDrawdownPct"]):
            if value is not None and (type(value) not in (int, float) or not -1e15 <= value <= 1e15):
                raise ValueError("검산 지표는 유한한 숫자 또는 미산출 값이어야 합니다.")
    days, holdout = report.get("dailyMarks"), report.get("holdout")
    if not isinstance(days, list) or not days or not isinstance(holdout, dict):
        raise ValueError("평가 구간과 일별 공통 종가가 누락됐습니다.")
    if (type(holdout.get("sessions")) is not int or holdout["sessions"] != len(days)
            or type(holdout.get("commonFrames")) is not int or holdout["commonFrames"] != len(days)):
        raise ValueError("공통 종가 수가 평가 구간과 일치하지 않습니다.")
    if not positive_amount(report.get("initialKrw")):
        raise ValueError("초기 원화 평가액이 유효하지 않습니다.")
    stamps = []
    for day in days:
        mark = day.get("equities") if isinstance(day, dict) else None
        if not isinstance(mark, dict) or set(mark) != EXPECTED_BOOKS or not all(map(positive_amount, mark.values())):
            raise ValueError("모든 거래일에 장부 8개의 유효한 원화 평가액이 필요합니다.")
        stamp = day.get("date")
        try:
            if not isinstance(stamp, str) or date.fromisoformat(stamp).isoformat() != stamp:
                raise ValueError()
        except ValueError:
            raise ValueError("날짜는 YYYY-MM-DD 형식이어야 합니다.") from None
        if stamps and stamp <= stamps[-1]:
            raise ValueError("날짜가 중복되거나 순서가 맞지 않습니다.")
        stamps.append(stamp)
    if (stamps[0], stamps[-1]) != (holdout.get("start"), holdout.get("end")):
        raise ValueError("첫째·마지막 거래일이 평가 구간과 일치하지 않습니다.")
    return stamps


def check(report):
    stamps = validate_shape(report)
    import pandas as pd
    import quantstats as qs

    days = report["dailyMarks"]
    dates = pd.to_datetime(stamps)
    for key, metrics in report["variants"].items():
        values = [report["initialKrw"]] + [day["equities"][key] for day in days]
        prices = pd.Series(values, index=dates.insert(0, dates[0]-pd.Timedelta(days=1)), dtype=float)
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
