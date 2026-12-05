# Windows에서 Market Desk 자동 관찰 운영

이 작업은 한국 주식 시세 확인, 조건을 충족한 경우에만 Claude 관찰, 규칙 대체, 결과 저장과 회차 누락 진단을 연결합니다. 브라우저가 꺼져 있어도 PC에 로그인해 있고 PC가 깨어 있으면 동작합니다. **증권사에 주문하거나 실제·모의 비중을 자동 변경하지 않습니다.**

## 실데이터를 켜기 전

기존 시세·뉴스 경로에는 네이버 증권 주소가 포함되어 있습니다. [네이버의 공식 자동화 접근 정책](https://policy.naver.com/policy/disclaimer.html)은 명시적 허용, 적법한 공식 API 또는 문서상 허용 범위 등을 요구합니다. 공개적으로 열리는 주소라는 사실만으로 자동 조회가 허용되지는 않습니다. 이 저장소에는 자동 이용 허가나 라이선스가 포함되어 있지 않습니다.

- 허가를 확인하기 전에는 실제 시세·뉴스 자동 요청을 보내지 않습니다. 설치와 예약 상태 확인, 모의 파일 검증은 실제 데이터 공급자 없이 진행할 수 있습니다. 운영 기록에는 `feed-blocked`가 남습니다. 이미 보관한 적법한 모의 입력은 `npm run kr:auto -- --rules-only <점검파일.json>`으로 시세원·Claude 호출 없이 검증할 수 있습니다.
- 현재 코드가 쓰는 기존 경로 자체의 자동 이용을 허가받았다면 운영 PC에만 `.market-desk/kr/feed-access.json`을 둡니다. 필드는 `version`(1), `provider`(`naver-stock`), `scope`(`automated-quotes-and-news-analysis`), `authorizationRef`(실제 허가 문서 참조 번호), `validThrough`(마지막 허용 한국 거래일의 날짜), `claudeUseApproved`(외부 모델 처리까지 명시적으로 허용된 경우에만 true)입니다. 임의 값을 적는 것은 허가를 대신하지 않습니다. 이 파일을 공개 저장소에 올리지 않습니다.
- 허가된 공식 시세 API로 바꾸는 경우 해당 제공자의 계약에 맞게 연결해야 합니다. 별도의 자동주문은 이 기능에 없으며, [KRX 정보이용 정책](https://data.krx.co.kr/inc/datasale/Market%20Data%20Usage%20Polices_ko.pdf#page=8)에서 실시간 자료의 자동주문 생성 용도가 별도로 분류됩니다.

## 한 번만 등록

1. 일반 Windows 계정으로 Stock 로컬 저장소를 최신화하고 Node.js 24로 `npm ci`를 실행합니다. 공유 드라이브 대신 로컬 디스크에 저장소와 `MARKET_DESK_DIR`을 둡니다. 기존에 시세 전용이나 자동 관찰 예약이 있으면 그 예약을 먼저 비활성화하고 진행 중인 실행이 종료됐는지 확인합니다.
2. 규칙 관찰만 할 때는 `.env`의 `KRX_AUTO_ENABLED`를 꺼 둡니다. Claude 관찰을 켜는 경우만, 같은 Windows 계정에서 공식 Claude Code 구독에 로그인하고 [README의 설정](../README.md#windows-개인-pc의-claude-자동-관찰)을 따릅니다. 추가 사용량 결제나 API 대체는 켜지 않습니다.
3. Stock 폴더의 PowerShell에서 다음을 실행합니다. 이미 같은 이름의 작업이나 같은 폴더에서 직접 실행하는 기존 Market Desk 작업이 발견되면 덮어쓰지 않습니다. 작업 스케줄러가 다른 위치에 등록된 기존 예약까지 찾는 것은 아니므로 1번을 생략하지 마세요.

```powershell
.\scripts\krx-schedule.ps1 -Mode Plan
.\scripts\krx-schedule.ps1 -Mode Install
.\scripts\krx-schedule.ps1 -Mode Status
```

- 등록은 현재 로그인 계정, 최소 권한으로 수행합니다. 암호나 구독 토큰을 예약에 저장하지 않습니다. 매시 02분과 32분에 시작하며, 절전 상태를 깨우거나 로그아웃 중에 실행하거나 놓친 회차를 몰아서 실행하지 않습니다.
- 스크립트 실행이 Windows 정책에 막히면 정책을 우회하지 말고 작업 스케줄러에서 `-Mode Plan`과 같은 실행 파일·인수·폴더를 등록하세요. 프로그램은 Node.js 24, 인수는 `--env-file-if-exists=.env scripts/krx-schedule.mjs`입니다.
- 등록 후 첫 예약이 실행되면 `-Mode Status`의 마지막·다음 실행 시각과 아래의 로컬 기록을 모두 확인합니다. 작업을 끄려면 Windows 작업 스케줄러에서 `MarketDesk-KRX-Observe`를 비활성화합니다.

## 결과와 복구

예약을 시작하거나 변경하지 않고 등록 상태를 점검하려면 Stock 폴더의 PowerShell에서 다음 명령을 실행합니다.

```powershell
.\scripts\krx-schedule.ps1 -Mode Doctor
```

- `task.state=matched`는 현재 체크아웃, Node 실행 파일, 로그인 계정, 매시 02분·32분 시작, 중복·밀린 실행 차단 설정이 일치한다는 뜻입니다. 이 결과만으로 점검이 실제로 수행됐다는 뜻은 아닙니다.
- `task.issues`가 있으면 `launcher-mismatch`는 Node·체크아웃·명령 인수, `principal-mismatch`는 로그인 계정과 실행 권한, `trigger-mismatch`는 실행 주기와 시작 시각, `policy-mismatch`는 중복·절전·밀린 실행 조건을 각각 점검하세요. `missing` 또는 `task-disabled`라면 등록 또는 비활성화 상태를 먼저 확인합니다. Doctor는 자동으로 작업을 삭제·덮어쓰거나 시작하지 않습니다.
- `lastResult`는 [Windows 예약 실행 코드](https://learn.microsoft.com/en-us/windows/win32/taskschd/task-scheduler-error-and-success-constants)입니다. `launcher-exit-0`도 실제 시세나 모델 처리를 보장하지 않습니다. `local.receipt`의 실행 기록과 최신 여부를 따로 확인하세요. `local.feed`는 허용 조건을 기록한 파일의 유효 여부만 표시할 뿐 허가나 실가동을 증명하지 않습니다. 계정 SID, 로컬 경로, 시세원 참조 번호, 토큰은 출력하지 않습니다.


```powershell
npm run kr:schedule -- --status
npm run kr:schedule -- --day
npm run kr:schedule -- --day 2026-12-04
npm run kr:health
```

- `scheduler-status.json`은 가장 최근 예약 호출의 시각과 성공·미완료 사유를 기록합니다. `--status`에는 허가 설정 유무만 표시되며 참조 번호는 출력하지 않습니다. 대시보드의 터미널 점검 상태에 파일을 불러올 수 있습니다. 브라우저에서 가져온 파일은 PC 실시간 상태가 아닙니다.
- 당일 `scheduler/day-report.json`은 장중 각 회차마다 갱신됩니다. 계획된 수, 기록된 수, 관찰이 저장된 수, 미실행·진행 대기·오류를 따로 집계합니다. `day-report.json`을 대시보드에 불러오면 한국시간 회차별로 펼쳐 볼 수 있습니다. 장외 실행이 직전 장중 기록을 덮지 않습니다. `--day`는 보존된 기록과 현재 캘린더를 바탕으로 다시 계산합니다. 계획된 슬롯은 거래소 거래나 모델 호출의 증거가 아닙니다.
- 지연된 시작은 회차의 02~08분 직전까지만 허용합니다. 오류가 나면 해당 시작 구간 내에서 20초 후 **규칙 관찰만 최대 한 번** 다시 시도합니다. Claude를 다시 보내지 않습니다. 아직 처리 중이면 겹쳐 실행하지 않습니다. 앞선 점검이 저장한 같은 회차 원본이 있으면 공급자 재조회 없이 먼저 검증합니다.
- 새 시세·검토권·사용량 기록 잠금은 프로세스가 종료되면 운영체제가 해제합니다. 이전 버전의 `.checking`, `.claiming`, `.usage-lock` 표시가 남았으면 기존 예약과 프로세스가 모두 멈춘 것을 확인한 뒤 해당 기존 빈 표시 폴더만 정리합니다. 정상 운용 중인 SQLite 파일이나 검토권을 지우지 않습니다. `.automatic-follow-through`는 전송 여부를 확인하기 위한 별도 보호 표시입니다. 확실한 근거 없이 지우거나 해당 모델을 다시 보내지 않습니다.
- 최근 20분 내 실제 `/usage`가 없거나 한도를 지키기 어렵다면 규칙 관찰만 계속합니다. 로그인이나 실제 사용량 입력을 대신하지 않고, 토론·배심·Fable 최종 조정은 이 예약에 포함되지 않습니다.
- KRX가 확인한 2026-12-25, 2026-12-31, 2027-01-01은 코드에 휴장으로 반영했습니다. 그 밖의 특수 일정은 공식 공지를 확인하고 `.market-desk/kr/calendar.json`에 반영합니다. 2027-01-04 개장 시각은 추정해 넣지 않았습니다. [KRX 공식 휴장 안내](https://kind.krx.co.kr/external/dst/notice/11637/%5B%ED%95%9C%EA%B5%AD%EA%B1%B0%EB%9E%98%EC%86%8C%5D%202026%EB%85%84%20%EC%98%AC%EB%B9%BC%EB%AF%B8%EA%B3%B5%EC%8B%9C%20%EC%95%88%EB%82%B4.pdf#page=1)
