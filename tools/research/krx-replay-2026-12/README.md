# 2026-12 KRX 일봉 재현 스크립트

[docs/krx-event-guard.md](../../../docs/krx-event-guard.md)의 숫자를 다시 만드는 스크립트입니다. 앱 실행 경로에는 연결되지 않습니다.

- 원자료: 공개 저장소 `Horororong/quant-marcap-runner`의 `data/krx_equities/yearly/marcap-YYYY.parquet` (FinanceData/marcap 형식, 상장폐지 종목 포함). 이 저장소에는 원자료를 올리지 않습니다. 이용 조건은 원 저장소에서 확인하세요.
- 경로는 고정돼 있습니다. 원자료를 `/tmp/data/qmr/data/krx_equities/yearly/`에 두고 작업 폴더는 `/tmp/research/`를 씁니다.
- 필요: Python 3.11+, `pandas`, `pyarrow`, `numpy`. 검산은 Node로 `public/krx-quant-stats.js`를 그대로 부릅니다.

```bash
python3 -I build_panel.py           # 일별 패널 만들기 (2012~2026)
python3 -I basket_bt.py             # 참고 바스켓 6개 규칙, 비용 두 가지
node gate.mjs /tmp/research/basket_nav.json @10 V0_turnover@10   # DSR·부호뒤집기·워크포워드
python3 -I events_ew.py             # 급변 사건연구 (같은 날 적격 종목 동일가중 대비)
python3 -I events_size.py           # 시총 상위 200 / 나머지
python3 -I lag.py                   # 사건 뒤 1~10거래일 진입
python3 -I voltarget.py             # 변동성 목표 덧씌우기 (기각)
python3 -I basket_bt2.py            # 2차: 규칙 8개 (과열 회피·1개월 반전 추가) → basket_nav2.json
node pbo.mjs /tmp/research/basket_nav2.json @10                    # 백테스트 과적합 확률(CSCV)
python3 -I gbdt3.py                 # 2차: 그래디언트 부스팅 5일 예측, 연도별 워크포워드 (lightgbm, scikit-learn 필요)
```

`lag.py`, `events_*.py`는 `basket_bt.py`의 앞부분(자료 정리)을 그대로 읽어 씁니다.

CSCV는 구간별 중심화 분산을 합쳐 계산합니다. 어느 분할의 학습·평가 전략이라도 샤프 비율이 정의되지 않으면 `available:false`와 `invalidSplits`를 출력하며, 누락된 순위를 0으로 대체해 과적합 확률을 만들지 않습니다. 실제 투자 성과나 주문 승인을 뜻하지 않습니다.

관문·CSCV CLI는 모든 비교 전략과 기준 바스켓의 날짜 배열이 정확히 일치하고, 중복 없는 오름차순 실제 날짜와 양의 유한 NAV가 있을 때만 계산합니다. 누락·이동·서로 다른 기간은 오류로 중단하며 위치 기준으로 수익률을 짝짓지 않습니다.
