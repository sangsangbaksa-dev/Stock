# 로컬 검토권 기록 읽기

[Market Desk 운영 화면](https://stock-market-desk-phi.vercel.app/?view=ops)의 **검토권 기록**은 가져온 로컬 예약 건수만 보여 줍니다. 실제 Claude 호출·응답·청구량, 현재 PC 가동, 증권 계좌를 뜻하지 않습니다. 정확한 원장을 확인할 수 없으면 0건 대신 미확인으로 표시합니다.

Stock의 PowerShell에서 필요한 경우에만 실행해 브라우저에 올릴 수 있는 작은 JSON을 저장합니다.

```powershell
$receipt = node scripts/krx-budget-receipt.mjs
if (($LASTEXITCODE -in 0, 2) -and $receipt) {
  $path = Join-Path (Get-Location) 'budget-receipt.json'
  [IO.File]::WriteAllText($path, ($receipt -join [Environment]::NewLine), [Text.UTF8Encoding]::new($false))
}
```

- 이 명령은 로컬 검토권과 사용량을 읽기만 합니다. `.env`를 열거나 구독·증권사에 요청하지 않으며 작업 스케줄러를 실행하지 않습니다. Windows에서 로컬 경로를 확인하지 못하면 열지 않습니다.
- 가져올 때는 **검토권 파일 선택**을 이용합니다. 원래 `kr:budget`·`kr:usage` JSON에는 개별 검토권과 운영 세부정보가 있으니 가져오지 않습니다. 확인용 파일에는 계정, 종목, 검토권 ID, 메모, 키, 잔액이나 손익이 없습니다.
- 날짜는 한국시간 기준의 원장 날짜이며, 거래소 개장이 확인됐다는 뜻이 아닙니다. 터미널이 읽은 시각과 로컬 사용량을 기록한 시각도 구분합니다. 가동 시간·코드·공급자의 이용 권한을 확인한 것으로 해석하지 않습니다.
- 보고서는 이 탭의 메모리에서만 읽습니다. 카드를 접거나 **기록 지우기**를 누르거나 새로고침하면 사라집니다. 이전 탭, 다른 기기, 서버에는 보내지 않습니다.
