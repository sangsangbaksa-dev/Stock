# Market Desk

미국 주식 시장을 30분마다 확인하는 모의 분석 대시보드. 서버의 기본 감시 종목은 10개이며 스캔이 완료되면 종목별 토론 분류와 모의 판단을 게시합니다.

## Claude Desktop 구독으로 운영하기

Node.js 24와 Alpaca paper 계정의 시세 조회 키를 준비합니다. 로컬 `.env`에 `ALPACA_KEY`, `ALPACA_SECRET`을 저장한 후 프로젝트 폴더에서 실행합니다.

```sh
node --env-file=.env scripts/desktop-check.mjs
```

미국 정규장에 30분 간격으로 이 명령을 실행하세요. 예약하려면 사용자 컴퓨터에서 스케줄러를 별도로 설정해야 합니다. 뉴욕 시각 10:00과 해당 거래일 폐장 30분 전에 전체 검토가 가능하고, 다른 회차는 긴급 종목만 검토합니다. 모델 작업은 Claude Desktop의 Code에서 [CLAUDE.md](CLAUDE.md)를 따릅니다. 이 경로에서는 Anthropic API 키나 Vercel Cron이 필요하지 않습니다.

순수익률과 최대 낙폭을 동일비중 보유와 비교합니다. 독립 비교 모델을 생략한 회차에는 비교 JSON에서 `noDebate`를 생략하세요. 의도적으로 보유를 유지하기로 결정한 경우에만 `null`을 사용합니다. 사용량은 실제로 확인한 시각과 함께 입력하며 `usage.fableWeeklyPct`는 선택 항목입니다.

## 별도 과금 서버 API 실행 흐름

Sonnet 시세 점검, Fable 가설·뉴스 분석, Opus 독립 감사 → Fable 토론 선별 → Opus 종목별 토론·배심 또는 Fable 긴급 위험 점검 → Fable 최종 판단 → Opus 보고.

- Fable 선별기는 10종목에 대해 일반 토론, 긴급 직행, 토론 생략을 각각 출력합니다. 코드가 우선순위 기준으로 일반 토론 대상을 최대 5개로 제한합니다. 0개가 가능하며 해당 스캔에서 토론·배심 호출을 건너뜁니다.
- 긴급 직행은 최근 90분 이내에 확인된 관련 뉴스 출처 또는 최근 봉 대비 4% 이상 가격 변동이 있고 최신 시세를 확인한 경우에만 허용됩니다. 긴급 종목은 토론과 배심을 생략하되 Fable 위험 검토와 최종 판단을 거칩니다.
- 일반 토론 종목은 독립 배심원 3명 중 2명 이상이 같은 방향을 선택해야 최종 판단 대상으로 올라갑니다. 증거 검증, 뉴스, 전략 입력을 확인하지 못하면 모의 거래를 승인하지 않습니다.
- 최대 15회 생성 호출입니다. 모든 종목이 생략되면 5회만 호출합니다. Sonnet 4개, Opus 9개, Fable 6개 역할로 구성됩니다.

## 운영 설정

Vercel 프로젝트의 Production 환경 변수에 아래 이름을 등록하고 재배포합니다. 시세 키는 Alpaca의 paper 계정 키를 사용할 수 있으며 앱은 시장 데이터 API만 사용합니다. 시세 범위는 IEX 피드 기준입니다.

| 이름 | 용도 |
| --- | --- |
| ANTHROPIC_API_KEY | Messages API를 사용할 전용 Anthropic 워크스페이스 키 |
| ALPACA_KEY, ALPACA_SECRET | Alpaca 시세 API |
| UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN | 파이프라인 전용 Redis |
| CRON_SECRET | Vercel Cron 인증용 무작위 비밀값 |
| MONTHLY_MODEL_BUDGET_USD | 한국시간 기준 월간 모델 예약 한도. 예시 65 |
| WATCH_SYMBOLS | 서로 다른 미국 종목 정확히 10개를 쉼표로 구분. 생략 시 내장 10종목 |
| CLAUDE_SONNET, CLAUDE_OPUS, CLAUDE_FABLE | 선택 모델 ID. 변경 시 lib/teams.js 가격도 갱신 |

