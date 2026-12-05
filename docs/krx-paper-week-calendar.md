# 근거가 있는 달력에서 다음 5거래일 고르기

한국시간으로 **아직 개장하지 않은 첫 회차부터 온전한 5거래일**을 선택합니다. 정규 평일을 자동 개장으로 보거나, 토요일을 자동 휴장으로 채우지 않습니다. 현재일이 개장 시각과 같거나 이미 지났으면 그날 전체를 제외합니다. 출력은 모의 검증 계획이며 시장이 실제 열렸다는 증거나 Windows 예약 등록이 아닙니다.

## 준비할 로컬 자료

달력 편집자 또는 기존의 허가된 데이터 파이프라인이 일자별 개폐장 표를 한 번 제공합니다. 매 회차나 다음 다섯 날짜를 사람이 다시 선택할 필요는 없습니다. 이 도구가 거래소에서 일정을 가져오거나 PDF 내용을 판독해 주는 것은 아닙니다.

- `달력.json`: `version:1`, `kind:"krx-local-calendar-dossier"`, `source:"operator-archive"` 또는 `"synthetic"`, `capturedAt`(원본 확인이 끝난 UTC ISO 시각), `sources`, `days`. UTC 시각은 밀리초와 Z를 포함합니다.
- `sources`: 각 항목에 `id`, `publisher`, `url`, `sha256`, `observedAt`, `coversFrom`, `coversThrough`. 운영 자료는 해당 **거래소 공지인지** 확인 후 발행사를 `KRX`로 기록하고 공개된 해당 문서의 HTTPS 주소와 날짜 범위를 지정합니다. 같은 거래소 도메인이라도 개별 회사의 공시가 거래소 일정 공지를 대신하지 않습니다. 합성 예제는 `publisher:"fixture",url:null`입니다.
- `원본문서폴더/<id>.bin`: 위 SHA-256이 가리키는 문자 재인코딩·PDF 변환 전 **원본 바이트**입니다. 도구는 주소를 열지 않습니다. 문서 1개당 16 MiB, 총 32 MiB까지입니다. 로컬 해시는 저장된 파일의 일치 여부만 나타내며 발행기관의 서명, 내용 해석의 정확성 또는 이용허가를 보증하지 않습니다.
- `days`: 한국 날짜별로 아래 모양 중 하나를 둡니다. 같은 날짜를 두 번 쓸 수 없고 참조 자료가 그 날짜도 포함해야 합니다. 오늘부터 5번째 거래일까지 하나라도 빠졌거나 불확실하면 생성하지 않습니다. 휴장일도 참조가 있어야 합니다. 특별 개폐장은 확인한 30분 단위로 명시합니다. 현재 재현기가 지원하지 않는 단위는 반올림하지 않습니다.

```json
[
  {"day":"2026-12-04","state":"open","open":"09:00","close":"15:30","refs":["calendar-a"]},
  {"day":"2026-12-05","state":"closed","refs":["calendar-a"]},
  {"day":"2026-12-07","state":"unknown","refs":[]}
]
```

위는 **형식만** 보이는 불완전한 예시입니다. 12월 6일이 없고 7일이 미확인이라 그대로 넣으면 중단합니다. 달력·원본이 상충하면 어느 쪽도 임의 선택하지 말고 `unknown`으로 남기세요.

## 1회 생성

```powershell
node scripts/krx-paper-week-calendar.mjs .\달력.json .\원본문서 .\새계획 paper-run-01 paper-inbox --grace-hours=24
```

`새계획` 폴더는 아직 없어야 합니다. `plan.json`은 기존 `kr:paper-week`가 확인하는 정확한 형식이고, `selection.json`은 한국 기준일, 채택·휴장·이미 개장한 날짜, 근거 ID와 해시를 기록합니다. 화면에 나온 `manifestSha256`은 실제 출력 파일의 바이트 해시입니다. 5번째 폐장 후 정한 시간(1~168시간, 기본 24시간)에 근거 접수를 마감합니다.

합성 입력만 테스트 시각을 `--fixture-as-of=2026-12-03T16:00:00.000Z`처럼 고정할 수 있습니다. 운영 입력에서는 시각 덮어쓰기를 거부합니다. 실패한 자료는 수정한 뒤 **새 출력 폴더**로 다시 생성합니다. 이 명령은 시세 조회, 모형 호출, 예약 활성화, 모의 또는 실제 주문을 하지 않습니다.

개발 시에는 `buildKrxPaperWeekFromCalendar({dossierBytes,documentBytesById,weekId,evidenceDirectory,asOf,afterCloseHours})`를 사용합니다. `documentBytesById`의 키는 자료 ID이고 값은 바이트 배열입니다. `node --test test/krx-paper-week-calendar.test.js`에 휴장, 금요일 지연개장, 한국 자정, 원본 변경, 개장 직전·직후 및 기존 계획 보호 사례가 있습니다.
