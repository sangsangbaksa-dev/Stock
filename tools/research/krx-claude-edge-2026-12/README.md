# 2026-12 공시·실적 사건 재현 스크립트

[docs/krx-claude-edge.md](../../../docs/krx-claude-edge.md)의 숫자를 다시 만드는 스크립트입니다. 앱 실행 경로에는 연결되지 않습니다.

- 원자료: 공개 저장소 `Horororong/quant-marcap-runner`의 `data/krx_equities/yearly/marcap-YYYY.parquet`, `data/financials/full_history/*.csv.gz`, `data/financials/recent_batches/*.csv.gz`. 이 저장소에는 원자료를 올리지 않습니다. 이용 조건은 원 저장소에서 확인하세요.
- 원자료는 `/tmp/data/qmr/`, 작업 폴더는 `/tmp/research/`입니다. 먼저 [krx-replay-2026-12](../krx-replay-2026-12/README.md)의 `build_panel.py`로 패널을 만들고 그 폴더의 `basket_bt.py`를 `/tmp/research/`에 복사해 두세요(자료 정리 부분을 읽어 씁니다).
- 필요: Python 3.11+, `pandas`, `pyarrow`, `numpy`. 검산은 `../krx-replay-2026-12/gate.mjs`, `pbo.mjs`를 씁니다.

```bash
python3 -I build_fin.py        # OpenDART 분기 재무에서 영업이익·순이익·매출 추출 → fin_raw.pkl
python3 -I earn_events.py      # 분기 3개월 값, 전년 동기 대비 변화, 접수일 → earn_events.pkl
python3 -I earn_study.py       # 실적 서프라이즈 5분위 사건연구 → earn_study.pkl
python3 -I earn_port.py        # 5분위·1분위 보유 포트폴리오 (20·60일, 비용 포함)
python3 -I dilution.py         # 신주 상장(+1%)·소각(−0.5%) 사건연구
python3 -I filtered_index.py   # 시총 바스켓 + 희석 제외·1분위 제외·소각 가중 → filtered_nav.json
node ../krx-replay-2026-12/gate.mjs /tmp/research/filtered_nav.json @10 base_top50@10
node ../krx-replay-2026-12/pbo.mjs /tmp/research/filtered_nav.json @10
```
