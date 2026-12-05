# 모의 5거래일 Windows 일정 미리보기

기본 명령은 모의 평가용 Windows 정의만 미리 보여 줍니다. 기본 모드는 작업을 등록·시작·변경하지 않으며, 시세원·Claude·증권 계좌에 연결하지 않습니다. 계획 파일 인수를 생략하면 Stock 폴더의 `.market-desk\kr\paper-week-plan.json`을 찾습니다.

```powershell
.\scripts\krx-paper-week-windows-plan.ps1 -Manifest 'C:\Market Desk Paper\local-plan.json'
```

PC에서 예약 항목을 준비할 경우에만 다음을 따로 실행합니다.

```powershell
.\scripts\krx-paper-week-windows-plan.ps1 -Mode Install -Manifest 'C:\Market Desk Paper\local-plan.json'
.\scripts\krx-paper-week-windows-plan.ps1 -Mode Status
.\scripts\krx-paper-week-windows-plan.ps1 -Mode Doctor -Manifest 'C:\Market Desk Paper\local-plan.json'
```

- `Install`은 검증된 로컬 계획 파일과 하나의 모의 실행 명령만 예약에 담습니다. [생성 전용 등록](https://learn.microsoft.com/en-us/windows/win32/taskschd/taskfolder-registertask)을 사용하여 기존 이름이나 같은 체크아웃의 모의 평가 작업을 덮어쓰지 않습니다. 저장된 예약도 비활성화 상태이며, 계좌·모델·시세원 자격 증명을 요구하지 않습니다. 실행할 때만 담당자가 Windows 작업 스케줄러에서 이 항목을 직접 활성화해야 합니다. 예약은 등록 시점과 바이트가 같은 계획 파일만 실행합니다. 변경되면 평가를 시작하지 않습니다. 새 계획으로 바꾸려면 내보낸 새 정의를 확인한 뒤 별도로 등록하세요.
- `Status`는 Windows의 등록·실행 상태만 읽습니다. `PaperEvaluationProven=false`는 이 명령이 다섯 거래일의 모의 결과를 대조하지 않는다는 뜻입니다. 실제 완료는 모의 평가 파일을 확인합니다.
- `Doctor`는 실행을 시작하거나 예약을 변경하지 않습니다. 지정한 계획 원본의 SHA-256이 등록 당시와 같은지, 예약의 남은 마감 점검과 만료 시각이 맞는지, 이 계획에 연결된 로컬 모의 결과가 있는지 각각 확인합니다. 파일 경로·Windows 계정·해시 원문을 출력하지 않습니다. `reconcile-required`는 만료 예약이 지나도 마지막 진행 기록만 남았다는 뜻입니다. `complete`는 해당 계획의 로컬 모의 완료일 뿐, 실계좌 거래나 수익을 검증한 결과가 아닙니다. 자료 수집만 확인된 거래일은 재현 완료일과 별도로 표시합니다. 이전 형식의 기록은 `legacy`로 표시합니다. `legacyVerifiedDays`는 당시 집계이며 현재 검증일이나 재현 완료로 보지 않습니다.
- 출력은 현재 Windows 계정에 해당하는 XML입니다. 기존 시세 예약 `MarketDesk-KRX-Observe`와 다른 `MarketDesk-KRX-Paper-5` 이름을 쓰며, XML 자체도 비활성화되어 있습니다. 앱의 로컬 마감 근거는 운영 PC에 별도로 준비해야 합니다.
- 입력 계획에 명시한 각 한국시간 정규장 마감 2분 뒤부터 30분 간격으로 최대 3시간 확인합니다. 이미 지나간 예약은 시작하지 않습니다. 필요한 경우 만료 직전 1회만 늦게 저장된 로컬 자료를 확인합니다. 각 자료 확인 예약의 [EndBoundary](https://learn.microsoft.com/en-us/windows/win32/taskschd/trigger-endboundary)는 계획의 만료 시각입니다. 만료 때는 **최종 상태만** 확정하는 별도 1회 예약이 있으며, 새 증거를 읽거나 끝난 평가를 덮어쓰지 않습니다.
- Windows가 시작한 횟수나 경과한 날이 완료일은 아닙니다. `paper-week-status.json`에서 계획된 5개 거래일 모두에 검증된 마감 근거와 모의 결과가 있어야 완료입니다. 만료 전에 다 확인되지 않으면 만료/미완료이며, 누락 회차를 만들어 채우거나 기간을 연장하지 않습니다.
- 일정이 실제로 등록되어도 이미 완료된 실행이나 만료된 실행은 후속 평가를 진행하지 않습니다. Windows 정의가 완료 즉시 제거되었다는 뜻은 아닙니다. PC가 꺼져 있거나 로그인하지 않은 상태에서 놓친 실행을 몰아서 시작하지 않습니다. 만료 시각의 마지막 예약을 놓쳤다면 만료 후 직접 `npm run kr:paper-week -- "C:\Market Desk Paper\local-plan.json"`를 한 번 실행해 최종 상태를 저장하세요. 이 확인은 누락된 거래일을 성공으로 바꾸지 않습니다.
- Windows 예약을 만들려면 마지막 거래일 마감 시각에서 최소 2분 1초 뒤로 만료 시각을 잡아야 합니다. 마지막 자료 확인 예약이 빠지는 것을 막기 위한 최소 간격이며, 실제 평가에 필요한 여유 시간은 더 길게 두세요.
- 기본 자료 위치는 등록된 Stock 작업 폴더 기준 `.market-desk\kr`입니다. `MARKET_DESK_DIR`을 따로 쓰면 예약된 Windows 로그인 환경에도 동일하게 설정해야 합니다. 생성된 예약 동작은 `.env` 파일을 읽도록 지정하지 않으며, 로컬 계획 파일 하나만 받습니다.