Vercel Hobby 기본 배포에는 Cron이 비활성화됩니다. Pro에서는 `vercel.cron.json`을 `vercel.json`으로 복사해 재배포하면 매시 00분과 30분 UTC에 실행합니다. Hobby에서 외부 스케줄러를 쓰려면 `*/30 * * * *`에 `GET https://<배포주소>/api/scan`을 호출하고 `Authorization: Bearer <CRON_SECRET>` 헤더를 등록합니다. GitHub Actions 예시는 `.github/workflows/market-scan.yml`에 있습니다. GitHub 예약 실행은 밀리거나 누락될 수 있습니다. 연결 전에 대시보드의 종목, 뉴스, 성과는 비어 있습니다. 운영 시 공개 상태 API에 모의 운용 성과와 모델 판정 요약이 표시되므로 개인 계좌 정보는 입력하지 마세요.

월 15만 원을 전체 운영비 상한으로 쓰려면 Vercel·시세·Redis 비용과 세금 및 환율 여유분을 먼저 차감한 뒤 USD 모델 예산을 지정하세요. 앱의 한도는 모델 호출을 승인하기 위한 보수적 예약액이며 실제 청구 합계와는 별개입니다. Anthropic 워크스페이스에도 별도로 지출 한도를 설정하세요. 실패한 모델 호출의 예약액은 차감 상태로 남고 각 30분 슬롯은 중복 재시도하지 않습니다.

## 확인

```sh
node build.mjs
npm test
```

`GET /api/status`는 연결과 최근 스캔 상태를 반환합니다. `GET /api/scan`은 Cron 비밀값이 있는 호출만 허용합니다.

## 모의 운용 수익

초기 가상 자본은 $10,000입니다. 최종 모의 판단은 종목별 매수·매도·유지와 목표 비중으로 기록합니다. 스캔에서 검토하지 않은 보유 종목은 매매하지 않습니다. 체결 시 최대 보유 10종목, 매수 종목별 목표 10%, 그룹별 목표 30%, 현금 최소 20%를 확인합니다. 주문 전체가 항상 체결되는 것은 아니며, 시장 가격 변동에 따라 실제 평가 비중이 달라집니다. 미분류 종목은 같은 그룹으로 묶습니다.

승인 시각 이후 열린 공통 30분봉 시가에 수수료 0.10%, 불리한 방향 슬리피지 0.05%를 더해 모의 체결합니다. 공통 봉이 24시간 내 없으면 시한이 만료됩니다. 기존 단일 배분 방식의 미체결 배분은 마이그레이션 시 취소되며 보유량과 자산 이력은 유지합니다. 분할·배당·환율·호가·세금은 미반영입니다.

## 뉴스와 대회 전략

뉴스는 Alpaca에서 관심 종목 관련 기사 제목과 출처를 최대 20건 조회합니다. 15분 지연 기준 최근 24시간 범위를 쓰며 기사 전문은 수집하지 않습니다. Fable이 기사 ID를 지정한 요약만 출처·시각과 함께 게시합니다. 데이터 제공 계약에서 외부 AI 처리와 요약 공개 허용 범위를 확인한 뒤 연결하세요. 뉴스 피드 또는 전략 검토용 일봉을 조회할 수 없으면 보류합니다. 새 30분봉으로 스캔할 때 두 데이터를 조회합니다.

전략 에이전트는 대회 성적과 별도로 공개된 매매 방식만 검토합니다. Martin Luk의 주봉 구조·돌파와 Oliver Kell의 일봉 이동평균 눌림목을, 완료된 일봉·주봉 및 뉴스 검토 결과에 대조합니다. 대시보드의 2025년 USIC 상위 10명은 참가자 성적 참고표입니다. 그대로 재현한 실전 규칙이나 백테스트 결과가 아닙니다.

## Claude Desktop 결과 불러오기

대시보드의 **Claude 결과 불러오기**에서 버전 1 JSON을 선택하면 결과를 브라우저에 저장합니다. 루트 키는 `version`, `state`, `checkedAt`, `rows`이며, 선택 키는 `nextAt`, `lastSuccessAt`, `lastChange`, `usage`, `comparison`입니다. 구조와 안전 규칙은 Claude Desktop 운영 지침의 결과 내보내기 절을 참고하세요.

