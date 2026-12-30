param([Parameter(Mandatory=$true)][string]$Feed,[switch]$Preview,[switch]$Startup)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
function Read-StockAlert {
    if($Preview -or $Startup){return $script:example}
    $data=Get-Content -LiteralPath $Feed -Raw -Encoding UTF8 | ConvertFrom-Json
    if($data.kind -ne 'stock-candidate-alert-v1' -or $data.status -ne 'review' -or !$data.readOnly -or !$data.candidates.Count){return}
    return $data
}
if($Preview -or $Startup){
    $script:example=@{decisionAt='preview';expiresAt=[DateTimeOffset]::Now.AddSeconds(8).ToString('o');candidates=@(@{side='buy';name='테스트 · 실제 후보 없음'})}
}
$alert=Read-StockAlert
if(!$alert){return}
$deadline=[DateTimeOffset]::Parse($alert.expiresAt)
if($deadline -le [DateTimeOffset]::Now){return}
$form=New-Object Windows.Forms.Form
$form.Text=if($Startup){'Stock 실전 · 시작 알림'}elseif($Preview){'Stock 알림 테스트'}else{'Stock · 매매 후보 알림'}
$form.TopMost=$true
$form.StartPosition='Manual'
$form.FormBorderStyle='FixedToolWindow'
$form.BackColor=[Drawing.Color]::FromArgb(247,245,241)
$form.ClientSize=New-Object Drawing.Size(416,224)
$area=[Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form.Location=New-Object Drawing.Point(($area.Right-$form.Width-16),($area.Bottom-$form.Height-16))
function New-StockLabel([int]$y,[int]$height,[int]$size,[string]$text){
    $label=New-Object Windows.Forms.Label
    $label.SetBounds(16,$y,386,$height)
    $label.Font=New-Object Drawing.Font('Malgun Gothic',$size,[Drawing.FontStyle]::Bold)
    $label.Text=$text
    $label.UseMnemonic=$false
    $label.AutoEllipsis=$true
    $form.Controls.Add($label)
    return $label
}
$header=New-StockLabel 12 28 12 'STOCK   /   ASTRA · 승인 대기'
$header.ForeColor=[Drawing.Color]::FromArgb(173,60,20)
$list=New-StockLabel 46 60 11 ''
$counter=New-StockLabel 113 34 12 ''
$open=New-Object Windows.Forms.Button
$open.SetBounds(16,158,258,47)
$open.Font=New-Object Drawing.Font('Malgun Gothic',11,[Drawing.FontStyle]::Bold)
$open.BackColor=[Drawing.Color]::FromArgb(33,32,30)
$open.ForeColor=[Drawing.Color]::White
$open.Text='Stock에서 확인(&J) · 전송 없음'
$open.UseMnemonic=$true
$open.Enabled=!$Preview
if($Startup){$open.Visible=$false}
$open.Add_Click({
    if([DateTimeOffset]::Now -lt $deadline){
        $edge=Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'
        if(!(Test-Path -LiteralPath $edge)){$edge=Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'}
        Start-Process -FilePath $edge -ArgumentList '--app=http://localhost:31847/#orders' -WindowStyle Normal
    }
    $form.Close()
})
$form.Controls.Add($open)
$close=New-Object Windows.Forms.Button
$close.SetBounds(286,158,114,47)
$close.Text='닫기'
$close.Add_Click({$form.Close()})
$form.Controls.Add($close)
$form.CancelButton=$close
$form.ActiveControl=$close
$timer=New-Object Windows.Forms.Timer
$timer.Interval=1000
function Update-StockPopup {
    try{
        $current=Read-StockAlert
        if(!$current -or $current.decisionAt -ne $alert.decisionAt){$form.Close();return}
        $now=[DateTimeOffset]::Now
        if($Startup){
            if($now -ge $deadline){$form.Close();return}
            $header.Text='STOCK   /   ASTRA · 실전 앱 실행'
            $list.Text='매매 후보가 생기면 별도로 알립니다.'
            $counter.Text='시작 알림 · 주문 전송 없음'
            return
        }
        $items=@($current.candidates|Where-Object {$Preview -or [DateTimeOffset]::Parse($_.expiresAt) -gt $now})
        if(!$items.Count){$form.Close();return}
        if(!$Preview){
            $script:deadline=[DateTimeOffset]::Parse(($items | Sort-Object expiresAt | Select-Object -First 1).expiresAt)
            $header.Text=if($current.registrationRequired){'STOCK   /   ASTRA · 패스키 등록 필요'}else{'STOCK   /   ASTRA · 승인 대기'}
        }else{$header.Text='STOCK   /   ASTRA · 알림 테스트'}
        $left=[int][Math]::Ceiling(($deadline-$now).TotalSeconds)
        if($left -le 0){$form.Close();return}
        $labels=@($items|Select-Object -First 3|ForEach-Object {
            $side=if($_.side -eq 'buy'){'매수'}elseif($_.side -eq 'sell'){'매도'}else{''}
            $side+' '+$_.name
        })
        $list.Text=$labels -join '  ·  '
        if($items.Count -gt 3){$list.Text+=' 외 '+($items.Count-3)+'건'}
        $counter.Text=('{0}건 · 남은 시간 {1:00}:{2:00} · {3} 마감' -f $items.Count,[Math]::Floor($left/60),($left%60),$deadline.ToOffset([TimeSpan]::FromHours(9)).ToString('HH:mm:ss'))
    }catch{if($Preview){[Console]::Error.WriteLine($_.Exception.Message)};$form.Close()}
}
$timer.Add_Tick({Update-StockPopup})
$form.Add_Shown({
    Update-StockPopup
    if($Startup){[Console]::WriteLine("Visible=$($form.Visible)")}
    elseif($Preview){[Console]::WriteLine("Visible=$($form.Visible) | $($form.Text) | $($counter.Text)")}
    [Media.SystemSounds]::Exclamation.Play()
    $timer.Start()
})
try{[void]$form.ShowDialog()}finally{$timer.Dispose();$form.Dispose()}
