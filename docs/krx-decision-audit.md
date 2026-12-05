# 한국 주식 판정 사후 감사

`npm run kr:audit`는 원장의 변경·유지·보류를 빠짐없이 분류합니다. 근거 파일이 없으면 시세 기반 성과는 미채점으로 남습니다. 검증한 로컬 자료는 `npm run kr:audit -- evidence.json`으로 전달합니다. 모의 평가용이며 실주문이나 실제 체결 기록을 생성하지 않습니다.

- **판단 직후 기준**(`afterDecision`): 원장 기록 시각보다 나중에 시작한 같은 날의 첫 완결 30분 구간 중 시가 공급량과 가격이 확인된 구간을 사용합니다. 앞 시간의 자료가 없으면 더 늦은 시각을 최초라고 가정하지 않습니다. 참여율로 최소 한 주가 가능함을 확인하는 기준이며 전부 체결됐다고 가정하지 않습니다.
- **익일 기준**(`nextSessionOpen`): 다음 검증 거래일 시가를 비교 기준으로 사용합니다. 이는 실제 체결 수량을 증명하지 않습니다. 두 기준 모두 각자의 시작 거래일부터 평가 기간의 마지막 거래일 종가까지 평가하며, 당시 고정한 왕복 비용을 적용합니다.
- **유지·보류**: 변경하지 않은 행을 표시합니다. 당시 검토권과 점검 시세 ID·비용에 연결해서 저장한 비교 대안이 있는 경우만 유지와 비교합니다. 유리한 보류는 양수, 놓친 기회는 음수입니다. 지금 알고 있는 점수를 과거 판단에 소급 적용하지 않습니다.
- **기업행사**: 출처가 확인된 기업행사 조회 범위와 일관된 가격 기준이 필요합니다. 명시된 분할은 일관된 분할 수정주가인 경우만 다룰 수 있습니다. 그 외 기업행사, 공급처의 가격 기준 혼용, 설명되지 않은 큰 가격 단절, 앞선 종가 누락은 미채점입니다. 일봉 거래량은 시가 공급량으로 바꾸지 않습니다.
- `portfolioBps`는 최초 비중 차이에 모델 가격 변화를 적용한 가정상 차이입니다. 겹친 회차를 더해 실현 수익으로 간주하지 마세요.

## 검증 자료 형식

필수 최상위 필드:

| 필드 | 의미 |
| --- | --- |
| `version: 1`, `market: "KRX"` | 파일 형식 |
| `asOf` | 해당 자료로 완결을 확인한 날짜·시각. 시간대 포함, 현재보다 미래일 수 없음 |
| `participationBps` | 시가 공급량 참여율 1~1,000bp |
| `calendar` | `{source, complete:true, from, through, sessions}`. 모든 평일은 `{"YYYY-MM-DD": {open:"09:00",close:"15:30"}}` 또는 휴장 `null`로 명시. `from`, `through`는 포함 |
| `stocks` | 종목코드별 `{source, basis, intraday, daily}` |

종목의 `basis`는 `{kind:"raw" | "adjusted", id, actions}`입니다. 수정주가는 `adjustment:"split-adjusted"`도 넣습니다. `actions`는 `{source, from, through, complete:true, events}`이며, 출처를 확인해 조회한 실제 기간만 넣습니다. `events`의 행은 `{day, type:"split" | "reverse-split" | "other"}`입니다. 미확인 기간을 빈 이벤트 전체 확인으로 입력하지 마세요. 외부 제공자가 원시·수정 시세 여부를 명시하지 않은 OHLCV만으로는 채점할 수 없습니다.

- `intraday` 행: `{at,closeAt,open,close,openVolume,halted,corporateAction,basisId}`. 시간대가 있는 30분 완결 봉, 실제 시가에서 관측된 공급 수량과 두 개의 불리언을 전달합니다.
- `daily` 행: `{day,open,close,volume,halted,corporateAction,basisId}`. 완결 일봉만 전달합니다. 평가 중간 거래일과 첫 진입 전 거래일 종가도 필요합니다.
- 출처와 확인 범위는 자료 준비자가 제공하는 증거입니다. 이 프로그램이 외부 자료를 대신 인증하거나 수치를 추정하지 않습니다.

## 유지·보류 대안

검토권에 포함된 유지·보류 행에만 `auditAlternative`를 남깁니다. 예: `{"targetBps":500,"horizonSessions":1,"roundTripCostBps":20,"reason":"당시 검토했지만 채택하지 않은 편입안","origin":"krx:price:005930"}`. 목표 비중은 그 대안의 가정일 뿐이며 결과 행의 실제 `targetBps`를 바꾸지 않습니다. `origin`과 비용은 원본 점검과 일치해야 합니다. 원장에 대안이 기록되지 않은 과거 행은 미채점으로 남습니다.
