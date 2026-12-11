# 2026-12 2차 엣지 검증 재현 스크립트

[docs/krx-season-edge.md](../../../docs/krx-season-edge.md)의 숫자를 다시 만드는 스크립트입니다. 앱 실행 경로에는 연결되지 않습니다.

- 원자료와 패널은 [krx-replay-2026-12](../krx-replay-2026-12/README.md)와 같습니다. `build_panel.py`로 `/tmp/research/panel.pkl`을 만들고 그 폴더의 `basket_bt.py`를 `/tmp/research/`에 복사하세요. `lib.py`가 그 정리 부분을 읽어 씁니다.
- 원자료는 이 저장소에 올리지 않습니다. 필요: Python 3.11+, `pandas`, `pyarrow`, `numpy`.
- 이 폴더 안에서 실행하세요(`lib.py`를 상대 경로로 읽음).

```bash
python3 -I fin_bs.py          # 사업보고서 자본총계·자본금·영업이익·순이익 → fin_bs.pkl
python3 -I distress.py        # 자본잠식·3년 연속 적자·늦은 제출 사건연구 (2절)
python3 -I riskmgmt.py        # 리밸런싱 주기·추세 필터·지속형 낙폭 차단기 (3절) → riskmgmt_nav.json
python3 -I circuit_variant.py # 하루 하락·연속 하락 뒤 5일만 쉬기
python3 -I circuit_newonly.py # 낙폭 구간에 새 종목만 보류
node ../krx-replay-2026-12/gate.mjs /tmp/research/riskmgmt_nav.json _top50@rm M_top50@rm
node ../krx-replay-2026-12/pbo.mjs /tmp/research/riskmgmt_nav.json @rm
python3 -I exdiv.py           # 배당락 ±10일 날짜별 수익
python3 -I exdiv_trade.py     # 소형주 동일가중 거래, 다른 달 같은 자리와 비교 (1절)
python3 -I exdiv_pick.py      # 열 종목 선택 규칙·무작위 열 종목·슬리피지·하루 늦은 진입
python3 -I exdiv_pre.py       # 배당락 전 5·10일
python3 -I exdiv_index.py     # 코스닥·코스닥150·코스피200 지수
python3 -I exdiv_size.py      # 무작위 N종목(10~100) 하위 5%, 급변 종목 제외 비교
python3 -I exdiv_proxy.py     # 전일 거래대금으로 적격을 골라도 같은지
```
