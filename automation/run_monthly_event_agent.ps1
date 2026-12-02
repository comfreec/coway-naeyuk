param([switch]$Force)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $projectRoot 'automation\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logPath = Join-Path $logDir ("monthly-event-{0}.log" -f (Get-Date -Format 'yyyy-MM'))

try {
  Set-Location $projectRoot
  $activePath = Join-Path $projectRoot 'events\current-month-event.json'
  $pendingDeployPath = Join-Path $logDir 'monthly-event-deploy-pending.txt'
  $nowKst = [System.TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTime]::UtcNow, 'Korea Standard Time')
  $target = $nowKst.ToString('yyyy-MM')
  $retryDeploy = $false
  if (-not $Force -and (Test-Path $activePath)) {
    $active = Get-Content -Raw -Encoding UTF8 $activePath | ConvertFrom-Json
    if ([int]$active.year -eq $nowKst.Year -and [int]$active.month -eq $nowKst.Month -and $active.generatedBy -eq 'gemini-rotation-agent') {
      $retryDeploy = (Test-Path $pendingDeployPath) -and ((Get-Content -Raw $pendingDeployPath).Trim() -eq $target)
      if (-not $retryDeploy) {
        "[$(Get-Date -Format o)] 이번 달 AI 이벤트가 이미 적용되어 종료" | Add-Content -Encoding UTF8 $logPath
        exit 0
      }
    }
  }
  if (-not $retryDeploy) {
    "[$(Get-Date -Format o)] 월간 이벤트 AI 분석 시작" | Add-Content -Encoding UTF8 $logPath
    Set-Content -LiteralPath $pendingDeployPath -Value $target -Encoding UTF8
    $ErrorActionPreference = 'Continue'
    & node (Join-Path $PSScriptRoot 'monthly_event_agent.mjs') --publish 2>&1 | Out-File -FilePath $logPath -Encoding utf8 -Append
    $nodeExitCode = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($nodeExitCode -ne 0) {
      Remove-Item -LiteralPath $pendingDeployPath
      throw "AI 분석 실패 (exit $nodeExitCode)"
    }
  }
  $ErrorActionPreference = 'Continue'
  & firebase deploy --only hosting 2>&1 | Out-File -FilePath $logPath -Encoding utf8 -Append
  $firebaseExitCode = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($firebaseExitCode -ne 0) { throw "Firebase 배포 실패 (exit $firebaseExitCode)" }
  Remove-Item -LiteralPath $pendingDeployPath
  "[$(Get-Date -Format o)] 분석 및 배포 완료" | Add-Content -Encoding UTF8 $logPath
} catch {
  "[$(Get-Date -Format o)] 실패: $($_.Exception.Message)" | Add-Content -Encoding UTF8 $logPath
  exit 1
}
