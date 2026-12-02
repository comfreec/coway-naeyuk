$ErrorActionPreference = 'Stop'

$taskName = 'CowayMonthlyEventAgent'
$runnerPath = Join-Path $PSScriptRoot 'run_monthly_event_agent.ps1'
if (-not (Test-Path $runnerPath)) { throw "실행 파일을 찾을 수 없습니다: $runnerPath" }

$action = New-ScheduledTaskAction `
  -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$runnerPath`""
$trigger = New-ScheduledTaskTrigger -Daily -At '09:00'
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 90)

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description '매월 초 코웨이 공식 이벤트를 Gemini 키 순환으로 분석하고 검증 후 Firebase에 적용합니다.' `
  -Force | Out-Null

Get-ScheduledTask -TaskName $taskName | Select-Object TaskName, State