전략 비교는 같은 10종목, 최초 체결일, 초기 $10,000, 동일 원가에서 시작합니다. 10종목을 각각 8%로 시작해 동일비중 보유 전략은 초기 보유량을 유지합니다. 두 AI 전략은 직접 기록한 독립 판정 이후 첫 공통 시가에서만 목표 비중으로 조정합니다. 수수료 0.10%, 불리한 슬리피지 0.05%를 동일하게 적용합니다. 업로드하지 않은 데이터와 사용량은 표시하지 않습니다.

실제 서버 예약을 켠 뒤 `SCAN_SCHEDULED=true`를 지정하면 다음 30분 희망 슬롯을 표시합니다. 외부 스케줄러의 실행 성공 여부는 마지막 상태와 별도로 확인하세요.

## Windows: Claude 구독 터미널 자동 실행

개인 PC에서 공식 Claude Code에 구독 계정으로 로그인하여 모의 분석을 돌릴 수 있습니다.
이 경로는 Anthropic Messages API·Vercel Cron·Redis를 호출하지 않습니다. Alpaca 시세 키는 여전히 필요합니다.

1. Node.js 24 및 최신 [Claude Code 네이티브 버전](https://code.claude.com/docs/en/setup)을 설치합니다.
   PowerShell에서 `claude auth login`을 실행하고 Claude 구독 계정으로 로그인합니다. Console 로그인이 아닙니다.
   `claude auth status --text`로 확인한 뒤, 추가 과금을 막으려면 Claude 설정 → Usage에서 추가 사용량을 꺼 둡니다.
2. `(Get-Command claude.exe).Source`로 공식 실행 파일의 전체 경로를 확인합니다.
   저장소의 로컬 `.env`에 다음 항목을 입력합니다. 키와 파일은 Git에 올리지 않습니다.

   ```dotenv
   ALPACA_KEY=...
   ALPACA_SECRET=...
   MARKET_DESK_CLAUDE="C:/Users/USER/.local/bin/claude.exe"
   ```
3. 모의 계좌의 현재 비중은 [CLAUDE.md](CLAUDE.md)의 `positions.json` 절에 따라 입력합니다.
   이 스크립트는 실계좌 조회나 주문을 하지 않고 현재 비중 파일도 수정하지 않습니다.
   비중 파일이 없거나 일봉·시세가 부족하면 비중 변경은 보류합니다.
4. PowerShell에서 저장소로 이동해 실행합니다.

   ```powershell
   node --env-file-if-exists=.env scripts/subscription-run.mjs
   ```

   Windows 작업 스케줄러에서 같은 Windows 사용자로 위 명령을 등록합니다.
   **프로그램**은 `(Get-Command node.exe).Source`, **인수**는 `--env-file-if-exists=.env scripts/subscription-run.mjs`,
   **시작 위치**는 Stock 저장소 전체 경로입니다. 매시 02분과 32분에 실행하도록 설정하고,
   이미 실행 중이면 새 인스턴스를 시작하지 않도록 지정합니다. 기존 Desktop 점검 스케줄이 있다면
   이 실행으로 교체하세요. 두 경로는 중복 점검을 막기 위해 같은 슬롯 파일을 씁니다.
   실제 스케줄 실행을 확인한 뒤에만 `.env`에 `DESKTOP_CHECK_SCHEDULED=true`를 설정합니다.

정규장 30분봉을 점검하고 주요 이벤트 또는 지정된 브리핑 슬롯에서만 Claude를 실행합니다.
구독 인증 실패, 한도·시간 초과, 응답 검증 실패 시 그 슬롯에서는 비중 변경 없이 끝나며,
유료 API로 전환하지 않습니다. 다음 슬롯에서 다시 점검합니다. 아직 잠겨 있거나 꺼진 PC에서는 자동으로 실행된다고 가정하지 마세요.
출력의 `file`은 `.market-desk/<날짜>/<슬롯>.result.json`이며 대시보드의 **Claude 결과 불러오기**에서 선택합니다.
기존 서버 API 경로는 별도이며, 구독 전용 운영 시 서버 쪽 스캔 예약은 켜지 않습니다.
