# KIS 공식 분봉 한 구간 보관하기 (선택)

이 기능은 기본적으로 꺼져 있습니다. **한국투자증권 공식 일별 분봉 조회 한 종류만** 지원합니다. 모의 분석 자료를 개인 PC에 보관하며, 예약 점검·대시보드·Claude·모의 체결로 자동 전달하지 않습니다. 실제 계좌 잔고, 주문, OAuth 발급·갱신 코드가 없습니다.

## 호출하지 않고 먼저 확인

`node scripts/krx-kis-readonly-capture.mjs plan <종목> <YYYY-MM-DD> <HH:mm>`은 인터넷도, 개인 키도 쓰지 않습니다. 날짜·시각은 한국시간입니다. 종료된 30분 구간의 시작 표시를 씁니다. 예를 들어 09:00은 09:00~09:29의 분 표시입니다. 이 명령은 시장 개장 여부나 해당 종목의 투자 적격성을 증명하지 않습니다.

실제 읽기 모드의 주소는 `https://openapi.koreainvestment.com:9443/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice`, 메서드는 GET, TR은 `FHKST03010230`으로 고정됩니다. [한국투자증권 공식 분봉 예제](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_time_dailychartprice/inquire_time_dailychartprice.py)가 실전 계좌 환경을 설명하므로 이 경로를 모의 서버에서 지원한다고 가정하지 않습니다. **실전 도메인을 사용하는 시세 조회**와 **실제 증권 주문**은 다른 일입니다.

## 허가를 확인한 PC에서만 선택

먼저 [한국투자증권 개발자센터](https://apiportal.koreainvestment.com/apiservice)에서 개인 계정과 시세 계약이 이 용도의 자동 조회·로컬 보관을 허용하는지 확인하세요. 공개 예제나 API 키가 있다는 사실만으로 허가가 생기지는 않습니다. 허가 번호, 토큰을 채팅에 쓰거나 저장소·대시보드에 올리지 마세요. 확인되지 않았으면 위의 `plan`이나 [합성 파일 검사](krx-kis-capture.md)까지만 실행하세요.

개인 홈의 `.market-desk-private/kis-quotes/`를 만들고 현재 계정만 접근하도록 보호합니다. Windows는 해당 디렉터리 및 파일의 실제 ACL을 운영자가 확인해야 합니다. POSIX에서는 디렉터리 0700, 개인 파일 0600을 요구합니다. 이 폴더는 Stock 작업 폴더, 공유/동기화 드라이브 밖의 로컬 디스크에 두세요. `.env`, 저장소의 피드 허가 파일, 계좌번호, 잔고 조회용 키 설정을 읽지 않습니다.

| 파일 | 형식 |
|---|---|
| `authorization.json` | `version: 1`, `provider: "kis-openapi"`, `scope: "domestic-minute-local-paper-analysis"`, `symbols`: 허용된 국내 종목코드 배열(1~20개), `validFrom`·`validThrough`: 허가된 한국 날짜 범위, `authorizationRef`: 실제 확인한 문서·계약 참조, `externalModel: false`, `orders: false`. 요청일과 데이터 날짜가 모두 범위 안이어야 함. |
| `credential.json` | `version: 1`, `provider: "kis-openapi"`, `appKey`, `appSecret`, `accessToken`: 기존 개인 시세 자격, `expiresAt`: 공급자가 제시한 만료 시각을 변환한 UTC ISO 문자열(밀리초 포함). 추가 필드는 승인하지 않음. |

[한국투자증권 OAuth 안내](https://apiportal.koreainvestment.com/apiservice)는 일반 개인 접근 토큰의 1일 유효기간을 안내합니다. 이 클라이언트는 남은 시간이 **30초 초과, 24시간 이하**라고 기록된 기존 토큰만 사용합니다. 실제 효력을 로컬 시각만으로 확인할 수는 없습니다. 오류·만료 시 다른 자격을 찾거나 토큰을 발급하지 않습니다. 이 경로만으로 닷새 실시간 무인 수집이 보장되지 않습니다. 저장된 자료나 합성 입력의 닷새 모의 검증에는 토큰이 필요하지 않습니다.

## 실제 캡처 한 번

```text
node scripts/krx-kis-readonly-capture.mjs capture <종목> <YYYY-MM-DD> <HH:mm> --use-authorized-kis
```

- 허가된 경우에만 GET 한 번을 시도합니다. 방향 전환·다른 호스트·재시도·주문·외부 모델 공유가 없습니다. KIS가 오류를 반환하면 응답 본문과 자격 값은 출력하지 않습니다.
- `captures/YYYY-MM-DD/<종목>-<HHmm>.json`에 요청 인수, 수신 시각, 지정한 구간의 분봉 필드만 새 파일로 남깁니다. 표준출력에는 종목·날짜·상태·분 개수만 표시합니다. 일부 분만 왔다면 `incomplete`(종료 2)로 저장하고 가격을 만들어 채우지 않습니다. 기존 파일은 덮어쓰지 않습니다.
- 같은 구간을 다시 요청하면 기존 파일을 검증해서 돌려주고 네트워크를 사용하지 않습니다. 응답을 못 받은 경우에도 시도 사실은 로컬에 남습니다. 이 도구의 추가 제한은 전체 요청 간 최소 2초, 한국 날짜당 최대 260회, 같은 구간은 최소 5분 간격으로 총 2회까지입니다. 자동 재시도는 없으며, 이 숫자가 공급자 허용량을 뜻하지 않습니다. 서비스에서 더 엄격하게 제한하면 중단합니다.
- 이 폴더는 기존 Naver 시세·뉴스 허가와 무관합니다. [5거래일 입력 감사](krx-paper-input-audit.md), 거래일 벤치마크, 전 거래일 일봉, 뉴스, 기업행사, 시가 체결량 또는 독립 공시 근거를 대신하지 않습니다.

### 공백 또는 날짜 경계가 생기면

부분 자료를 한 번 저장하면 이후 호출은 그 **불완전한 원본 그대로** 돌려줍니다. 누락 분을 0으로 메우거나 새 데이터로 대체해 완전한 회차로 표시하지 않습니다. 별도로 적법하게 보관한 같은 구간의 다른 페이지가 있다면 오프라인 입력의 `pages`에 함께 넣어 대조할 수 있습니다. 동일 분의 체결량·가격이 다르면 합산하지 않습니다.

허가 만료와 요청 횟수는 UTC 날짜가 아니라 **한국 날짜**로 판정합니다. API 호출이 성공했더라도 응답 수신 전에 한국 날짜가 바뀌어 허가가 끝나면 파일을 남기지 않습니다. 이미 저장된 파일을 보관·재사용할 수 있는 기간 또한 실제 계약에 따르며, 오프라인 검사는 그 권한을 확인하거나 연장하지 않습니다.
