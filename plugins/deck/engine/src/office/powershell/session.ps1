# PowerPoint 세션(Windows · COM): 열기 → (선택) 글 상자 · 표 칸의 실제 줄 조회 → PDF 저장 → (선택) 재저장 사본 → (선택) 장 그림 → 닫기
# 인자: -In 입력 pptx  -Pdf PDF 경로  [-Roundtrip 재저장 경로]  -Query 1|0  [-Png 장 그림 폴더]
# 출력(탭 구분 · UTF-8): office/wire.js 머리 주석 — mac의 session.applescript와 같은 줄
# 이 스크립트는 자기가 연 프레젠테이션만 닫는다. PowerPoint는 이 스크립트가 띄웠고 열린 문서가 없을 때만 끝낸다(사용자가 쓰던 PowerPoint는 그대로).
# 시험 중: Windows 실기에서 확인하지 못했다 — 미검증 목록은 library/tech-notes.md 「Windows PowerPoint 연동」.
# 이 파일은 UTF-8(BOM)로 둔다 — Windows PowerShell 5.1이 BOM 없는 파일을 지역 코드 페이지로 읽는다.
param(
  [Parameter(Mandatory = $true)][string]$In,
  [Parameter(Mandatory = $true)][string]$Pdf,
  [string]$Roundtrip = '',
  [string]$Query = '1',
  [string]$Png = ''
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$inv = [System.Globalization.CultureInfo]::InvariantCulture
$msoTrue = -1
$msoFalse = 0
$ppSaveAsPDF = 32
$ppSaveAsOpenXMLPresentation = 24
$ppAlertsNone = 1

function N($v) { return ([double]$v).ToString('0.###', $inv) }
# 줄 끝의 문단 끝(CR) · 줄 나눔(VT)은 떼고, 줄 안에 남은 것은 빈칸으로 — 한 줄이 출력 한 줄이 되게
function Clean($t) { return ((([string]$t) -replace '[\r\n\v]+$', '') -replace '[\r\n\v\t]', ' ') }
function Lines($sb, $range) {
  $n = $range.Lines().Count
  for ($k = 1; $k -le $n; $k++) { [void]$sb.Append("L`t$(Clean ($range.Lines($k).Text))`n") }
}

$sb = New-Object System.Text.StringBuilder
$wasRunning = [bool](Get-Process -Name POWERPNT -ErrorAction SilentlyContinue)
$app = $null
$pres = $null
$alerts = $null
$failure = ''
try {
  $app = New-Object -ComObject PowerPoint.Application
  $before = $app.Presentations.Count
  try { $alerts = $app.DisplayAlerts; $app.DisplayAlerts = $ppAlertsNone } catch {}
  # 읽기 전용 · 창 없이 연다 — 사용자의 창과 문서를 건드리지 않는다
  $pres = $app.Presentations.Open($In, $msoTrue, $msoFalse, $msoFalse)
  [void]$sb.Append("META`t$before`t$($pres.Slides.Count)`n")
  if ($Query -eq '1') {
    foreach ($slide in $pres.Slides) {
      $s = $slide.SlideIndex
      foreach ($shape in $slide.Shapes) {
        $hasText = $false
        try { $hasText = ($shape.HasTextFrame -eq $msoTrue) -and ($shape.TextFrame.HasText -eq $msoTrue) } catch {}
        if ($hasText) {
          $r = $shape.TextFrame.TextRange
          [void]$sb.Append("S`t$s`t$(Clean ($shape.Name))`t$($r.Lines().Count)`t$(N ($r.BoundHeight))`t$(N ($r.BoundWidth))`t$(N ($r.BoundTop))`t$(N ($r.BoundLeft))`n")
          Lines $sb $r
        }
        # 표: 칸마다 실제 줄(글 상자 조회는 표 칸을 보지 않는다)
        $hasTable = $false
        try { $hasTable = ($shape.HasTable -eq $msoTrue) } catch {}
        if ($hasTable) {
          $t = $shape.Table
          for ($row = 1; $row -le $t.Rows.Count; $row++) {
            for ($col = 1; $col -le $t.Columns.Count; $col++) {
              try {
                $f = $t.Cell($row, $col).Shape.TextFrame
                if ($f.HasText -eq $msoTrue) {
                  $r = $f.TextRange
                  [void]$sb.Append("C`t$s`t$(Clean ($shape.Name))`t$row`t$col`t$($r.Lines().Count)`t$(N ($r.BoundHeight))`n")
                  Lines $sb $r
                }
              } catch {}
            }
          }
        }
      }
    }
  }
  $pres.SaveAs($Pdf, $ppSaveAsPDF)
  if ($Roundtrip -ne '') { $pres.SaveCopyAs($Roundtrip, $ppSaveAsOpenXMLPresentation) }
  if ($Png -ne '') {
    # 장 그림 — Windows에는 PDF를 그림으로 바꾸는 도구(poppler)가 없을 수 있어 PowerPoint가 직접 낸다(1pt = 2px)
    [void](New-Item -ItemType Directory -Force -Path $Png)
    $w = [int][Math]::Round($pres.PageSetup.SlideWidth * 2)
    $h = [int][Math]::Round($pres.PageSetup.SlideHeight * 2)
    foreach ($slide in $pres.Slides) { $slide.Export((Join-Path $Png ('slide-{0:00}.png' -f $slide.SlideIndex)), 'PNG', $w, $h) }
  }
}
catch {
  $failure = $_.Exception.Message
}
finally {
  if ($pres) {
    try { $pres.Saved = $msoTrue } catch {}
    try { $pres.Close() } catch {}
  }
  if ($app) {
    if ($null -ne $alerts) { try { $app.DisplayAlerts = $alerts } catch {} }
    try { if ((-not $wasRunning) -and ($app.Presentations.Count -eq 0)) { $app.Quit() } } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch {}
  }
}
if ($failure -ne '') {
  [Console]::Error.WriteLine($failure)
  exit 1
}
[Console]::Out.Write($sb.ToString())
exit 0
