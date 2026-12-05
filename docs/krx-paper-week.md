# 한국장 5거래일 모의 검증

실제 계좌, 주문, Claude, 시세 서버에 접속하지 않는 검증입니다. 한 번 계획을 구성한 뒤 적법하게 확보한 로컬 입력이 저장되면 회차별 수동 검토 없이 검증합니다. 결과에는 모의 결과만 기록하며 증권사나 자산에 영향이 없습니다. 실제 주문은 증권사 앱에서 본인이 제출합니다.

```powershell
npm run kr:paper-week-demo
npm run kr:paper-week -- 계획.json
```

첫 명령만 실행하면 샘플을 임시 폴더에 생성하고 전부 지웁니다. 합성 결과를 실제 5거래일 운용으로 해석하지 않습니다.

## 한 번 지정할 계획

- `version: 1`, `kind: "krx-paper-week-plan"`, `weekId`: 영문 소문자·숫자·하이픈으로 만든 현재 운용 식별자.
- `calendar`: 한국거래소 공식 일정에서 고른 연속 5거래일. 날짜를 키로, 확인한 `{open, close}`를 값으로 넣습니다. 각각 한국시간 HH:00 또는 HH:30입니다. 휴장일을 거래일로 적지 않습니다. 로컬 검사는 날짜·일관성을 확인하지만 거래소 일정이나 데이터 사용 허가를 대신 인증하지 않습니다.
- `expiresAt`: 마지막 예정일의 장 마감 뒤이며 마감 후 7일 이내인 UTC ISO 시각. 그 시각 이후 처음 도착한 파일은 읽지도 계산하지도 않습니다.
- `evidenceDirectory`: KRX 로컬 폴더 아래에 있는 영문 소문자·숫자·하이픈만 사용한 입력 폴더 이름. 예: `paper-input`. 경로 구분자나 외부 URL을 넣지 않습니다.

같은 `weekId`의 계획은 시작 뒤 바꿀 수 없습니다. 설정이 달라지면 명확히 구분되는 새 운용을 사용합니다.

## Windows 예약

[5거래일 모의 예약 지침](krx-paper-week-windows-plan.md)으로 계획을 점검하고 등록합니다. 별도의 모의 실행만 예약합니다. 기존 시세·Claude 예약이나 증권 계좌는 바꾸지 않습니다.

## 거래일별 입력

입력 폴더에 해당 KST 날짜의 `YYYY-MM-DD.json`을 완성한 뒤 하나의 파일로 옮깁니다. 자동 작성자는 적법한 시세 수집·검증 과정을 별도로 준비해야 합니다. 현재 읽기 전용 KIS 캡처 검증은 별도 기능이며, 거래정지·기업행사·개장 유동성·독립 근거를 자동으로 만들어 주지 않습니다.

- `version: 1`, `kind: "krx-paper-week-day"`, `day`, `recordedAt`(장이 끝난 뒤 파일을 생성한 UTC ISO 시각), `source`(`synthetic` 또는 이용 권한을 별도로 확인한 로컬 자료 `authorized-local-capture`).
- `replay`: [바스켓 재현 입력](krx-paper-replay.md) 중 `initialKrw`, `feeBps`, `slippageBps`, `sellTaxBps`, `participationBps`, `snapshots`, `frames`만 포함합니다. 개장 거래량, 거래정지·기업행사 여부를 임의로 채우지 않습니다.
- `authorized-local-capture`에는 `snapshots`와 같은 순서, 같은 개수로 `entryProofs`가 필요합니다. 각 항목은 `version: 1`, `kind: "krx-paper-week-entry-proof"`, 원본 점검의 `checkedAt` UTC 시각과 원본 JSON 바이트의 `packetSha256`입니다. 해당 날짜·시각의 로컬 원본, 당시 바스켓, 검증된 직접 주권과 위험 상태를 대조합니다. 선물·파생상품·위험 경보·확인되지 않은 종목은 통과하지 않습니다. 원본과 맞는다는 뜻이지 자료 제공자가 서명했거나 외부 모델 이용을 허가했다는 뜻은 아닙니다.
- 30분봉은 개장부터 마감까지 빠짐없이 이어져야 합니다. 시세와 판단은 같은 날이어야 합니다. 마감이 지나기 전에는 파일을 읽지 않습니다. 누락·불일치·기업행사는 성과를 0으로 바꾸지 않고 입력 보류로 기록합니다.
- 5일이 통과하면 같은 원금·비용·표본으로 연속 모의 운용과 최초 보유 고정 비교를 다시 계산합니다. 둘 다 마지막 공통 종가와 검산을 확인했을 때만 완료입니다.

`paper-week-status.json`은 종목·금액·시세·자격증명 없이 회차별 입력 검증 결과만 담습니다. [Market Desk 운영 화면](https://stock-market-desk-phi.vercel.app/?view=ops)에는 이 파일만 불러옵니다. 별도의 `paper-weeks/<weekId>/paper-week-metrics.json`은 완료된 로컬 합계이며 수수료·세금·모의 평가·표본 종류 외 실제 계좌 내용이 없습니다. 개인 PC가 돌아가는지나 실수익은 이 파일로 확인할 수 없습니다.
